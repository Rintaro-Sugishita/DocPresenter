// A document, as slides.
//
// The rule is in design/pptx-model.md and it is a rule about restraint: one
// slide holds one thing worth showing, and what makes this output worth having
// is that the drawing on it can be edited by the person who receives it. So a
// sheet becomes a slide, its first heading becomes the title, and its figure
// becomes native shapes. Prose that happens to sit beside the figure follows
// it; prose on its own becomes a slide of text.

import { isWorkbookPath } from '@docpresenter/xlsx';
import { parseDiagram, parseRuns, withParts, type Run, withoutNotes } from '@docpresenter/diagram';
import {
  cellAt, columnWidths, describe, displayMath, referenceWords, shownText, fencesOf, MATH_PICTURE, joinPath, parseTable, selectRows, sheetsOf, viewOf,
  type Block as DocBlock, type Cell, type DiffMarks, type DocumentFile,
  type MermaidView, type NumberedElement, type ResolvedDocument, type TableFile,
} from '@docpresenter/markdown';
import { drawingOf, type Block, type Deck, type Slide, type TableCell, type TextLine } from '@docpresenter/pptx';
import type { MermaidPicture } from './build.js';
import { asLf, type Workspace } from './workspace.js';
import { byteLength, describeError } from '@docpresenter/base';
import { BUILD_MESSAGES } from './messages.js';

export interface DeckOptions {
  readonly workspace: Workspace;
  readonly document: DocumentFile;
  readonly resolved: ResolvedDocument;
  readonly title: string;
  readonly foot?: string;
  /** What changed since another version, when the build was told to compare. */
  readonly marks?: DiffMarks;
  /** Mermaid drawings as pictures, by source. A drawing not here is shown as code. */
  readonly pictures?: ReadonlyMap<string, MermaidPicture>;
  /** The document's own path, which a table written in its prose is named after. */
  readonly root?: string;
  /** Whether the drawings' notes go on the slides; yes unless said otherwise. */
  readonly diagramNotes?: boolean;
}

export function deckOf(options: DeckOptions): Deck {
  const { document, resolved } = options;
  const byBlock = new Map<unknown, NumberedElement>(resolved.elements.map(e => [e.block, e]));
  const diagnostics: string[] = [];
  const slides: Slide[] = [];

  for (const sheet of sheetsOf(document, resolved)) {
    const heading = sheet.blocks.find(block => block.kind === 'heading');
    const blocks: Block[] = [];

    for (const block of sheet.blocks) {
      if (block === heading) continue;
      const made = blockOf(block, options, byBlock, diagnostics);
      if (Array.isArray(made)) blocks.push(...made);
      else if (made) blocks.push(made);
    }
    if (blocks.length === 0 && heading === undefined) continue;

    const titleDoc = heading?.doc ?? options.root;
    slides.push({
      title: heading?.kind === 'heading'
        ? titleOf(heading, byBlock) : undefined,
      ...(heading && titleDoc !== undefined && options.root !== undefined ? {
        titleSource: {
          doc: titleDoc, root: options.root,
          lines: [{ start: heading.span.start, end: heading.span.end, kind: 'heading' as const }],
        },
      } : {}),
      blocks,
      ...(options.foot ? { foot: options.foot } : {}),
    });
  }

  return { title: options.title, slides, diagnostics };
}

export function titleOf(heading: DocBlock, byBlock: ReadonlyMap<unknown, NumberedElement>): string {
  if (heading.kind !== 'heading') return '';
  const number = byBlock.get(heading)?.number;
  return number ? `${number} ${heading.text}` : heading.text;
}

function blockOf(
  block: DocBlock, options: DeckOptions,
  byBlock: ReadonlyMap<unknown, NumberedElement>, diagnostics: string[],
): Block | Block[] | undefined {
  if (block.kind === 'prose') return proseBlocks(block.text, options, block.doc ?? options.root, block.span.start);
  if (block.kind !== 'import') return undefined;

  const source = asLf(options.workspace).read(block.path);
  const caption = captionOf(block, byBlock, options);
  const { locale } = options.resolved;
  const t = BUILD_MESSAGES.in(locale);

  if (/\.dgm$/i.test(block.path)) {
    if (source === undefined) {
      diagnostics.push(t('build.missing', { target: block.path }));
      return undefined;
    }
    try {
      const marks = options.marks?.diagrams.get(block.path)?.nodes;
      // Resolved first, so a part reaches PowerPoint as what it draws rather
      // than as a name PowerPoint has never heard of.
      const drawing = withParts(parseDiagram(source),
        used => asLf(options.workspace).read(joinPath(block.path, used)));
      return drawingOf(options.diagramNotes === false ? withoutNotes(drawing) : drawing, {
        diagnostics, locale, source: block.path,
        // A picture a shape points at is written from the drawing.
        picture: path => options.workspace.dataUrl?.(joinPath(block.path, path)),
        ...(marks ? { marks } : {}),
      });
    } catch (error) {
      diagnostics.push(t('build.unreadableFile', { path: block.path, message: describeError(error, locale) }));
      return undefined;
    }
  }
  // A workbook's sheet arrives as the text of a table (workspace.ts).
  if (/\.table$/i.test(block.path) || isWorkbookPath(block.path)) {
    if (source === undefined) {
      diagnostics.push(t('build.missing', { target: block.path }));
      return undefined;
    }
    try {
      const whole = parseTable(source);
      // A partial reference takes the rows it names, the same as it does in the
      // document; a slide showing the whole table would say something else.
      const rows = block.attributes.get('rows');
      const chosen = rows === undefined ? whole : selectRows(whole, rows);
      if (!chosen) {
        diagnostics.push(t('build.missingRange', { rows: rows ?? '' }));
        return undefined;
      }
      // Some of its rows only: named so, since a slide of some rows cannot be
      // lined up with the file's cells when it comes back.
      return tableOf(chosen, rows === undefined ? block.path : `${block.path}#rows=${rows}`);
    } catch (error) {
      diagnostics.push(t('build.unreadableFile', { path: block.path, message: describeError(error, locale) }));
      return undefined;
    }
  }
  if (/\.(png|jpe?g|gif)$/i.test(block.path)) {
    const data = options.workspace.dataUrl?.(block.path);
    if (data === undefined) {
      diagnostics.push(t('build.unreadableImage', { path: block.path }));
      return undefined;
    }
    // The slide sizes it; the proportions come from the file, which is not
    // read here, so a square is assumed and corrected by the writer's fit.
    return { kind: 'picture', data, width: 1600, height: 900 };
  }

  if (/\.(mmd|mermaid)$/i.test(block.path)) {
    if (source === undefined) {
      diagnostics.push(t('build.missing', { target: block.path }));
      return undefined;
    }
    return mermaidBlocks(source, viewOf(block.attributes.get('view')), options);
  }

  diagnostics.push(caption
    ? t('build.notSlideCaptioned', { path: block.path, caption })
    : t('build.notSlide', { path: block.path }));
  return undefined;
}

function captionOf(
  block: DocBlock, byBlock: ReadonlyMap<unknown, NumberedElement>, options: DeckOptions,
): string | undefined {
  const element = byBlock.get(block);
  return element ? describe(element, options.resolved.locale) : undefined;
}

/**
 * Prose, with its code blocks set as code and its Mermaid blocks shown the way
 * the author chose. A drawing goes on the slide as a picture: Mermaid has no
 * shapes PowerPoint could hand back, unlike a `.dgm`.
 */
function proseBlocks(text: string, options: DeckOptions, source?: string, start?: number): Block[] {
  const lines = text.split('\n').map(line => line.replace(/\r$/, ''));
  const blocks: Block[] = [];
  let paragraphs: (readonly Run[])[] = [];
  // Where each paragraph's line is in the document, so the box can be named
  // after them and a paragraph retyped in PowerPoint finds its way back.
  let origins: (TextLine | undefined)[] = [];
  const offsets: number[] = [];
  const raw = text.split('\n');
  for (let i = 0, at = start ?? 0; i < raw.length; i += 1) {
    offsets.push(at);
    at += byteLength(raw[i]!) + 1;
  }
  const lineAt = (index: number, kind: TextLine['kind']): TextLine | undefined => {
    if (start === undefined || index >= lines.length) return undefined;
    return { start: offsets[index]!, end: offsets[index]! + byteLength(lines[index]!), kind };
  };
  const named = source !== undefined && options.root !== undefined && start !== undefined;
  const flush = (): void => {
    if (paragraphs.length > 0) {
      blocks.push({
        kind: 'text', paragraphs,
        ...(named ? { source: { doc: source!, root: options.root!, lines: origins } } : {}),
      });
    }
    paragraphs = [];
    origins = [];
  };
  const prose = (line: string): readonly Run[] => parseRuns(substitute(line, options.resolved));
  const formulas = new Map(displayMath(text).map(one => [one.from, one]));
  /** The lines from..to, as text — and as a table wherever a Markdown table stands. */
  const take = (from: number, to: number): void => {
    for (let at = from; at < to;) {
      // A formula on lines of its own: its picture, or its TeX where none could be made.
      const formula = formulas.get(at);
      if (formula && formula.to < to) {
        flush();
        const picture = options.pictures?.get(`${MATH_PICTURE}${formula.tex}`);
        // A formula is not one line of the document, so its TeX is not named after one.
        blocks.push(picture
          ? { kind: 'picture', data: picture.data, width: picture.width, height: picture.height }
          : { kind: 'text', paragraphs: codeLines(`$$${formula.tex}$$`) });
        at = formula.to + 1;
        continue;
      }
      const table = markdownTable(lines, at, to);
      if (table) {
        flush();
        blocks.push(tableBlock(table, line => prose(line), source));
        at = table.end;
        continue;
      }
      paragraphs.push(prose(lines[at]!));
      origins.push(lineAt(at, 'prose'));
      at += 1;
    }
  };
  let at = 0;
  for (const fence of fencesOf(text)) {
    take(at, fence.from);
    if (fence.language === 'mermaid') {
      flush();
      blocks.push(...mermaidBlocks(fence.content, viewOf(fence.attributes.get('view')), options));
    } else {
      const code = codeLines(fence.content);
      paragraphs.push(...code);
      // The code is the lines between the fences, one paragraph each.
      code.forEach((_, i) => origins.push(fence.to - fence.from - 1 === code.length ? lineAt(fence.from + 1 + i, 'code') : undefined));
    }
    at = fence.to + 1;
  }
  take(at, lines.length);
  flush();
  return blocks;
}

/** A Markdown table found in prose: its header, its rows, and how each column is aligned. */
interface MarkdownTable {
  readonly header: readonly string[];
  readonly align: readonly ('left' | 'center' | 'right' | undefined)[];
  readonly rows: readonly (readonly string[])[];
  /** The line after its last row. */
  readonly end: number;
}

/** `| --- | :-: | --: |` — the line under a table's header. */
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * The GFM table starting at line `at`, if one does: a header line, the
 * delimiter line under it with as many columns, and every line after that
 * holds a `|` until a blank line or the end. The same lines markdown-it reads
 * as a table for the page, so the slide and the page agree on what a table is.
 */
function markdownTable(lines: readonly string[], at: number, end: number): MarkdownTable | undefined {
  const head = lines[at];
  const under = lines[at + 1];
  if (at + 1 >= end || head === undefined || under === undefined) return undefined;
  if (!head.includes('|') || !DELIMITER.test(under)) return undefined;
  const header = cellsOf(head);
  const marks = cellsOf(under);
  if (header.length !== marks.length) return undefined;
  const align = marks.map(mark => {
    const left = mark.startsWith(':');
    const right = mark.endsWith(':');
    return left && right ? 'center' as const : right ? 'right' as const : left ? 'left' as const : undefined;
  });
  const rows: string[][] = [];
  let next = at + 2;
  for (; next < end; next += 1) {
    const line = lines[next]!;
    if (line.trim() === '' || !line.includes('|')) break;
    // A row with too few cells is padded and one with too many is cut, as GFM does.
    const cells = cellsOf(line);
    rows.push(header.map((_, i) => cells[i] ?? ''));
  }
  return { header, align, rows, end: next };
}

/** The cells of one table line: split on `|` that is not escaped, the outer pipes dropped. */
function cellsOf(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < line.length; i += 1) {
    const character = line[i]!;
    if (character === '\\' && line[i + 1] === '|') { cell += '|'; i += 1; continue; }
    if (character === '|') { cells.push(cell); cell = ''; continue; }
    cell += character;
  }
  cells.push(cell);
  const trimmed = cells.map(one => one.trim());
  if (line.trim().startsWith('|')) trimmed.shift();
  if (line.trim().endsWith('|') && !line.trim().endsWith('\\|')) trimmed.pop();
  return trimmed;
}

/** A Markdown table as a native one on the slide, set the way the page sets it. */
function tableBlock(table: MarkdownTable, runs: (text: string) => readonly Run[], source?: string): Block {
  const cell = (text: string, align: 'left' | 'center' | 'right'): TableCell => ({
    runs: runs(text) as Run[], rowSpan: 1, colSpan: 1, covered: 'none', align,
  });
  return {
    kind: 'table',
    columns: table.header.map(() => 1),
    ...(source === undefined ? {} : { source }),
    rows: [
      { header: true, cells: table.header.map((text, i) => cell(text, table.align[i] ?? 'center')) },
      ...table.rows.map(row => ({ header: false, cells: row.map((text, i) => cell(text, table.align[i] ?? 'left')) })),
    ],
  };
}

/** Code, one paragraph per line, set in the code face and never parsed. */
function codeLines(content: string): (readonly Run[])[] {
  return content.replace(/\n$/, '').split('\n').map(line => [{
    text: line.replace(/\r$/, ''), bold: false, italic: false, code: true, colour: undefined,
  }]);
}

/**
 * A Mermaid block on a slide: the picture, its code, or both. A drawing that
 * could not be made is shown as its code — the build has already said why.
 */
function mermaidBlocks(source: string, view: MermaidView, options: DeckOptions): Block[] {
  const picture = view === 'code' ? undefined : options.pictures?.get(source);
  const blocks: Block[] = [];
  if (picture) {
    blocks.push({ kind: 'picture', data: picture.data, width: picture.width, height: picture.height });
  }
  if (view !== 'diagram' || !picture) blocks.push({ kind: 'text', paragraphs: codeLines(source) });
  return blocks;
}

/** `@fig-x` reads as its number on a slide, the same as it does in the document. */
export function substitute(text: string, resolved: ResolvedDocument): string {
  return text.replace(/@(?:([A-Za-z0-9][\w.-]*):)?((?:fig|tbl|sec|req|des|tst)-[A-Za-z0-9_-]+)/g,
    (whole, document: string | undefined, label: string) => referenceWords(resolved, document, label) ?? whole);
}

function tableOf(table: TableFile, source: string): Block {
  const columns = table.columns.map(() => 1);
  // The widths the author wrote as a share of the table, the way the page
  // reads them. A width in another unit says nothing about a slide.
  const widths = columnWidths(table).map(width =>
    width !== undefined && width.endsWith('%') ? Number(width.slice(0, -1)) / 100 : undefined);
  const header: TableCell[] = table.columns.map(column => ({
    runs: parseRuns(column.header) as Run[],
    rowSpan: 1, colSpan: 1, covered: 'none', align: 'center',
  }));

  const rows = table.rows.map((row, r) => ({
    header: false,
    cells: table.columns.map((column, c) => {
      const owner = cellAt(table, r, c);
      if (!owner) return empty();
      if (owner.row !== r) return covered('vertical');
      if (owner.column !== c) return covered('horizontal');
      return {
        runs: parseRuns(shownText(owner)) as Run[],
        rowSpan: owner.rowspan, colSpan: owner.colspan, covered: 'none' as const,
        align: column.align === 'default' ? 'left' as const : column.align,
      };
    }),
  }));

  return {
    kind: 'table', columns, source,
    ...(widths.some(width => width !== undefined) ? { widths } : {}),
    rows: [{ header: true, cells: header }, ...rows],
  };
}

function empty(): TableCell {
  return { runs: [], rowSpan: 1, colSpan: 1, covered: 'none' };
}

function covered(how: 'horizontal' | 'vertical'): TableCell {
  return { runs: [], rowSpan: 1, colSpan: 1, covered: how };
}

export type { Cell };
