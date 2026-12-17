// Help while writing Markdown by hand: lists that carry on, list items that
// move in and out, and what to offer after `@` and inside `@import "…"`.
//
// Two places write a document as text — the text box a block opens into on
// the page, and VS Code's own editor — and they should behave alike, so what
// they do is decided here, on strings, and each only applies the change.
// Offsets are string indices (UTF-16), as both a text box and VS Code count.

import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { expandDocument, type DocumentReader } from './document/expand.js';
import { parseDocument } from './document/parse.js';
import { resolveDocument } from './numbering/resolve.js';
import type { ElementKind } from './numbering/model.js';

/** Replace `start`–`end` with `text`, then select `select`. */
export interface TextChange {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly select: { readonly start: number; readonly end: number };
}

/** `  - [ ] text`: indent, marker, the space after it, a task box, the rest. */
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?(.*)$/;

/** A list item's pieces, a missing task box as empty. */
function partsOf(item: RegExpExecArray): { indent: string; marker: string; space: string; task: string; rest: string } {
  return { indent: item[1]!, marker: item[2]!, space: item[3]!, task: item[4] ?? '', rest: item[5] ?? '' };
}

interface Line { readonly start: number; readonly end: number; readonly text: string }

/** The line `at` is on, without its line break (a CR before the LF is not part of it). */
function lineAt(text: string, at: number): Line {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  let end = text.indexOf('\n', at);
  if (end < 0) end = text.length;
  if (end > start && text[end - 1] === '\r') end -= 1;
  return { start, end, text: text.slice(start, end) };
}

/** Every line, without its line break. */
function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (;;) {
    const line = lineAt(text, start);
    lines.push(line);
    const next = text.indexOf('\n', line.end);
    if (next < 0) return lines;
    start = next + 1;
  }
}

/** Whether `at` is inside a fenced code block, where nothing here applies. */
function inFence(text: string, at: number): boolean {
  let open: string | undefined;
  for (const line of text.slice(0, lineAt(text, at).start).split('\n')) {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === undefined) continue;
    if (open === undefined) open = fence;
    else if (fence[0] === open[0] && fence.length >= open.length) open = undefined;
  }
  return open !== undefined;
}

/** The marker the next item takes: the same bullet, or the next number. */
function nextMarker(marker: string): string {
  const number = /^(\d+)([.)])$/.exec(marker);
  return number ? `${Number(number[1]) + 1}${number[2]}` : marker;
}

/**
 * Enter on a list item. The text after the cursor becomes the next item, with
 * the same indent and bullet, the next number, and an empty task box when the
 * item had one. Enter on an item with nothing in it ends the list: the marker
 * goes, and the line is left empty. Undefined when the line is not a list
 * item, or the cursor is still in its marker — then Enter is just a line break.
 */
export function enterInList(text: string, start: number, end: number, eol = '\n'): TextChange | undefined {
  if (start !== end && lineAt(text, start).start !== lineAt(text, end).start) return undefined;
  if (inFence(text, start)) return undefined;
  const line = lineAt(text, start);
  const item = ITEM.exec(line.text);
  if (!item) return undefined;
  const { indent, marker, space, task, rest } = partsOf(item);
  const contentAt = line.start + indent.length + marker.length + space.length + task.length;
  if (start < contentAt) return undefined;

  if (rest.trim() === '' && end >= line.end) {
    // An empty item: the list is over.
    return { start: line.start, end: line.end, text: '', select: { start: line.start, end: line.start } };
  }
  const next = `${eol}${indent}${nextMarker(marker)}${space}${task ? '[ ] ' : ''}`;
  const at = start + next.length;
  return { start, end, text: next, select: { start: at, end: at } };
}

/**
 * Tab (or Shift+Tab) on list items: every item the selection touches moves one
 * level in (or out). One level in is where the item above's text starts, so
 * the item becomes its child whatever its marker is; one level out is where
 * its parent's marker is. A numbered item moved in starts its own list at 1.
 * Undefined when the selection is not all list items — then Tab is Tab.
 */
export function indentListItems(text: string, start: number, end: number, outdent: boolean): TextChange | undefined {
  if (inFence(text, start)) return undefined;
  const all = linesOf(text);
  // A selection that ends at the very start of a line does not take that line in.
  const last = end > start && (text[end - 1] === '\n') ? end - 1 : end;
  const firstIndex = all.findIndex(line => start <= line.end);
  const lastIndex = all.findIndex(line => last <= line.end);
  const lines = all.slice(firstIndex, lastIndex + 1);
  if (lines.length === 0 || lines.some(line => !ITEM.test(line.text))) return undefined;

  /** The lines above, nearest first, up to a blank line: the list the item is in. */
  const above = (index: number): Line[] => {
    const found: Line[] = [];
    for (let i = index - 1; i >= 0 && all[i]!.text.trim() !== ''; i--) found.push(all[i]!);
    return found;
  };
  const widthOf = (indent: string) => indent.replace(/\t/g, '    ').length;

  let changed = false;
  const out = lines.map((line, n) => {
    const { indent, marker, space, task, rest } = partsOf(ITEM.exec(line.text)!);
    const here = widthOf(indent);
    const items = above(firstIndex + n).map(one => ITEM.exec(one.text)).filter((one): one is RegExpExecArray => one !== null);
    let to: number | undefined;
    let renumber: string | undefined;
    if (!outdent) {
      // Under the nearest item above at this level or shallower: where its text starts.
      const parent = items.find(one => widthOf(one[1]!) <= here);
      if (parent) to = widthOf(parent[1]!) + parent[2]!.length + parent[3]!.length;
      if (to !== undefined && to <= here) to = undefined;
      if (/^\d/.test(marker)) renumber = `1${marker.slice(-1)}`;
    } else if (here > 0) {
      const parent = items.find(one => widthOf(one[1]!) < here);
      to = parent ? widthOf(parent[1]!) : 0;
      if (/^\d/.test(marker)) {
        const sibling = items.find(one => widthOf(one[1]!) === to && /^\d/.test(one[2]!));
        renumber = `${sibling ? Number(/^\d+/.exec(sibling[2]!)![0]) + 1 : 1}${marker.slice(-1)}`;
      }
    }
    if (to === undefined) return line.text;
    changed = true;
    return `${' '.repeat(to)}${renumber ?? marker}${space}${task}${rest}`;
  });
  if (!changed) return undefined;

  const from = lines[0]!.start;
  const to = lines[lines.length - 1]!.end;
  const eol = text.slice(lines[0]!.end, lines[0]!.end + 2).startsWith('\r\n') ? '\r\n' : '\n';
  const written = out.join(eol);
  // Keep the cursor on the same character of its line.
  const shift = (at: number): number => {
    const index = lines.findIndex(line => at >= line.start && at <= line.end);
    if (index < 0) return at;
    const before = out.slice(0, index).reduce((sum, one) => sum + one.length + eol.length, 0);
    const moved = out[index]!.length - lines[index]!.text.length;
    return from + before + Math.max(0, at - lines[index]!.start + moved);
  };
  return { start: from, end: to, text: written, select: { start: shift(start), end: shift(end) } };
}

/** The closing half of each pair a selection is wrapped in when its opening half is typed. */
export const WRAP_PAIRS: Readonly<Record<string, string>> = {
  '`': '`', '"': '"', "'": "'", '(': ')', '[': ']', '{': '}', '<': '>',
  '「': '」', '『': '』', '（': '）', '【': '】', '“': '”', '‘': '’',
};

/**
 * Typing the opening half of a pair over a selection wraps it rather than
 * replacing it, as code editors do. The selection is kept on the words, now
 * inside the pair, so a second pair can be typed round them. Undefined with
 * nothing selected (the key types itself) or for a key that opens no pair.
 */
export function wrapSelection(text: string, start: number, end: number, key: string): TextChange | undefined {
  const close = WRAP_PAIRS[key];
  if (close === undefined || start === end) return undefined;
  const inner = text.slice(start, end);
  return {
    start, end, text: `${key}${inner}${close}`,
    select: { start: start + key.length, end: start + key.length + inner.length },
  };
}

const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';

/**
 * Comments out the lines the selection touches with `<!-- … -->`, or takes
 * the comment off when they are already one: the same key does both. With
 * nothing selected, or a selection over several lines or a whole line, the
 * comment is on whole lines. A selection of part of one line is commented on
 * its own, inside the line, as code editors do; the same key on (or inside) a
 * comment within a line takes that one off.
 */
export function toggleComment(text: string, start: number, end: number): TextChange {
  const inline = commentInLine(text, start, end);
  if (inline) return inline;
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const from = lineAt(text, start).start;
  const to = lineAt(text, last).end;
  const body = text.slice(from, to);
  const commented = /^(\s*)<!--[ \t]?([\s\S]*?)[ \t]?-->(\s*)$/.exec(body);
  if (commented) {
    const inner = commented[2]!;
    const lead = commented[1]!.length;
    const opened = body.indexOf(COMMENT_OPEN) + COMMENT_OPEN.length + (body[body.indexOf(COMMENT_OPEN) + COMMENT_OPEN.length] === ' ' ? 1 : 0);
    const written = `${commented[1]!}${inner}${commented[3]!}`;
    const shift = (at: number): number => Math.min(from + written.length, Math.max(from + lead, at - (opened - lead)));
    return { start: from, end: to, text: written, select: { start: shift(start), end: shift(end) } };
  }
  const indent = /^[ \t]*/.exec(body)![0];
  const written = `${indent}${COMMENT_OPEN} ${body.slice(indent.length)} ${COMMENT_CLOSE}`;
  const moved = COMMENT_OPEN.length + 1;
  return { start: from, end: to, text: written, select: { start: start + moved, end: end + moved } };
}

/** The comment for a selection of part of one line; undefined when the whole lines are to be commented. */
function commentInLine(text: string, start: number, end: number): TextChange | undefined {
  if (start === end) return undefined;
  const selected = text.slice(start, end);
  if (selected.includes('\n')) return undefined;
  const line = lineAt(text, start);
  const whole = text.slice(line.start, line.end);
  // A selection inside a comment of the line, or that is one: that comment comes off.
  const found = /<!--[ \t]?([\s\S]*?)[ \t]?-->/g;
  for (let match = found.exec(whole); match; match = found.exec(whole)) {
    const from = line.start + match.index;
    const to = from + match[0].length;
    if (start < from || end > to) continue;
    // The whole line being this one comment is the whole-line case.
    if (whole.trim() === match[0]) return undefined;
    const inner = match[1]!;
    const innerAt = from + match[0].indexOf(inner, COMMENT_OPEN.length);
    const shift = (at: number): number => Math.min(from + inner.length, Math.max(from, at - (innerAt - from)));
    return { start: from, end: to, text: inner, select: { start: shift(start), end: shift(end) } };
  }
  if (selected.trim() === whole.trim()) return undefined;
  const moved = COMMENT_OPEN.length + 1;
  return {
    start, end, text: `${COMMENT_OPEN} ${selected} ${COMMENT_CLOSE}`,
    select: { start: start + moved, end: end + moved },
  };
}

/** What is being typed at the cursor, when there is something to offer for it. */
export type CompletionContext =
  /** After `@`: a label. `from` is where the label starts (after the `@`). */
  | { readonly kind: 'reference'; readonly from: number; readonly typed: string; readonly lineStart: boolean }
  /** Inside the quotes of `@import "…"`: a path. `from` is just after the opening quote. */
  | { readonly kind: 'import'; readonly from: number; readonly typed: string };

export function completionContext(text: string, at: number): CompletionContext | undefined {
  if (inFence(text, at)) return undefined;
  const line = lineAt(text, at);
  const before = text.slice(line.start, at);
  const path = /^[ \t]*@import[ \t]+"([^"]*)$/.exec(before);
  if (path) return { kind: 'import', from: at - path[1]!.length, typed: path[1]! };
  // Not inside a code span: an odd number of backticks before the cursor.
  if (((before.match(/`/g) ?? []).length % 2) === 1) return undefined;
  const reference = /(^|[^\w@.])@([A-Za-z0-9_-]*)$/.exec(before);
  if (!reference) return undefined;
  return {
    kind: 'reference', from: at - reference[2]!.length, typed: reference[2]!,
    lineStart: before.trim() === `@${reference[2]}`,
  };
}

/**
 * The front matter keys DocPresenter reads, in the order a document usually
 * writes them. A repository may list more on its cover (settings.yml).
 */
export const FRONTMATTER_KEYS = [
  'document', 'title', 'version', 'status', 'author', 'updated', 'date',
  'theme', 'paper', 'output', 'contents', 'figures', 'kind',
] as const;

/** Where the cursor is in the front matter: writing a key, or the value of one. */
export type FrontmatterContext =
  /**
   * At the start of a line, a key being typed (or none yet): `from`–`to` is
   * the word to replace, `present` the keys the front matter already has on
   * its other lines.
   */
  | { readonly kind: 'key'; readonly from: number; readonly to: number; readonly typed: string; readonly present: readonly string[] }
  /** After `key:`, its value being typed: `from` is where the value starts. */
  | { readonly kind: 'value'; readonly key: string; readonly from: number; readonly typed: string };

/** The cursor's place in the front matter; undefined when it is not inside one. */
export function frontmatterContext(text: string, at: number): FrontmatterContext | undefined {
  const lines = linesOf(text);
  if (lines[0]?.text.trim() !== '---') return undefined;
  const here = lines.findIndex(line => at >= line.start && at <= line.end);
  if (here < 1) return undefined;
  // Inside: no closing `---` (or `...`) before the cursor's line.
  for (let n = 1; n < here; n++) if (/^(---|\.\.\.)\s*$/.test(lines[n]!.text)) return undefined;
  const line = lines[here]!;
  if (/^(---|\.\.\.)\s*$/.test(line.text)) return undefined;
  const before = text.slice(line.start, at);
  const value = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(before);
  if (value) return { kind: 'value', key: value[1]!, from: at - value[2]!.length, typed: value[2]! };
  const key = /^[A-Za-z_][\w-]*$|^$/.exec(before);
  // A key goes at the line's start; what follows the cursor may only finish the word.
  const after = /^[\w-]*/.exec(text.slice(at, line.end))![0];
  if (!key || text.slice(at + after.length, line.end).trim() !== '') return undefined;
  const present: string[] = [];
  for (let n = 1; n < lines.length; n++) {
    if (/^(---|\.\.\.)\s*$/.test(lines[n]!.text)) break;
    if (n === here) continue;
    const written = /^([A-Za-z_][\w-]*)[ \t]*:/.exec(lines[n]!.text);
    if (written) present.push(written[1]!);
  }
  return { kind: 'key', from: line.start, to: at + after.length, typed: before, present };
}

/** A label that can be referred to, with what it is. */
export interface LabelCandidate {
  readonly label: string;
  readonly kind: ElementKind;
  /** `3` or `2.1`, as the reference would read; undefined when unnumbered. */
  readonly number: string | undefined;
  readonly caption: string | undefined;
}

/**
 * Every label the document can refer to, its included documents' among them,
 * numbered as the build numbers them. `read` reads a file by the path the
 * document writes for it.
 */
export function labelCandidates(source: string, read: DocumentReader, locale: Locale = DEFAULT_LOCALE): LabelCandidate[] {
  let document;
  try {
    // The document is placed in its own folder, so the paths it writes are the
    // paths `read` takes.
    document = expandDocument(parseDocument(source), 'document.md', read, locale).document;
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const found: LabelCandidate[] = [];
  for (const element of resolveDocument(document, locale).elements) {
    if (element.label === undefined || seen.has(element.label)) continue;
    seen.add(element.label);
    found.push({ label: element.label, kind: element.kind, number: element.number, caption: element.caption });
  }
  return found;
}

/** The files `@import` can take in: drawings, tables, Mermaid, documents and pictures. */
export const IMPORTABLE = /\.(dgm|table|xlsx|mmd|mermaid|ermlx|md|png|jpe?g|gif|webp|svg)$/i;
