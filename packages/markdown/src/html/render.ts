// Renders a document to HTML. Every element carries the byte range it came
// from, so the DOM is itself the source map a review comment anchors through.

import { byteLength, DEFAULT_LOCALE, describeError, type ByteSpan, type Locale } from '@docpresenter/base';
import { MARKDOWN_MESSAGES } from '../messages.js';
import {
  parseDiagram, renderDiagram, renderOverlay, specimenOf, withParts, withoutNotes } from '@docpresenter/diagram';
import { describe, referenceWords } from '../numbering/resolve.js';
import { parseTable } from '../table/parse.js';
import { importedHeadingOf, sheetsOf } from '../document/sheets.js';
import type { Block, DocumentFile, Heading, Import } from '../document/model.js';
import { headingIdsOf, pagesOf, type PageTurn } from '../document/headings.js';
import type { NumberedElement, ResolvedDocument } from '../numbering/model.js';
import { markdown, mermaidFigure, viewOf, type RenderEnv } from './markdown.js';
import { joinPath } from './path.js';
import { documentVariables, expandVariables } from '../document/variables.js';
import { legend, markClass, markOf, type DiffMarks, type RemovedText } from './diff.js';
import { escapeAttr, escapeHtml, renderTable, selectRows } from './table.js';

/** Reading referenced files is injected so this package stays platform-neutral. */
export interface ResourceLoader {
  /** Reads a path written in a document, relative to that document. */
  read(path: string): string | undefined;
  /**
   * The address the output should point at for a binary such as an image, or
   * for an `http(s)` address written in the document.
   *
   * A referenced file resolves relative to the document, but the rendered page
   * lives wherever the caller puts it, so only the caller knows the answer.
   * **Undefined means the output cannot carry it** — a build that must deliver
   * one self-contained file answers undefined for a picture it could not
   * inline, and the figure says so rather than pointing at something the
   * reader may not be able to reach.
   */
  url?(path: string): string | undefined;
}

export interface RenderOptions {
  readonly loader: ResourceLoader;
  /** What changed since another version, when the build was told to compare. */
  readonly marks?: DiffMarks;
  /**
   * The language of what the renderer adds: 図 and 表, a missing reference.
   * Taken from the resolution when not given, so the numbers and the words
   * around them agree.
   */
  readonly locale?: Locale;
  /**
   * The document's own path, for `{{FileName}}` and the like. Without it
   * those names are left as written; the date and the front matter still fill in.
   */
  readonly path?: string;
  /** What `{{name}}` stands for, when the caller has worked it out already. */
  readonly variables?: ReadonlyMap<string, string>;
  /**
   * For a preview: show the cover as it will be printed, apart from the first
   * page. What the first sheet writes before its first `##`, when it opens
   * with a `#` heading, is followed by these rows (the cover's fields) and a
   * mark where the cover's page ends. Without it the sheet is as written.
   */
  readonly coverPage?: readonly (readonly [string, string])[];
  /**
   * Whether the drawings' notes are drawn. Yes unless the build was told to
   * leave them out; left out, a drawing is laid out as if it had none.
   */
  readonly diagramNotes?: boolean;
}

export function renderDocument(
  document: DocumentFile, resolved: ResolvedDocument, given: RenderOptions,
): string {
  const options: RenderOptions = {
    ...given, locale: given.locale ?? resolved.locale,
    variables: given.variables
      ?? documentVariables(document.frontmatter, given.path === undefined ? {} : { path: given.path }),
  };
  const elementByBlock = new Map<unknown, NumberedElement>(
    resolved.elements.map(e => [e.block, e]),
  );
  // The document is emitted sheet by sheet: `---` is a boundary between
  // sections, not an element inside one, so the page breaks where the author
  // saw it break while writing.
  const split = sheetsOf(document, resolved);
  // Every heading an anchor, so a link to it lands — labelled or not.
  const headingIds = headingIdsOf(document);
  // The parts a heading turns the paper for (`{page="landscape"}`).
  const pages = pagesOf(document);
  const gone = removedPlacer(split.flatMap(sheet => sheet.blocks), options);
  const sheets = split.map(sheet => {
    const rendered = sheet.blocks
      .map(block => gone(block, piece => renderBlock(piece, elementByBlock, resolved, options, headingIds, pages.get(block))));
    // A sheet with no heading of its own is named by the document it takes in.
    const borrowed = importedHeadingOf(sheet.blocks, path => options.loader.read(path));
    const borrowedNumber = borrowed && sheet.blocks.map(block => resolved.importedHeadings?.get(block))
      .find(element => element?.block.span.start === borrowed.heading.span.start && element.caption === borrowed.heading.text)?.number;
    const title = !borrowed ? sheet.title
      : borrowedNumber ? `${borrowedNumber} ${borrowed.heading.text}` : borrowed.heading.text;
    const section = (classes: string, name: string, span: { start: number; end: number }, body: string, more = ''): string =>
      `<section class="${classes}" data-sheet="${sheet.index}"${more}`
      + ` data-title="${escapeAttr(name)}"`
      + ` data-span="${span.start},${span.end}">\n${body}\n</section>`;
    // The cover, in a preview: the title part of the first sheet, from its `#`
    // to just before its first `##`, on a page of its own with its fields —
    // as the PDF prints it. What follows starts the next page.
    const first = sheet.blocks[0];
    const titled = options.coverPage !== undefined && sheet.index === 1
      && first?.kind === 'heading' && first.level === 1;
    // The number apart, so that the tab's name box offers only the words.
    const shownNumber = borrowed ? borrowedNumber : sheet.number;
    const number = shownNumber ? ` data-number="${escapeAttr(shownNumber)}"` : '';
    if (!titled) return section('dp-sheet', title, sheet.span, rendered.join('\n'), number);
    const at = sheet.blocks.findIndex(block => block.kind === 'heading' && block.level === 2);
    const cut = at < 0 ? sheet.blocks.length : at;
    const fields = options.coverPage!.length === 0 ? [] : [
      '<dl class="dp-cover-fields dp-cover-preview-fields">'
        + options.coverPage!.map(([name, value]) => `<dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd>`).join('')
        + '</dl>',
    ];
    const coverName = MARKDOWN_MESSAGES.in(options.locale ?? DEFAULT_LOCALE)('markdown.cover.sheet');
    const coverSpan = { start: sheet.span.start, end: sheet.blocks[cut - 1]!.span.end };
    const cover = section('dp-sheet dp-cover-sheet', coverName, coverSpan,
      [...rendered.slice(0, cut), ...fields].join('\n'), ' data-cover="true"');
    if (cut === sheet.blocks.length) return cover;
    const restSpan = { start: sheet.blocks[cut]!.span.start, end: sheet.span.end };
    const restTitle = sheet.blocks[cut]!.kind === 'heading' ? titleAfterCover(sheet.blocks[cut]!, resolved) : title;
    const restNumber = resolved.elements.find(element => element.block === sheet.blocks[cut])?.number;
    const restMore = ' data-after-cover="true"' + (restNumber ? ` data-number="${escapeAttr(restNumber)}"` : '');
    return `${cover}\n${section('dp-sheet', restTitle, restSpan, rendered.slice(cut).join('\n'), restMore)}`;
  }).join('\n');
  // The legend belongs to the build, not to the document: it explains marks the
  // author never wrote and cannot remove.
  return options.marks ? `${sheets}\n${legend(options.marks, options.locale)}` : sheets;
}

/** The tab of the page after the cover: its first `##`, numbered as the reader sees it. */
function titleAfterCover(heading: Block, resolved: ResolvedDocument): string {
  const numbered = resolved.elements.find(element => element.block === heading);
  const text = heading.kind === 'heading' ? heading.text : '';
  return numbered?.number ? `${numbered.number} ${text}` : text;
}

/**
 * Puts what is gone from the prose back where it stood, struck through: above
 * the block that took its place or now follows it, between the paragraphs of
 * a block it stood inside, and after the last block of its file when it was
 * at the end. Only when the build was asked to.
 */
function removedPlacer(
  blocks: readonly Block[], options: RenderOptions,
): (block: Block, render: (piece: Block) => string) => string {
  const marks = options.marks;
  if (marks?.showRemoved !== 'strike' || !marks.removed?.length) return (block, render) => render(block);
  const pending = [...marks.removed].sort((x, y) => x.at - y.at);
  const last = new Map<string, Block>();
  for (const block of blocks) last.set(block.doc ?? '', block);
  const locale = options.locale ?? DEFAULT_LOCALE;
  const struck = (text: string): string =>
    `<div class="dp-prose dp-diff-removed">${markdown.render(text, { locale })}</div>`;
  const take = (doc: string, test: (at: number) => boolean): RemovedText[] => {
    const found: RemovedText[] = [];
    for (let i = 0; i < pending.length;) {
      const one = pending[i]!;
      if (one.doc === doc && test(one.at)) { found.push(one); pending.splice(i, 1); } else i++;
    }
    return found;
  };
  return (block, render) => {
    const doc = block.doc ?? '';
    const { start, end } = block.span;
    // Only prose can be cut between its lines; anything inside another block goes above it.
    const cuttable = block.kind === 'prose';
    const parts: string[] = take(doc, at => at <= start || (!cuttable && at < end)).map(one => struck(one.text));
    if (cuttable) {
      const inside = take(doc, at => at > start && at < end);
      parts.push(...cutProse(block, inside.map(one => one.at)).map((piece, i) =>
        (piece ? render(piece) : '') + (inside[i] ? `\n${struck(inside[i]!.text)}` : '')).filter(Boolean));
    } else {
      parts.push(render(block));
    }
    if (last.get(doc) === block) parts.push(...take(doc, () => true).map(one => struck(one.text)));
    return parts.join('\n');
  };
}

/**
 * A prose block cut at line starts (byte offsets in the file), as one block
 * per stretch between them; a stretch that is only blank lines is undefined.
 */
function cutProse(block: Extract<Block, { kind: 'prose' }>, cuts: readonly number[]): (Block | undefined)[] {
  const lines = block.text.split('\n');
  const starts: number[] = [];
  let offset = block.span.start;
  for (const line of lines) { starts.push(offset); offset += byteLength(line) + 1; }
  const at = cuts.map(cut => starts.indexOf(cut)).map(index => (index < 0 ? 0 : index));
  const pieces: (Block | undefined)[] = [];
  let from = 0;
  for (const to of [...at, lines.length]) {
    const text = lines.slice(from, to).join('\n');
    const span = { start: starts[from] ?? block.span.end, end: (starts[from] ?? block.span.end) + byteLength(text) };
    pieces.push(text.trim() === '' ? undefined : { ...block, text, span });
    from = Math.max(from, to);
  }
  return pieces;
}

function renderBlock(
  block: Block,
  elementByBlock: ReadonlyMap<unknown, NumberedElement>,
  resolved: ResolvedDocument,
  options: RenderOptions,
  headingIds?: ReadonlyMap<Heading, string>,
  turned?: PageTurn,
): string {
  // The paper the heading above asked for travels with every block under it,
  // so the PDF prints them on it; a figure's own `{page=…}` comes first.
  const page = turned === undefined ? '' : ` data-page="${turned}"`;
  const span = spanAttr(block) + (block.kind === 'import' ? '' : page);
  switch (block.kind) {
    case 'heading': {
      const number = elementByBlock.get(block)?.number;
      const anchor = headingIds?.get(block) ?? block.label;
      const label = anchor ? ` id="${escapeAttr(anchor)}"` : '';
      const prefix = number ? `<span class="dp-number">${number}</span> ` : '';
      const changed = markClass(markOf(options.marks, block.doc, block.span));
      const marked = changed ? ` class="${changed.trim()}"` : '';
      return `<h${block.level}${label}${marked}${span}>`
        + `${prefix}${inline(block.text, block.span.start, resolved, options.variables)}</h${block.level}>`;
    }
    case 'prose':
      return `<div class="dp-prose${markClass(markOf(options.marks, block.doc, block.span))}"${span}>`
        + `${markdown.render(filled(substitute(block.text, block.span.start, resolved), options.variables), proseEnv(block, resolved.locale))}</div>`;
    case 'import':
      return renderImport(block, elementByBlock.get(block), options, turned);
    case 'separator':
      // Sheets are built from the separators, so one never reaches here.
      return '';
  }
}

function renderImport(
  block: Import, element: NumberedElement | undefined, options: RenderOptions, turned?: PageTurn,
): string {
  const { path, label, attributes } = block;
  const id = label ? ` id="${escapeAttr(label)}"` : '';
  // An address is not a file. Nothing is read for it and nothing is written to
  // the workspace; what the output carries is decided by whoever answers
  // `loader.url`, which is where a build inlines it.
  const body = isAddress(path) || PICTURE.test(path)
    ? picture(path, attributes, options)
    : fromFile(path, attributes, options);

  const caption = element && element.number !== undefined
    ? `<figcaption class="dp-caption">`
      + `<span class="dp-number">${captionPrefix(element, options)}</span>`
      + (element.caption ? ` ${escapeHtml(element.caption)}` : '')
      + `</figcaption>`
    : '';

  // `{page="landscape"}` travels to the output as an attribute: the PDF turns
  // that page over, and the screen ignores it.
  const paper = attributes.get('page') ?? turned;
  const page = paper === undefined ? '' : ` data-page="${escapeAttr(paper)}"`;
  // Where the figure sits is the author's instruction, not the theme's taste,
  // so it travels with the document; how that instruction looks is the theme's.
  const placed = attributes.get('align');
  const align = placed === undefined ? '' : ` data-align="${escapeAttr(placed)}"`;
  return `<figure class="dp-figure${markClass(markOf(options.marks, block.doc, block.span))}"`
    + ` data-kind="${element?.kind ?? 'other'}"`
    + ` data-path="${escapeAttr(path)}"${page}${align}${id}${spanAttr(block)}>`
    // A table's title goes above it and a figure's below, as Japanese
    // design documents (and most style guides) set them: a table is read from
    // its title down, a picture is looked at first and named after.
    + (element?.kind === 'table'
      ? `\n${caption}\n<div class="dp-figure-body"${sized(attributes)}>${body}</div>\n</figure>`
      : `\n<div class="dp-figure-body"${sized(attributes)}>${body}</div>\n${caption}\n</figure>`);
}

/** An `http(s)` address, as opposed to a path in the workspace. */
export function isAddress(path: string): boolean {
  return /^https?:\/\//i.test(path);
}

function fromFile(
  path: string, attributes: ReadonlyMap<string, string>, options: RenderOptions,
): string {
  const source = options.loader.read(path);
  return source === undefined
    ? `<p class="dp-missing">${escapeHtml(say(options, 'markdown.missing', { target: path }))}</p>`
    : renderResource(path, source, attributes, options);
}

export const PICTURE = /\.(png|jpe?g|gif|svg|webp|avif)$/i;

/**
 * A picture, whether it is a file in the workspace or an address on the web.
 *
 * Neither is read as text — a picture has no source to show — so both go
 * through `url`, and both say so when the answer is that the output cannot
 * carry it.
 */
function picture(
  path: string, attributes: ReadonlyMap<string, string>, options: RenderOptions,
): string {
  const src = options.loader.url?.(path);
  if (src === undefined) {
    return isAddress(path)
      ? `<p class="dp-missing">${escapeHtml(say(options, 'markdown.missingImage', { path }))}</p>`
      : `<p class="dp-missing">${escapeHtml(say(options, 'markdown.missing', { target: path }))}</p>`;
  }
  return image(src, attributes);
}

function image(src: string, attributes: ReadonlyMap<string, string>): string {
  const alt = attributes.get('alt') ?? '';
  return `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}">`;
}

/**
 * How wide the author wants it, as a style on the figure's body.
 *
 * This is one of the few places a length reaches the output: the theme decides
 * how a figure looks, but not how big this particular drawing should be, which
 * only the person who put it there knows. A percentage is of the text column,
 * so it survives a change of paper or margins; a length is taken as written.
 */
/**
 * A drawing drawn larger or smaller than its own size (`{zoom="150%"}`), as the
 * author fixed it from the zoom on screen. Only the size the drawing asks for
 * changes: the page still holds it to its width, so it never runs off the paper.
 * A value that is not a percentage leaves the drawing as it is.
 */
function zoomed(svg: string, zoom: string | undefined): string {
  const found = zoom === undefined ? undefined : /^(\d+(?:\.\d+)?)%$/.exec(zoom.trim());
  const scale = found ? Number(found[1]) / 100 : 1;
  if (!(scale > 0) || scale === 1) return svg;
  return svg.replace(
    /^(<svg class="dp-diagram"[^>]*?) width="([\d.]+)" height="([\d.]+)"/,
    (_, head: string, width: string, height: string) =>
      `${head} width="${round(Number(width) * scale)}" height="${round(Number(height) * scale)}"`,
  );
}

const round = (value: number): number => Math.round(value * 100) / 100;

function sized(attributes: ReadonlyMap<string, string>): string {
  const width = attributes.get('width');
  if (width === undefined || !/^[\d.]+(%|px|pt|mm|cm|em|rem|in)$/.test(width.trim())) return '';
  return ` style="width: ${escapeAttr(width.trim())}"`;
}

function captionPrefix(element: NumberedElement, options: RenderOptions): string {
  return describe(element, options.locale);
}

/** One of the renderer's own sentences, in the language of the build. */
function say(
  options: RenderOptions, id: Parameters<ReturnType<typeof MARKDOWN_MESSAGES.in>>[0],
  params: Readonly<Record<string, string>>,
): string {
  return MARKDOWN_MESSAGES.in(options.locale ?? DEFAULT_LOCALE)(id, params);
}

/** What is gone from a table or a drawing and has no place left in it, named and struck through. */
function goneList(
  options: RenderOptions, id: 'markdown.diff.goneColumns' | 'markdown.diff.goneParts', names: readonly string[] | undefined,
): string {
  if (!names?.length) return '';
  return `<p class="dp-diff-gone"><span class="dp-diff-gone-label">${escapeHtml(say(options, id, {}))}</span> `
    + names.map(name => `<del class="dp-diff-removed">${escapeHtml(name)}</del>`).join(' ') + '</p>';
}

function renderResource(
  path: string, source: string, attributes: ReadonlyMap<string, string>, options: RenderOptions,
): string {
  const url = (target: string): string => options.loader.url?.(target) ?? target;
  try {
    return renderKnown(path, source, attributes, url, options);
  } catch (error) {
    // A referenced file can now be edited in place, so a half-written one has
    // to be shown as what it is rather than taking the whole page down.
    const message = describeError(error, options.locale ?? DEFAULT_LOCALE);
    return `<p class="dp-broken">${escapeHtml(say(options, 'markdown.unreadable', { target: path, message }))}</p>`
      + `<pre class="dp-unrendered">${escapeHtml(source.trim())}</pre>`;
  }
}

function renderKnown(
  path: string, source: string, attributes: ReadonlyMap<string, string>,
  url: (target: string) => string, options: RenderOptions,
): string {
  // A sheet of a workbook arrives as the text of a table: the host turned it into one.
  const workbook = /\.xlsx(#.*)?$/i.test(path);
  if (path.toLowerCase().endsWith('.table') || workbook) {
    const table = parseTable(source);
    const found = options.marks?.tables.get(path);
    const strike = options.marks?.showRemoved === 'strike';
    const marks = found && !strike ? { cells: found.cells, rows: found.rows } : found;
    const rows = attributes.get('rows');
    const columns = strike ? goneList(options, 'markdown.diff.goneColumns', found?.removedColumns) : '';
    if (rows === undefined) return renderTable(table, marks) + columns;
    const selected = selectRows(table, rows);
    if (!selected) {
      return `<p class="dp-missing">${escapeHtml(say(options, 'markdown.missingRange', { rows }))}</p>`;
    }
    // Rows picked out of a table have nowhere to put the rows that are gone.
    return renderTable(selected, marks && { ...marks, removedRows: [] }) + columns;
  }
  if (/\.(mmd|mermaid)$/i.test(path)) {
    // The choice between the drawing and its code is on the `@import` line,
    // which is the range the figure already carries.
    return mermaidFigure(source, viewOf(attributes.get('view')), undefined);
  }
  if (path.toLowerCase().endsWith('.dgm')) {
    // Parts are resolved before anything looks at the drawing, so everything
    // downstream sees ordinary shapes. The library is named relative to the
    // drawing, as the overlay's image is.
    const read = withParts(parseDiagram(source),
      used => options.loader.read(joinPath(path, used)));
    const diagram = options.diagramNotes === false ? withoutNotes(read) : read;
    const marks = options.marks?.diagrams.get(path);
    // A picture a shape points at is written relative to the drawing, as the
    // library is, not to the document.
    const picture = (target: string): string => (isAddress(target) ? url(target) : url(joinPath(path, target)));
    // A library has nothing of its own to place, so what it draws is itself.
    if (diagram.mode === 'parts') {
      return renderDiagram(
        specimenOf(diagram, used => options.loader.read(joinPath(path, used)), options.locale),
        picture, marks, options.locale);
    }
    const gone = options.marks?.showRemoved === 'strike' && marks?.removed
      ? goneList(options, 'markdown.diff.goneParts', [...marks.removed.nodes, ...marks.removed.edges]) : '';
    if (diagram.mode !== 'overlay') {
      return zoomed(renderDiagram(diagram, picture, marks, options.locale), attributes.get('zoom')) + gone;
    }
    // The image is written relative to the diagram, not to the document.
    const image = diagram.image === undefined ? undefined : url(joinPath(path, diagram.image));
    return renderOverlay(diagram, image, options.locale);
  }

  // Diagrams and delegated formats are not rendered yet; the source is shown so
  // nothing is silently dropped.
  return `<pre class="dp-unrendered" data-path="${escapeAttr(path)}">${escapeHtml(source.trim())}</pre>`;
}

const REFERENCE = /@(?:([A-Za-z0-9][\w.-]*):)?((?:fig|tbl|sec|req|des|tst)-[A-Za-z0-9_-]+)/g;

/**
 * Replaces `@label` with the text it resolves to. The byte range of the
 * reference itself is carried through, so a comment on the rendered text maps
 * back to the `@label` in the source rather than to the substituted number.
 */
function substitute(text: string, baseOffset: number, resolved: ResolvedDocument): string {
  // Code is shown as it was written: `@fig-a` in a code block is text.
  const code = codeRanges(text);
  REFERENCE.lastIndex = 0;
  return text.replace(REFERENCE, (whole, document: string | undefined, label: string, index: number) => {
    if (code.some(([from, to]) => index >= from && index < to)) return whole;
    const words = referenceWords(resolved, document, label);
    if (words === undefined) return whole;
    const start = baseOffset + byteLength(text.slice(0, index));
    const end = start + byteLength(whole);
    // Into another document: its words, and no link — where that document's
    // page is depends on how it was written out, which this page cannot know.
    if (document !== undefined && document !== resolved.number) {
      return `<span class="dp-ref dp-ref-across" data-ref="${escapeAttr(`${document}:${label}`)}"`
        + ` data-span="${start},${end}">${escapeHtml(words)}</span>`;
    }
    return `<a class="dp-ref" href="#${escapeAttr(label)}" data-ref="${escapeAttr(label)}"`
      + ` data-span="${start},${end}">${escapeHtml(words)}</a>`;
  });
}

/** Where the fenced code blocks of a prose block are, by character. */
function codeRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let at = 0;
  let open: { fence: string; from: number } | undefined;
  for (const line of text.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.replace(/\r$/, ''));
    if (open === undefined && marker) open = { fence: marker[1]!, from: at };
    else if (open !== undefined && marker && marker[1]![0] === open.fence[0]
      && marker[1]!.length >= open.fence.length && marker[2]!.trim() === '') {
      ranges.push([open.from, at + line.length]);
      open = undefined;
    }
    at += line.length + 1;
  }
  if (open !== undefined) ranges.push([open.from, text.length]);
  return ranges;
}

/**
 * Where each line of a prose block is in the file, for the parts of it an
 * editor can change without opening the text — the view of a Mermaid block.
 * A block pulled in from another document has no range in this one.
 */
function proseEnv(block: Extract<Block, { kind: 'prose' }>, locale: Locale): RenderEnv {
  if (block.doc !== undefined) return { locale };
  const lines = block.text.split('\n');
  const starts: number[] = [];
  let offset = block.span.start;
  for (const line of lines) {
    starts.push(offset);
    offset += byteLength(line) + 1;
  }
  return {
    locale,
    lineSpan: line => {
      const start = starts[line];
      const text = lines[line];
      return start === undefined || text === undefined
        ? undefined
        : { start, end: start + byteLength(text.replace(/\r$/, '')) };
    },
  };
}

function inline(
  text: string, baseOffset: number, resolved: ResolvedDocument, names?: ReadonlyMap<string, string>,
): string {
  return markdown.renderInline(filled(substitute(text, baseOffset, resolved), names));
}

/**
 * `{{name}}` replaced by what it stands for. The value is text, not Markdown:
 * a version written `1.0*` is shown with its star.
 */
function filled(text: string, names: ReadonlyMap<string, string> | undefined): string {
  if (names === undefined || !text.includes('{{')) return text;
  const safe = new Map([...names].map(([name, value]) => [name,
    escapeHtml(value).replace(/[\\`*_[\]{}()#+!|~-]/g, char => `\\${char}`)]));
  return expandVariables(text, safe);
}

/**
 * The source map, as an attribute. A block pulled in from another file also
 * says which file, because a byte range on its own would be read as a range of
 * the document being rendered.
 */
function spanAttr(block: { readonly span: ByteSpan; readonly doc?: string }): string {
  const doc = block.doc === undefined ? '' : ` data-doc="${escapeAttr(block.doc)}"`;
  return ` data-span="${block.span.start},${block.span.end}"${doc}`;
}
