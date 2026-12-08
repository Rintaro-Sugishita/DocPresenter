// What the Markdown being written looks like while it is written.
//
// The box a block opens in shows the Markdown itself — every `**`, `#` and `-`
// stays where it is, because a list marker or a table's pipes are things to
// edit, not things to hide. But the text the marks apply to takes the look
// they give it: a bold run is bold, a `###` line is set larger, a colour run
// is in its colour. The marks themselves are dimmed, so the words read first.
//
// This is a highlighter, not a parser: it reads one block a line at a time
// with a handful of patterns, and something it misreads only looks wrong in
// the box — what is written back is the text, untouched.

/** One run of text and the looks it takes. Joined, the runs are the text. */
export interface MarkdownRun {
  readonly text: string;
  /** Class names without the `dp-md-` prefix: `b`, `i`, `code`, `mark`, … */
  readonly looks: readonly string[];
  /** A colour written as `[…]{color=#…}`. */
  readonly color?: string;
}

/** One line: what kind of line it is, and its runs. The line break is not in it. */
export interface MarkdownLine {
  /** `h1`…`h6`, `quote`, `fence`, `code-block`, `table`, `import`, `rule` or undefined for prose. */
  readonly kind: string | undefined;
  readonly runs: readonly MarkdownRun[];
}

const HEADING = /^( {0,3})(#{1,6})([ \t]+|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const QUOTE = /^( {0,3}(?:>[ \t]?)+)/;
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/;
const RULE = /^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/;
const IMPORT = /^[ \t]*@import\b/;
const TABLE = /^[ \t]*\|/;

/** Reads a block of Markdown into lines of runs, for the box to draw. */
export function highlightMarkdown(text: string): MarkdownLine[] {
  const lines: MarkdownLine[] = [];
  let fence: string | undefined;
  for (const line of text.split('\n')) {
    if (fence !== undefined) {
      const closing = FENCE.exec(line);
      if (closing && closing[1]![0] === fence[0] && closing[1]!.length >= fence.length && line.trim() === closing[0].trim()) {
        fence = undefined;
        lines.push({ kind: 'fence', runs: plain(line, ['mark']) });
      } else lines.push({ kind: 'code-block', runs: plain(line, []) });
      continue;
    }
    const opening = FENCE.exec(line);
    if (opening) {
      fence = opening[1]!;
      lines.push({ kind: 'fence', runs: plain(line, ['mark']) });
      continue;
    }
    if (IMPORT.test(line)) { lines.push({ kind: 'import', runs: plain(line, []) }); continue; }
    if (RULE.test(line)) {
      lines.push({ kind: 'rule', runs: plain(line, ['mark']) });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const lead = heading[0];
      // A closing run of #, as in `## 見出し ##`, is a mark as well.
      const close = /[ \t]+#+[ \t]*$/.exec(line.slice(lead.length));
      const body = close ? line.slice(lead.length, lead.length + close.index) : line.slice(lead.length);
      lines.push({
        kind: `h${heading[2]!.length}`,
        runs: [...plain(lead, ['mark']), ...inline(body), ...plain(close?.[0] ?? '', ['mark'])],
      });
      continue;
    }
    const runs: MarkdownRun[] = [];
    let rest = line;
    let kind: string | undefined;
    const quote = QUOTE.exec(rest);
    if (quote) {
      kind = 'quote';
      runs.push(...plain(quote[0], ['mark']));
      rest = rest.slice(quote[0].length);
    }
    const list = LIST.exec(rest);
    if (list && !RULE.test(rest)) {
      runs.push(...plain(list[1]!, []), ...plain(list[2]!, ['list']), ...plain(list[3]!, []));
      if (list[4]) runs.push(...plain(list[4], ['list']));
      rest = rest.slice(list[0].length);
    }
    if (TABLE.test(rest)) {
      kind ??= 'table';
      runs.push(...tableRow(rest));
      lines.push({ kind, runs });
      continue;
    }
    runs.push(...inline(rest));
    lines.push({ kind, runs });
  }
  return lines;
}

/** A table row: its pipes are marks, its cells are prose. */
function tableRow(text: string): MarkdownRun[] {
  const runs: MarkdownRun[] = [];
  let cell = '';
  for (let at = 0; at < text.length; at++) {
    const ch = text[at]!;
    if (ch === '\\' && at + 1 < text.length) { cell += ch + text[at + 1]; at++; continue; }
    if (ch === '|') {
      runs.push(...inline(cell), ...plain('|', ['mark']));
      cell = '';
    } else cell += ch;
  }
  runs.push(...inline(cell));
  // A delimiter row (`|---|:--:|`) is all marks.
  if (/^[\s|:-]+$/.test(text)) return plain(text, ['mark']);
  return runs;
}

function plain(text: string, looks: readonly string[]): MarkdownRun[] {
  return text === '' ? [] : [{ text, looks }];
}

/** What each character of a line takes, before the characters are joined into runs. */
interface Look { readonly looks: Set<string>; color?: string }

/** The inline marks of one line of prose. */
export function inline(text: string): MarkdownRun[] {
  if (text === '') return [];
  // Kept per UTF-16 unit, as the patterns' indices are. A pattern never ends
  // inside a character, so both halves of one outside the BMP look the same.
  const units: Look[] = Array.from({ length: text.length }, () => ({ looks: new Set<string>() }));
  /** Characters already spoken for: code, and the marks of what was found first. */
  const taken = new Array<boolean>(text.length).fill(false);
  const add = (start: number, end: number, look: string): void => {
    for (let i = start; i < end; i++) units[i]!.looks.add(look);
  };
  const mark = (start: number, end: number): void => {
    for (let i = start; i < end; i++) { units[i]!.looks.add('mark'); taken[i] = true; }
  };
  const free = (start: number, end: number): boolean => {
    for (let i = start; i < end; i++) if (taken[i]) return false;
    return true;
  };

  // A backslash keeps the next character from being a mark.
  for (const m of text.matchAll(/\\[\\`*_~^[\]{}()#|@!<>+.-]/g)) {
    mark(m.index, m.index + 1);
    taken[m.index + 1] = true;
  }
  // An attribute block that ends the line — a heading's `{#id}`, a
  // paragraph's `{.class}` — says nothing about the words.
  {
    const attributes = /[ \t]\{[#.][^{}\n]*\}[ \t]*$/.exec(text);
    if (attributes) mark(attributes.index + 1, text.length);
  }
  // Code first: nothing inside it is a mark.
  for (const m of text.matchAll(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g)) {
    if (!free(m.index, m.index + 1)) continue;
    const open = m[1]!.length;
    mark(m.index, m.index + open);
    add(m.index + open, m.index + m[0].length - open, 'code');
    for (let i = m.index + open; i < m.index + m[0].length - open; i++) taken[i] = true;
    mark(m.index + m[0].length - open, m.index + m[0].length);
  }
  // Math: `$…$` is written as it is, so it reads as code does.
  for (const m of text.matchAll(/(?<![\\$])\$(?=\S)([^$\n]*?\S)\$(?!\$)/g)) {
    if (!free(m.index, m.index + m[0].length)) continue;
    mark(m.index, m.index + 1);
    add(m.index + 1, m.index + m[0].length - 1, 'code');
    for (let i = m.index + 1; i < m.index + m[0].length - 1; i++) taken[i] = true;
    mark(m.index + m[0].length - 1, m.index + m[0].length);
  }
  // `[words]{color=#c00 .underline}` and `[words](address)`, and pictures.
  for (const m of text.matchAll(/(!?)\[([^\]\n]*)\](\{[^}\n]*\}|\([^)\n]*\))/g)) {
    if (!free(m.index, m.index + 1)) continue;
    const open = m.index + m[1]!.length + 1;
    const close = open + m[2]!.length;
    mark(m.index, open);
    mark(close, close + 1);
    mark(close + 1, m.index + m[0].length);
    const tail = m[3]!;
    if (m[1] === '!') { add(open, close, 'picture'); continue; }
    if (tail.startsWith('(')) { add(open, close, 'link'); continue; }
    const colour = /(?:^|[\s{])color=(#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?)\b/.exec(tail)?.[1];
    if (colour) for (let i = open; i < close; i++) units[i]!.color = colour;
    if (/(?:^|[\s{])\.underline\b/.test(tail)) add(open, close, 'u');
  }
  // Emphasis, the longer marks first so `**` is not read as two `*`.
  const pairs: readonly [RegExp, number, string][] = [
    [/(?<![*\\])\*\*(?![\s*])([\s\S]*?[^\s\\])\*\*(?!\*)/g, 2, 'b'],
    [/(?<![\w_\\])__(?![\s_])([\s\S]*?[^\s\\])__(?![\w_])/g, 2, 'b'],
    [/(?<![~\\])~~(?![\s~])([\s\S]*?[^\s\\])~~(?!~)/g, 2, 's'],
    [/(?<![*\\])\*(?![\s*])([\s\S]*?[^\s\\*])\*(?!\*)/g, 1, 'i'],
    [/(?<![\w_\\])_(?![\s_])([\s\S]*?[^\s\\_])_(?![\w_])/g, 1, 'i'],
    [/(?<![\\^])\^(?=\S)((?:\\ |[^\s^])+)\^(?!\^)/g, 1, 'sup'],
    [/(?<![\\~])~(?=\S)((?:\\ |[^\s~])+)~(?!~)/g, 1, 'sub'],
  ];
  for (const [pattern, width, look] of pairs) {
    for (const m of text.matchAll(pattern)) {
      const end = m.index + m[0].length;
      if (!free(m.index, m.index + width) || !free(end - width, end)) continue;
      mark(m.index, m.index + width);
      mark(end - width, end);
      add(m.index + width, end - width, look);
    }
  }
  // A cross-reference: `@label`, `@fig:name`.
  for (const m of text.matchAll(/(?<![\w@\\])@[\p{L}\p{N}_][\p{L}\p{N}_:.-]*/gu)) {
    if (free(m.index, m.index + m[0].length)) add(m.index, m.index + m[0].length, 'ref');
  }

  // Join neighbours that look the same.
  const runs: MarkdownRun[] = [];
  let start = 0;
  const key = (look: Look): string => [...look.looks].sort().join(' ') + '|' + (look.color ?? '');
  for (let i = 1; i <= text.length; i++) {
    if (i < text.length && key(units[i]!) === key(units[start]!)) continue;
    const look = units[start]!;
    runs.push({
      text: text.slice(start, i),
      looks: [...look.looks].sort(),
      ...(look.color !== undefined ? { color: look.color } : {}),
    });
    start = i;
  }
  return runs;
}
