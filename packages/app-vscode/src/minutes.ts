// What the minutes mode's buttons write: a decision, an action item, the time.
//
// Each finds its section by its heading — the shipped template's words, in
// either language — and works out the change as text, so the screen only has
// to write it and open the line for typing. Offsets are characters of the
// document's LF text; the screen turns them into bytes.

/** A change to the document, and where the caret goes after it. */
export interface MinutesChange {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** Where to type next, in the document as changed. */
  readonly caret: number;
}

/** The headings each section is found by. A heading that starts with one of these is it. */
export const SECTION_NAMES = {
  decisions: ['決定事項', 'Decisions'],
  actions: ['宿題', 'アクションアイテム', 'Action items', 'Actions'],
  discussion: ['議事内容', 'Discussion'],
} as const;

export type MinutesSection = keyof typeof SECTION_NAMES;

interface Lines { readonly lines: readonly string[]; readonly starts: readonly number[] }

function linesOf(source: string): Lines {
  const lines = source.split('\n');
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) { starts.push(at); at += line.length + 1; }
  return { lines, starts };
}

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*(?:\{[^}]*\})?[ \t]*$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/;
const PLACEHOLDER = /^〈[^〉]*〉\s*$/;

/** The section under a heading named so: its heading's line, and the line after its last. */
function sectionOf(text: Lines, section: MinutesSection): { heading: number; end: number } | undefined {
  const { lines } = text;
  let at = 0;
  // The front matter is not the document.
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1);
    at = close < 0 ? lines.length : close + 1;
  }
  let fence: string | undefined;
  let found: { heading: number; level: number } | undefined;
  for (; at < lines.length; at++) {
    const line = lines[at]!;
    const opens = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence !== undefined) { if (opens && opens[1]![0] === fence[0] && opens[1]!.length >= fence.length) fence = undefined; continue; }
    if (opens) { fence = opens[1]!; continue; }
    const heading = HEADING.exec(line);
    if (found) {
      if (line.trim() === '---' || (heading && heading[1]!.length <= found.level)) return { heading: found.heading, end: at };
      continue;
    }
    if (heading && SECTION_NAMES[section].some(name => heading[2]!.startsWith(name))) {
      found = { heading: at, level: heading[1]!.length };
    }
  }
  return found ? { heading: found.heading, end: lines.length } : undefined;
}

/** The last line of a section that is not blank: its heading, when it has nothing under it. */
function lastLine(text: Lines, section: { heading: number; end: number }): number {
  for (let at = section.end - 1; at > section.heading; at--) if (text.lines[at]!.trim() !== '') return at;
  return section.heading;
}

/** Where a line ends. */
const endOf = (text: Lines, line: number): number => text.starts[line]! + text.lines[line]!.length;

/**
 * A new item in a section's list: a placeholder item (`- 〈…〉`) emptied when
 * there is one, otherwise one more item after the last, numbered on from it.
 * A section with no list starts one. `task` makes it a `- [ ]` item.
 */
function addItem(source: string, section: MinutesSection, task: boolean): MinutesChange | undefined {
  const text = linesOf(source);
  const found = sectionOf(text, section);
  if (!found) return undefined;
  for (let at = found.heading + 1; at < found.end; at++) {
    const item = ITEM.exec(text.lines[at]!);
    if (item && PLACEHOLDER.test(text.lines[at]!.slice(item[0].length))) {
      const start = text.starts[at]! + item[0].length;
      return { start, end: endOf(text, at), text: '', caret: start };
    }
  }
  const last = lastLine(text, found);
  const end = endOf(text, last);
  const items = text.lines.slice(found.heading + 1, last + 1).map(line => ITEM.exec(line)).filter(m => m !== null);
  const top = items.filter(m => m![1] === '');
  const item = ITEM.exec(text.lines[last]!);
  let marker = task ? '- [ ] ' : '- ';
  if (item && top.length > 0) {
    const first = top[0]!;
    const ordered = /^(\d+)([.)])$/.exec(first[2]!);
    const box = task || first[4] !== undefined ? '[ ] ' : '';
    marker = ordered ? `${top.length + Number(ordered[1]!)}${ordered[2]}${first[3]}${box}` : `${first[2]}${first[3]}${box}`;
  }
  const written = `${item ? '\n' : '\n\n'}${marker}`;
  return { start: end, end, text: written, caret: end + written.length };
}

/** A decision: one more item in the decisions' list. */
export function addDecision(source: string): MinutesChange | undefined {
  return addItem(source, 'decisions', false);
}

/** The cells of a table's line, as written between its bars. */
function cellsOf(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
}

/**
 * An action item: a row of the actions' table — the empty one the template
 * leaves, or a new one numbered after the last — or, where the section holds
 * a list rather than a table, a `- [ ]` item.
 */
export function addAction(source: string): MinutesChange | undefined {
  const text = linesOf(source);
  const found = sectionOf(text, 'actions');
  if (!found) return undefined;
  const table: number[] = [];
  for (let at = found.heading + 1; at < found.end; at++) {
    if (/^\s*\|/.test(text.lines[at]!)) table.push(at);
    else if (table.length > 0) break;
  }
  if (table.length < 2) return addItem(source, 'actions', true);
  const head = cellsOf(text.lines[table[0]!]!);
  const numbered = /^\s*(No\.?|#|番号|項番)\s*$/i.test(head[0] ?? '');
  const rows = table.slice(2);
  // A row with nothing in it but its number is where the next action goes.
  for (const at of rows) {
    const cells = cellsOf(text.lines[at]!);
    if (cells.slice(numbered ? 1 : 0).every(cell => cell.trim() === '')) {
      const line = text.lines[at]!;
      const bar = numbered ? line.indexOf('|', line.indexOf('|') + 1) : line.indexOf('|');
      const start = text.starts[at]! + bar + 1 + (line[bar + 1] === ' ' ? 1 : 0);
      return { start, end: start, text: '', caret: start };
    }
  }
  const lastNumber = rows.map(at => Number(cellsOf(text.lines[at]!)[0]?.trim())).filter(Number.isFinite).pop() ?? rows.length;
  const lead = numbered ? `| ${lastNumber + 1} |` : '|';
  const row = lead + '  |'.repeat(Math.max(1, head.length - (numbered ? 1 : 0)));
  const end = endOf(text, table[table.length - 1]!);
  return { start: end, end, text: `\n${row}`, caret: end + 1 + lead.length + 1 };
}

/** The time as minutes write it: `14:05`. */
export function clockTime(now: Date): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/**
 * The time, when no text is open to put it in: a new paragraph at the end of
 * what was discussed, or of the document when it has no such section.
 */
export function addTime(source: string, time: string): MinutesChange {
  const text = linesOf(source);
  const found = sectionOf(text, 'discussion');
  let last = text.lines.length - 1;
  while (last > 0 && text.lines[last]!.trim() === '') last--;
  if (found) last = lastLine(text, found);
  const end = endOf(text, last);
  const written = `\n\n${time} `;
  return { start: end, end, text: written, caret: end + written.length };
}
