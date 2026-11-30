// A document's words changed in PowerPoint, written into the document.
//
// Each text box the deck made from a document is named after the lines its
// paragraphs came from, with a sum of what they said (packages/pptx/src/
// shapes.ts, textName). A box whose paragraphs say something else now was
// retyped: the paragraphs are lined up with what the box said, and only the
// ones that changed are written — each into its own line, the rest of the
// document left byte for byte as it was. A paragraph added in PowerPoint
// becomes a line after the one before it; one taken away takes its line.
//
// A paragraph shows its line with the marks set and `@fig-x` as "図 2", so a
// retyped one is mapped back onto its line where that can be done exactly —
// the marks and the reference kept, only the words that changed replaced. Where
// it cannot, it is said: a reference is never written over with its number.

import {
  byteLength, replaceBytes, sliceBytes, spanInFile, type ByteSpan, type Locale,
} from '@docpresenter/base';
import { parseRuns } from '@docpresenter/diagram';
import { parseDocument, withVariables, type NumberedElement, type ResolvedDocument } from '@docpresenter/markdown';
import type { ReadText } from '@docpresenter/pptx';
import { tableSum } from '@docpresenter/pptx';
import { prepare } from './build.js';
import { substitute, titleOf } from './deck.js';
import { said, type BuildMessage } from './messages.js';
import { asLf, type BuildDiagnostic, type Workspace } from './workspace.js';
import type { WriteBack } from './writeback.js';

type Line = NonNullable<ReadText['lines'][number]>;

/** What a document says, numbered the way the deck was: its root, prepared once. */
interface Prepared {
  readonly resolved: ResolvedDocument;
  readonly blocks: readonly Parameters<typeof titleOf>[0][];
  readonly byBlock: ReadonlyMap<unknown, NumberedElement>;
  /** The root's path: a block with no document of its own is the root's. */
  readonly root: string;
}

export function writeBackText(
  texts: readonly ReadText[], given: Workspace, locale: Locale, diagnostics: BuildDiagnostic[],
): WriteBack[] {
  const workspace = asLf(given);
  const roots = new Map<string, Prepared | undefined>();
  const prepared = (root: string): Prepared | undefined => {
    if (!roots.has(root)) {
      const source = workspace.read(root);
      let made: Prepared | undefined;
      if (source !== undefined) {
        try {
          const document = withVariables(parseDocument(source), { path: root });
          const ready = prepare(workspace, { path: root, document, formats: document.frontmatter.output }, locale);
          made = { root, resolved: ready.resolved, blocks: ready.document.blocks, byBlock: new Map(ready.resolved.elements.map(one => [one.block, one])) };
        } catch {
          made = undefined;
        }
      }
      roots.set(root, made);
    }
    return roots.get(root);
  };

  // Every change to a document, from every box made from it, applied at once.
  const byDoc = new Map<string, { edits: { span: ByteSpan; text: string }[]; changes: string[] }>();
  for (const box of texts) {
    const warn = (id: BuildMessage, params: Record<string, string | number> = {}): void => {
      diagnostics.push({ severity: 'warning', path: box.source, ...said(locale, id, { slide: box.slide, ...params }) });
    };
    const source = workspace.read(box.source);
    const ready = prepared(box.root);
    if (source === undefined || ready === undefined) {
      diagnostics.push({ severity: 'error', path: box.source, ...said(locale, 'build.writeback.missing') });
      continue;
    }
    // What each paragraph showed, worked out from the document as it is now.
    // If that is not what the slide was written with, the document has moved
    // on since the deck was made, and its lines cannot be trusted.
    const shown = box.lines.map(line => (line ? display(source, line, box.source, ready) : undefined));
    if (shown.some(one => one === undefined)) {
      if (sameAll(box)) continue;
      warn('build.writeback.textUnmapped');
      continue;
    }
    const was = shown as string[];
    if (tableSum(was.map(one => [one])) !== box.sum) {
      if (tableSum(box.paragraphs.map(one => [one])) === box.sum) continue;   // untouched
      warn('build.writeback.textMoved');
      continue;
    }
    const now = box.paragraphs;
    if (now.length === was.length && now.every((one, i) => one === was[i])) continue;

    const entry = byDoc.get(box.source) ?? { edits: [], changes: [] };
    byDoc.set(box.source, entry);
    const lines = box.lines as Line[];
    let changed = 0;
    for (const step of align(was, now)) {
      if (step.kind === 'change') {
        const line = lines[step.old]!;
        const text = sliceBytes(source, line.start, line.end);
        const written = rewrite(text, was[step.old]!, now[step.now]!, line, box.source, ready);
        if (written.text === undefined) {
          warn(written.reason === 'reference' ? 'build.writeback.textReference' : 'build.writeback.textHeading',
            { from: was[step.old]!, to: now[step.now]! });
          continue;
        }
        if (written.lost) warn('build.writeback.formatted', { id: `${box.slide}`, from: text, to: written.text });
        entry.edits.push({ span: { start: line.start, end: line.end }, text: written.text });
        changed += 1;
      } else if (step.kind === 'remove') {
        const line = lines[step.old]!;
        // The line and its end: the lines around it close up.
        entry.edits.push({ span: { start: line.start, end: line.end + 1 }, text: '' });
        changed += 1;
      } else {
        // After the paragraph before it, or before the first one.
        const before = step.after === undefined ? undefined : lines[step.after];
        const first = lines[0]!;
        entry.edits.push(before
          ? { span: { start: before.end, end: before.end }, text: `\n${now[step.now]!}` }
          : { span: { start: first.start, end: first.start }, text: `${now[step.now]!}\n` });
        changed += 1;
      }
    }
    if (changed > 0) entry.changes.push(said(locale, 'build.writeback.textChanged', { slide: box.slide, count: changed }).message);
  }

  const files: WriteBack[] = [];
  for (const [path, { edits, changes }] of byDoc) {
    if (edits.length === 0) continue;
    const original = given.read(path)!;
    // From the end of the document back, so every range still means what it
    // meant; each restated for the file as it is, CRLF and all.
    let out = original;
    const sorted = [...edits].sort((a, b) => b.span.start - a.span.start || b.span.end - a.span.end);
    for (const edit of sorted) {
      const there = spanInFile(out, edit);
      out = replaceBytes(out, there.span.start, there.span.end, there.text);
    }
    files.push({ path, source: original, text: out, changes });
  }
  return files;
}

/** Whether a box says what it said: nothing to read back, however it is named. */
function sameAll(box: ReadText): boolean {
  return tableSum(box.paragraphs.map(one => [one])) === box.sum;
}

/** What a line showed on the slide. */
function display(source: string, line: Line, doc: string, ready: Prepared): string | undefined {
  if (line.end > byteLength(source)) return undefined;
  const text = sliceBytes(source, line.start, line.end);
  if (line.kind === 'code') return text;
  if (line.kind === 'heading') {
    const heading = headingAt(line, doc, ready);
    return heading === undefined ? undefined : titleOf(heading, ready.byBlock);
  }
  return shownProse(text, ready.resolved);
}

const shownProse = (line: string, resolved: ResolvedDocument): string =>
  parseRuns(substitute(line, resolved)).map(run => run.text).join('');

function headingAt(line: Line, doc: string, ready: Prepared): Extract<Parameters<typeof titleOf>[0], { kind: 'heading' }> | undefined {
  for (const block of ready.blocks) {
    if (block.kind === 'heading' && block.span.start === line.start && (block.doc ?? ready.root) === doc) return block;
  }
  return undefined;
}

/**
 * The line rewritten to show `now` where it showed `was`. Prose keeps its
 * marks and references wherever the words that changed can be found in the
 * line exactly once; a line with neither is simply replaced.
 */
function rewrite(
  line: string, was: string, now: string, at: Line, doc: string, ready: Prepared,
): { text?: string; lost?: boolean; reason?: 'reference' | 'heading' } {
  if (at.kind === 'code') return { text: now };
  if (at.kind === 'heading') {
    const heading = headingAt(at, doc, ready);
    if (!heading) return { reason: 'heading' };
    const number = ready.byBlock.get(heading)?.number;
    const words = number && now.startsWith(`${number} `) ? now.slice(number.length + 1) : now;
    const from = line.indexOf(heading.text, /^#+\s*/.exec(line)?.[0].length ?? 0);
    if (from < 0) return { reason: 'heading' };
    return { text: line.slice(0, from) + words + line.slice(from + heading.text.length) };
  }
  const shown = (text: string): string => shownProse(text, ready.resolved);
  // The words that changed, between what both still share at each end.
  let head = 0;
  while (head < was.length && head < now.length && was[head] === now[head]) head += 1;
  let tail = 0;
  while (tail < was.length - head && tail < now.length - head
    && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1;
  const gone = was.slice(head, was.length - tail);
  const put = now.slice(head, now.length - tail);
  const found = new Set<string>();
  for (let from = 0; from <= line.length; from += 1) {
    if (gone !== '' && line.slice(from, from + gone.length) !== gone) continue;
    const next = line.slice(0, from) + put + line.slice(from + gone.length);
    if (shown(next) === now) found.add(next);
    if (found.size > 1) break;
  }
  if (found.size === 1) return { text: [...found][0]! };
  // No one place: the line is written as the slide has it, which loses its
  // marks — but never its references, which would become a fixed number.
  if (substitute(line, ready.resolved) !== line) return { reason: 'reference' };
  return { text: now, lost: shown(line) !== line };
}

type Step =
  | { readonly kind: 'change'; readonly old: number; readonly now: number }
  | { readonly kind: 'remove'; readonly old: number }
  | { readonly kind: 'add'; readonly now: number; readonly after: number | undefined };

/**
 * How the paragraphs now line up with the ones written: those that still say
 * the same are kept in place, and between them a paragraph is changed where
 * both sides have one, added where only the slide has, taken away where only
 * the document has.
 */
function align(was: readonly string[], now: readonly string[]): Step[] {
  const m = was.length;
  const n = now.length;
  const table = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      table[i]![j] = was[i] === now[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const steps: Step[] = [];
  let i = 0;
  let j = 0;
  let last: number | undefined;
  const between = (toI: number, toJ: number): void => {
    while (i < toI && j < toJ) { steps.push({ kind: 'change', old: i, now: j }); last = i; i += 1; j += 1; }
    while (j < toJ) { steps.push({ kind: 'add', now: j, after: last }); j += 1; }
    while (i < toI) { steps.push({ kind: 'remove', old: i }); i += 1; }
  };
  while (i < m && j < n) {
    if (was[i] === now[j]) { last = i; i += 1; j += 1; continue; }
    // The next pair that still matches, and everything before it is changed.
    let a = i;
    let b = j;
    while (a < m && b < n && was[a] !== now[b]) {
      if (table[a + 1]![b]! >= table[a]![b + 1]!) a += 1; else b += 1;
    }
    // Nothing matches any more: all that is left on both sides pairs up.
    if (a >= m || b >= n) break;
    between(a, b);
  }
  between(m, n);
  return steps;
}

