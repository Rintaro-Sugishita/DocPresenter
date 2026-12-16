// Comments on one cell of a table.
//
// A table on the page is either a `.table` file placed as a figure, or a
// Markdown table written in the prose. Either way each of its cells is a run
// of one line of the source, between two `|`. A comment on a cell is anchored
// to that run (design/review-model.md §3), so it is found on that cell again —
// and not on the first cell elsewhere in the table that holds the same words,
// which is what searching the whole table for them did.

import {
  byteLength, findPrinted, importedPathOf, sliceBytes, withContext, type Anchor, type Precision,
} from '@docpresenter/base';
import { markdownTables, parseTable } from '@docpresenter/markdown';

/** Where a cell's words are on its line: string indices, the padding left out. */
interface Field { readonly start: number; readonly end: number }

/**
 * The fields of a grid line, as ranges of the line. A field with nothing in it
 * is its padding, so an empty cell still has somewhere to be.
 */
export function fieldRanges(line: string): Field[] {
  const fields: Field[] = [];
  const open = line.indexOf('|');
  if (open < 0) return fields;
  let from = open + 1;
  const close = (to: number): void => {
    const raw = line.slice(from, to);
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    fields.push(raw.trim() === '' ? { start: from, end: to } : { start: from + lead, end: to - trail });
  };
  for (let i = from; i < line.length; i++) {
    if (line[i] === '\\' && line[i + 1] === '|') { i++; continue; }
    if (line[i] === '|') { close(i); from = i + 1; }
  }
  if (line.slice(from).trim() !== '') close(line.length);
  return fields;
}

/** A line of the source and where it starts, in bytes. */
interface SourceLine { readonly text: string; readonly start: number }

function linesOf(source: string): SourceLine[] {
  const out: SourceLine[] = [];
  let at = 0;
  for (const text of source.split('\n')) {
    out.push({ text, start: at });
    at += byteLength(text) + 1;
  }
  return out;
}

/** A field of a line, in bytes of the file. */
function fieldSpan(line: SourceLine, column: number): { start: number; end: number } | undefined {
  const field = fieldRanges(line.text)[column];
  if (!field) return undefined;
  return {
    start: line.start + byteLength(line.text.slice(0, field.start)),
    end: line.start + byteLength(line.text.slice(0, field.end)),
  };
}

/** Which field of a line a byte range lies in, if it lies in one. */
function fieldAt(line: SourceLine, start: number, end: number): number | undefined {
  const fields = fieldRanges(line.text);
  for (let column = 0; column < fields.length; column++) {
    const span = fieldSpan(line, column)!;
    if (start >= span.start && end <= span.end) return column;
  }
  return undefined;
}

/** The grid line of a `.table` that a cell key (`h/2`, `5/1`) is on. */
function tableLine(source: string, row: string): SourceLine | undefined {
  let table;
  try { table = parseTable(source); } catch { return undefined; }
  const grid = row === 'h' ? table.header : table.rows[Number(row)]?.line;
  if (!grid) return undefined;
  // The grid line's own text may have lost its line ending's CR; the line in
  // the file read as LF is the same text.
  return { text: sliceBytes(source, grid.span.start, grid.span.end), start: grid.span.start };
}

/** The byte range of a cell of a `.table`, named as the page names it. */
export function tableCellSpan(source: string, key: string): { start: number; end: number } | undefined {
  const [row, column] = key.split('/');
  if (row === undefined || column === undefined) return undefined;
  const line = tableLine(source, row);
  return line ? fieldSpan(line, Number(column)) : undefined;
}

/** The cell of a `.table` a byte range lies in, as the page names it (`h/2`, `5/1`). */
export function tableCellAt(source: string, start: number, end: number): string | undefined {
  let table;
  try { table = parseTable(source); } catch { return undefined; }
  const lines: { key: string; span: { start: number; end: number } }[] = [
    { key: 'h', span: table.header.span }, ...table.rows.map((row, r) => ({ key: String(r), span: row.line.span })),
  ];
  for (const { key, span } of lines) {
    if (start < span.start || end > span.end) continue;
    const column = fieldAt({ text: sliceBytes(source, span.start, span.end), start: span.start }, start, end);
    return column === undefined ? undefined : `${key}/${column}`;
  }
  return undefined;
}

/**
 * The Markdown tables written inside a block of the document, as the lines
 * of each: its heading row first, then its rows (the `---` line left out), in
 * the order the page shows them.
 */
function proseTables(source: string, block: { start: number; end: number }): SourceLine[][] {
  const lines = linesOf(source);
  const first = sliceBytes(source, 0, block.start).split('\n').length - 1;
  const last = first + sliceBytes(source, block.start, block.end).split('\n').length - 1;
  return markdownTables(source)
    .filter(one => one.first >= first && one.last <= last)
    .map(one => [lines[one.first]!, ...lines.slice(one.first + 2, one.last + 1)]);
}

/** The cell a range lies in, in a Markdown table inside a block: which table, which row (0 the heading), which column. */
export function proseCellAt(
  source: string, block: { start: number; end: number }, start: number, end: number,
): { table: number; row: number; column: number } | undefined {
  const tables = proseTables(source, block);
  for (let table = 0; table < tables.length; table++) {
    const rows = tables[table]!;
    for (let row = 0; row < rows.length; row++) {
      const line = rows[row]!;
      if (start < line.start || end > line.start + byteLength(line.text)) continue;
      const column = fieldAt(line, start, end);
      return column === undefined ? undefined : { table, row, column };
    }
  }
  return undefined;
}

/** The element on the page that shows a cell of a Markdown table found with `proseCellAt`. */
export function proseCellElement(block: Element, at: { table: number; row: number; column: number }): HTMLElement | undefined {
  const table = block.querySelectorAll('table')[at.table];
  const row = table?.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr')[at.row];
  return (row?.querySelectorAll<HTMLElement>(':scope > th, :scope > td')[at.column]) ?? undefined;
}

export interface CellFound {
  readonly anchor: Anchor;
  readonly precision: Precision;
  readonly marked: string;
}

/**
 * The anchor for a comment on the table cell `target` is in: the cell's run of
 * its line, narrowed to `marked` when those words are in it. Undefined when
 * the target is in no cell of a table this document placed or wrote.
 */
export function cellAnchor(
  target: Element, documentPath: string, read: (path: string) => string | undefined, marked?: string,
): CellFound | undefined {
  const cell = target.closest<HTMLElement>('td, th');
  if (!cell || cell.closest('[data-doc]')) return undefined;
  const words = cell.textContent?.trim() ?? '';
  const figure = cell.closest<HTMLElement>('.dp-figure[data-path]');
  let file: string | undefined;
  let span: { start: number; end: number } | undefined;
  if (figure) {
    const key = cell.dataset['cell'];
    file = importedPathOf(documentPath, `@import "${figure.dataset['path']}"`);
    if (!file || !key || !/\.table$/i.test(file)) return undefined;
    const text = read(file);
    span = text === undefined ? undefined : tableCellSpan(text, key);
  } else {
    const block = cell.closest<HTMLElement>('.dp-prose[data-span]');
    const table = cell.closest('table');
    const row = cell.closest('tr');
    if (!block || !table || !row) return undefined;
    const [from, to] = (block.dataset['span'] ?? '').split(',').map(Number);
    if (from === undefined || to === undefined || Number.isNaN(from)) return undefined;
    file = documentPath;
    const text = read(file);
    if (text === undefined) return undefined;
    const rows = [...table.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr')];
    const index = [...block.querySelectorAll('table')].indexOf(table);
    const line = proseTables(text, { start: from, end: to })[index]?.[rows.indexOf(row)];
    span = line ? fieldSpan(line, [...row.children].indexOf(cell)) : undefined;
  }
  if (!file || !span) return undefined;
  const source = read(file) ?? '';
  const narrowed = marked && marked.trim() !== '' ? findPrinted(source, span.start, span.end, marked) : undefined;
  const range = narrowed ?? { ...span, quote: sliceBytes(source, span.start, span.end) };
  return {
    anchor: withContext({ file, start: range.start, end: range.end, quote: range.quote }, source),
    precision: 'text',
    marked: narrowed ? marked! : words || range.quote,
  };
}
