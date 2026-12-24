// Turns a laid-out subtree into marks.
//
// Nothing here decides what anything looks like. The theme has already been
// applied by the browser, so every colour, weight and rule width is read back
// through `getComputedStyle` — which is the reason the PDF can share one theme
// with the HTML instead of reimplementing it.

import type { Phrase } from '@docpresenter/base';
import { pdf } from './messages.js';
import { isPdfPicture } from './pictures.js';
import { mapPathData } from './plan.js';
import type { FillItem, FontFamily, Item, TextItem } from './plan.js';

export interface Offset {
  readonly left: number;
  readonly top: number;
}

/**
 * A mark, with the top of the thing it belongs to. The vertical position is
 * kept alongside rather than derived from the mark, because a path's own
 * numbers do not say where its top is and a page break has to know.
 */
export interface Placed {
  readonly item: Item;
  readonly top: number;
  /**
   * The cell this mark belongs to, when that cell is merged down several rows.
   * A page break may fall inside such a cell, and the continuation has to say
   * what it is a continuation of.
   */
  readonly cell?: {
    readonly top: number; readonly bottom: number;
    /** What the text has to fit into, so a continuation can be dropped if it does not. */
    readonly room: number;
  };
}

/** Every mark inside `element`, in document pixels. */
export function collect(
  element: HTMLElement, left: number, top: number, diagnostics: Phrase[],
): Placed[] {
  const at: Offset = { left, top };
  const items: Placed[] = [];
  walk(element, at, items, diagnostics);
  return items;
}

function walk(node: Element, at: Offset, items: Placed[], diagnostics: Phrase[]): void {
  if (node instanceof SVGSVGElement) {
    // A drawing is one unit: every mark in it belongs to the drawing's top, so
    // it travels to a page whole rather than being cut through the middle.
    const top = rectOf(node, at).y;
    items.push(...svgItems(node, at, diagnostics).map(item => ({ item, top })));
    return;                                   // its contents are drawn, not walked
  }
  if (node instanceof HTMLImageElement) {
    const box = rectOf(node, at);
    if (isPdfPicture(node.currentSrc)) {
      items.push({ item: { kind: 'picture', ...box, data: node.currentSrc, ...marks(node) }, top: box.y });
    } else {
      diagnostics.push(pdf('pdf.image', { src: node.currentSrc.slice(0, 60) }));
    }
    return;
  }
  if (node instanceof HTMLElement) {
    // Where a link may land, and where one leads. Neither draws anything; both
    // are carried so that pagination cuts them to a page the way it cuts marks.
    const box = rectOf(node, at);
    if (node.id !== '') {
      items.push({ item: { kind: 'anchor', id: node.id, ...box }, top: box.y });
    }
    const href = node.getAttribute('href');
    if (node instanceof HTMLAnchorElement && href !== null && href.startsWith('#') && href.length > 1) {
      // A link written in Markdown names its heading as a browser escapes it:
      // `[背景](#背景)` arrives as `#%E8%83%8C%E6%99%AF`.
      items.push({ item: { kind: 'link', target: unescaped(href.slice(1)), ...box }, top: box.y });
    } else if (node instanceof HTMLAnchorElement && href !== null && /^(https?:|mailto:)/i.test(href)) {
      items.push({ item: { kind: 'link', target: '', uri: href, ...box }, top: box.y });
    }
    for (const item of background(node, at)) {
      items.push({ item, top: item.kind === 'fill' ? item.y : rectOf(node, at).y });
    }
    if (node instanceof HTMLLIElement) {
      const marker = listMarker(node, at);
      if (marker) items.push({ item: marker, top: box.y });
    }
    for (const child of node.childNodes) {
      if (child instanceof Element) walk(child, at, items, diagnostics);
      else if (child instanceof Text) {
        const cell = mergedCell(node, at);
        // Where the line starts, which is where the run was placed from. The
        // size is not the ascent: taken for it, a run in a face with a short
        // ascent started above its own line, was handed to the piece before,
        // and that piece's neighbour then painted its background over it.
        const ascent = ascentOf(getComputedStyle(node));
        const lines = decorationOf(node);
        for (const run of textRuns(child, node, at)) {
          items.push({ item: run, top: run.y - ascent, ...(cell ? { cell } : {}) });
          for (const line of decorationLines(run, lines)) items.push({ item: line, top: run.y - ascent, ...(cell ? { cell } : {}) });
        }
      }
    }
  }
}

/**
 * The bullet or number in front of a list item. The browser draws it as a
 * `::marker`, which is no element and has no text node, so walking the tree
 * never meets it: left alone, a list prints as indented lines with nothing in
 * front of them. It is set on the item's first line, where the browser put it.
 */
function listMarker(item: HTMLLIElement, at: Offset): TextItem | undefined {
  const style = getComputedStyle(item);
  if (style.display !== 'list-item' || style.visibility === 'hidden') return undefined;
  if (style.listStylePosition !== 'outside') return undefined;
  const type = style.listStyleType;
  const list = item.parentElement;
  let text: string;
  if (type === 'disc') text = '•';
  else if (type === 'circle') text = '◦';
  else if (type === 'square') text = '▪';
  else if (type === 'decimal' && list instanceof HTMLOListElement) {
    const index = [...list.children].filter(child => child instanceof HTMLLIElement).indexOf(item);
    text = `${list.reversed ? list.start - index : list.start + index}.`;
  } else return undefined;
  const line = firstLineTop(item, at);
  if (line === undefined) return undefined;
  const size = parseFloat(style.fontSize);
  const box = rectOf(item, at);
  // A bullet sits about one em left of the text; a number ends a third of
  // an em before it, as the browser sets them.
  const width = text.length === 1 ? size * 0.5 : text.length * size * 0.55;
  const gap = text.length === 1 ? size * 0.55 : size * 0.35;
  return {
    kind: 'text', text, x: box.x - gap - width, y: line + ascentOf(style), size,
    bold: false, italic: false, family: familyOf(style),
    colour: colourOf(style.color) ?? '#000000',
  };
}

/** The top of the first character in `element`, as `textRuns` measures it. */
function firstLineTop(element: Element, at: Offset): number | undefined {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const index = node.data.search(/\S/);
    if (index < 0) continue;
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    return rect.top + window.scrollY - at.top;
  }
  return undefined;
}

/**
 * How long the marks and the gaps of a broken border are, as a multiple of its
 * width. The browser does not say, and these are what it draws.
 */
const DASHES: Record<string, ((width: number) => number[]) | undefined> = {
  dotted: width => [width, width],
  dashed: width => [width * 3, width * 2],
};

/** The fill and the rules of one element. A border edge is a thin filled box. */
function background(element: HTMLElement, at: Offset): Item[] {
  const style = getComputedStyle(element);
  const box = rectOf(element, at);
  if (box.width <= 0 || box.height <= 0) return [];
  const items: Item[] = [];

  const fill = colourOf(style.backgroundColor);
  if (fill) items.push({ kind: 'fill', ...box, colour: fill, ...marks(element) });

  const edges: [string, string, string, { x: number; y: number; width: number; height: number }][] = [
    ['borderTopWidth', 'borderTopColor', 'borderTopStyle',
      { x: box.x, y: box.y, width: box.width, height: 0 }],
    ['borderBottomWidth', 'borderBottomColor', 'borderBottomStyle',
      { x: box.x, y: box.y + box.height, width: box.width, height: 0 }],
    ['borderLeftWidth', 'borderLeftColor', 'borderLeftStyle',
      { x: box.x, y: box.y, width: 0, height: box.height }],
    ['borderRightWidth', 'borderRightColor', 'borderRightStyle',
      { x: box.x + box.width, y: box.y, width: 0, height: box.height }],
  ];
  for (const [widthKey, colourKey, styleKey, edge] of edges) {
    const width = parseFloat(style[widthKey as 'borderTopWidth']);
    const colour = colourOf(style[colourKey as 'borderTopColor']);
    const kind = style[styleKey as 'borderTopStyle'];
    if (!(width > 0) || !colour || kind === 'none') continue;
    // A broken border is a line with gaps in it, not a thin box. Drawn as a box
    // it would print solid, and "pending" underlines and the leader of a table
    // of contents would both lose the only thing that distinguishes them.
    const dash = DASHES[kind]?.(width);
    if (dash) {
      const half = width / 2;
      items.push({
        kind: 'shape', closed: false, stroke: colour, lineWidth: width, dash,
        points: edge.height === 0
          ? [{ x: edge.x, y: edge.y - half }, { x: edge.x + edge.width, y: edge.y - half }]
          : [{ x: edge.x - half, y: edge.y }, { x: edge.x - half, y: edge.y + edge.height }],
      });
      continue;
    }
    items.push({
      kind: 'fill', colour,
      x: edge.width === 0 ? edge.x - width / 2 : edge.x,
      y: edge.height === 0 ? edge.y - width / 2 : edge.y,
      width: edge.width === 0 ? width : edge.width,
      height: edge.height === 0 ? width : edge.height,
    });
  }
  return items;
}

/**
 * The runs of one text node. A run is a stretch on one line: the browser has
 * already decided where the line broke, and each run is placed where it put
 * it, so the PDF wraps exactly as the HTML does.
 */
function textRuns(node: Text, parent: HTMLElement, at: Offset): TextItem[] {
  if (node.data.trim() === '') return [];
  const style = getComputedStyle(parent);
  if (style.visibility === 'hidden' || style.display === 'none') return [];
  const size = parseFloat(style.fontSize);
  const colour = colourOf(style.color) ?? '#000000';
  const bold = Number(style.fontWeight) >= 600 || style.fontWeight === 'bold';
  const italic = style.fontStyle === 'italic';
  const family = familyOf(style);
  const ascent = ascentOf(style);
  const mark = marks(parent);

  const runs: TextItem[] = [];
  const range = document.createRange();
  let start = -1;
  let lineTop = 0;
  let x = 0;
  let right = 0;

  const flush = (end: number): void => {
    if (start < 0) return;
    const text = node.data.slice(start, end);
    if (text.trim() !== '') {
      runs.push({
        kind: 'text', text, x, y: lineTop + ascent, size, bold, italic, family, colour,
        width: right - x, ...mark,
      });
    }
    start = -1;
  };

  for (let i = 0; i < node.data.length; i++) {
    // A newline inside a `<pre>` is a character with a position and no glyph.
    // Left in a run it reaches the font as a code point nothing can draw, and
    // is then reported as a missing glyph — which is true and useless.
    if (/[\n\r\t]/.test(node.data[i]!)) { flush(i); continue; }
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const rect = range.getBoundingClientRect();
    // A character with no box of its own is the second half of a ligature: the
    // browser reports the whole ligature on the first character and nothing on
    // the rest. It belongs to the run that is open, and breaking the run there
    // would put a gap in the middle of a word.
    if (rect.width === 0 && rect.height === 0) continue;
    const y = rect.top + window.scrollY - at.top;
    if (start < 0 || Math.abs(y - lineTop) > 1) {
      flush(i);
      start = i;
      lineTop = y;
      x = rect.left + window.scrollX - at.left;
    }
    right = rect.right + window.scrollX - at.left;
  }
  flush(node.data.length);
  return runs;
}

/**
 * Which of the theme's faces this text is set in.
 *
 * The theme names three — body, heading, monospace — and the browser has
 * already resolved which one applies, so the answer is read back rather than
 * guessed from what kind of element it is. A caption set in the heading face
 * is then set in the heading face in the PDF too.
 */
const FAMILIES = new Map<string, FontFamily>();
function familyOf(style: CSSStyleDeclaration): FontFamily {
  const declared = style.fontFamily;
  const known = FAMILIES.get(declared);
  if (known !== undefined) return known;
  const root = getComputedStyle(document.documentElement);
  const mine = firstFamily(declared);
  const family: FontFamily = mine === firstFamily(root.getPropertyValue('--font-mono')) || /mono/.test(mine)
    ? 'mono'
    : mine === firstFamily(root.getPropertyValue('--font-heading')) ? headingFamily() : 'body';
  FAMILIES.set(declared, family);
  return family;
}

/** The first family a CSS font stack names, unquoted and folded. */
function firstFamily(value: string): string {
  return (value.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '').toLowerCase();
}

/**
 * Which face the theme's headings are, as a face to embed.
 *
 * A theme may set the body and the headings in one family — the default one
 * does. Then the two tokens say nothing apart, and the text belongs to the body
 * face: it is the one every other face falls back to, and it is what most of
 * the document is. Without this the prose would be embedded as the heading
 * face, the body face would never be asked for, and the same file would go into
 * the PDF twice.
 */
export function headingFamily(): FontFamily {
  const root = getComputedStyle(document.documentElement);
  return firstFamily(root.getPropertyValue('--font-heading'))
    === firstFamily(root.getPropertyValue('--font-body')) ? 'body' : 'heading';
}

/**
 * How far below the top of a line box its baseline sits. Measured from the
 * font itself rather than guessed from the line height, because the two differ
 * for every face and the text would sit visibly wrong.
 */
const ASCENTS = new Map<string, number>();
function ascentOf(style: CSSStyleDeclaration): number {
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const known = ASCENTS.get(font);
  if (known !== undefined) return known;
  const context = document.createElement('canvas').getContext('2d');
  let ascent = parseFloat(style.fontSize) * 0.88;
  if (context) {
    context.font = font;
    const metrics = context.measureText('あA');
    if (metrics.fontBoundingBoxAscent) ascent = metrics.fontBoundingBoxAscent;
  }
  ASCENTS.set(font, ascent);
  return ascent;
}

/** The box of the merged cell this text is in, if it is in one. */
function mergedCell(
  element: HTMLElement, at: Offset,
): { top: number; bottom: number; room: number } | undefined {
  const cell = element.closest('td, th');
  if (!(cell instanceof HTMLTableCellElement) || cell.rowSpan <= 1) return undefined;
  const box = rectOf(cell, at);
  const style = getComputedStyle(cell);
  const room = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return { top: box.y, bottom: box.y + box.height, room };
}

/** The source range an element carries, so the plan can point back at the file. */
function marks(element: Element): { span?: { start: number; end: number }; doc?: string } {
  const owner = element.closest('[data-span]');
  if (!owner) return {};
  const [start, end] = (owner.getAttribute('data-span') ?? '').split(',').map(Number);
  if (start === undefined || end === undefined || Number.isNaN(start)) return {};
  const doc = owner.getAttribute('data-doc');
  return { span: { start, end }, ...(doc ? { doc } : {}) };
}

function rectOf(element: Element, at: Offset): { x: number; y: number; width: number; height: number } {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left + window.scrollX - at.left,
    y: rect.top + window.scrollY - at.top,
    width: rect.width, height: rect.height,
  };
}

// --- drawings -------------------------------------------------------------

/**
 * A drawing, read out of the SVG the browser has already laid out and styled.
 *
 * The drawing model could be asked for these shapes directly, but the theme
 * decides their colours in CSS — `.dp-class-pending`, `--dp-fill`, the dashed
 * line of a group — and resolving that a second time here would be a second
 * implementation of the theme. Reading the laid-out picture keeps one.
 */
function svgItems(svg: SVGSVGElement, at: Offset, diagnostics: Phrase[]): Item[] {
  const items: Item[] = [];
  const mark = marks(svg);
  for (const element of svg.querySelectorAll('*')) {
    if (!(element instanceof SVGGraphicsElement)) continue;
    const matrix = element.getScreenCTM();
    if (!matrix) continue;
    const to = (x: number, y: number): { x: number; y: number } => ({
      x: matrix.a * x + matrix.c * y + matrix.e + window.scrollX - at.left,
      y: matrix.b * x + matrix.d * y + matrix.f + window.scrollY - at.top,
    });
    const scale = Math.abs(matrix.a);
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const fill = colourOf(style.fill);
    const stroke = colourOf(style.stroke);
    const lineWidth = parseFloat(style.strokeWidth || '1') * scale;
    const dash = style.strokeDasharray && style.strokeDasharray !== 'none'
      ? style.strokeDasharray.split(/[\s,]+/).map(v => parseFloat(v) * scale).filter(v => v > 0)
      : undefined;
    const paint = {
      ...(fill ? { fill } : {}), ...(stroke ? { stroke, lineWidth } : {}),
      ...(dash && dash.length ? { dash } : {}), ...mark,
    };

    if (element instanceof SVGTextContentElement && element.textContent) {
      const lines = decorationOf(element);
      for (const run of svgText(element, to, scale, style, mark)) items.push(run, ...decorationLines(run, lines));
      continue;
    }
    if (element instanceof SVGRectElement) {
      const x = element.x.baseVal.value;
      const y = element.y.baseVal.value;
      const w = element.width.baseVal.value;
      const h = element.height.baseVal.value;
      const r = element.rx.baseVal.value * scale;
      const a = to(x, y);
      const b = to(x + w, y + h);
      if (r > 0) {
        items.push({ kind: 'path', d: roundedRect(a.x, a.y, b.x - a.x, b.y - a.y, r), ...paint });
      } else {
        items.push({
          kind: 'shape', closed: true,
          points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], ...paint,
        });
      }
      continue;
    }
    if (element instanceof SVGEllipseElement || element instanceof SVGCircleElement) {
      const cx = 'cx' in element ? element.cx.baseVal.value : 0;
      const cy = 'cy' in element ? element.cy.baseVal.value : 0;
      const rx = element instanceof SVGEllipseElement
        ? element.rx.baseVal.value : element.r.baseVal.value;
      const ry = element instanceof SVGEllipseElement
        ? element.ry.baseVal.value : element.r.baseVal.value;
      const c = to(cx, cy);
      items.push({ kind: 'ellipse', cx: c.x, cy: c.y, rx: rx * scale, ry: ry * scale, ...paint });
      continue;
    }
    if (element instanceof SVGPolygonElement || element instanceof SVGPolylineElement) {
      const points = [...element.points].map(p => to(p.x, p.y));
      items.push({ kind: 'shape', points, closed: element instanceof SVGPolygonElement, ...paint });
      continue;
    }
    if (element instanceof SVGLineElement) {
      items.push({
        kind: 'shape', closed: false,
        points: [
          to(element.x1.baseVal.value, element.y1.baseVal.value),
          to(element.x2.baseVal.value, element.y2.baseVal.value),
        ], ...paint,
      });
      continue;
    }
    if (element instanceof SVGImageElement) {
      // A picture on the drawing: a screenshot, or a file used as an icon.
      const data = element.href.baseVal;
      if (!isPdfPicture(data)) {
        diagnostics.push(pdf('pdf.image', { src: data.slice(0, 60) }));
        continue;
      }
      const a = to(element.x.baseVal.value, element.y.baseVal.value);
      items.push({
        kind: 'picture', x: a.x, y: a.y,
        width: element.width.baseVal.value * scale, height: element.height.baseVal.value * scale,
        data, contain: element.getAttribute('preserveAspectRatio') !== 'none', ...mark,
      });
      continue;
    }
    if (element instanceof SVGPathElement) {
      const d = element.getAttribute('d');
      if (d) items.push({ kind: 'path', d: mapPathData(d, to, scale), ...paint });
    }
  }
  return items;
}

/**
 * The lines drawn through or under a piece of text: an underline or a
 * strikethrough set on it or on the inline elements around it. CSS does not
 * inherit `text-decoration`, it draws it across the descendants, so it is
 * looked for up to the block (or the `<text>` of a drawing).
 */
function decorationOf(element: Element): { underline: boolean; strike: boolean } {
  const found = { underline: false, strike: false };
  for (let at: Element | null = element; at; at = at.parentElement) {
    const style = getComputedStyle(at);
    const line = style.textDecorationLine;
    if (line.includes('underline')) found.underline = true;
    if (line.includes('line-through')) found.strike = true;
    const svg = at instanceof SVGElement;
    if (svg ? at.tagName.toLowerCase() === 'text' : !style.display.startsWith('inline')) break;
  }
  return found;
}

/** The underline and the strikethrough of one run, as thin filled boxes in its colour. */
function decorationLines(run: TextItem, lines: { underline: boolean; strike: boolean }): FillItem[] {
  const width = run.width ?? 0;
  if (width <= 0) return [];
  const thick = Math.max(0.5, run.size * 0.06);
  const line = (y: number): FillItem => ({
    kind: 'fill', x: run.x, y, width, height: thick, colour: run.colour,
    ...(run.span ? { span: run.span } : {}), ...(run.doc ? { doc: run.doc } : {}),
  });
  return [
    ...(lines.underline ? [line(run.y + run.size * 0.1)] : []),
    ...(lines.strike ? [line(run.y - run.size * 0.3 - thick / 2)] : []),
  ];
}

/** A label inside a drawing. `text-anchor` is already in the reported position. */
function svgText(
  element: SVGTextContentElement,
  to: (x: number, y: number) => { x: number; y: number },
  scale: number, style: CSSStyleDeclaration,
  mark: ReturnType<typeof marks>,
): TextItem[] {
  // A `<text>` holding `<tspan>`s is drawn by the spans; drawing both doubles it.
  if (element.querySelector('tspan')) return [];
  const text = element.textContent ?? '';
  if (text.trim() === '') return [];
  let start: { x: number; y: number };
  try {
    const point = element.getStartPositionOfChar(0);
    start = to(point.x, point.y);
  } catch {
    const rect = element.getBoundingClientRect();
    start = { x: rect.left + window.scrollX, y: rect.bottom + window.scrollY };
  }
  const size = parseFloat(style.fontSize) * scale;
  return [{
    kind: 'text', text, x: start.x, y: start.y, size,
    bold: Number(style.fontWeight) >= 600, italic: style.fontStyle === 'italic',
    family: familyOf(style),
    colour: colourOf(style.fill) ?? '#000000',
    width: element.getComputedTextLength() * scale,
    ...mark,
  }];
}

function roundedRect(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.min(r, w / 2, h / 2);
  return `M ${x + radius} ${y} L ${x + w - radius} ${y}`
    + ` A ${radius} ${radius} 0 0 1 ${x + w} ${y + radius}`
    + ` L ${x + w} ${y + h - radius}`
    + ` A ${radius} ${radius} 0 0 1 ${x + w - radius} ${y + h}`
    + ` L ${x + radius} ${y + h}`
    + ` A ${radius} ${radius} 0 0 1 ${x} ${y + h - radius}`
    + ` L ${x} ${y + radius}`
    + ` A ${radius} ${radius} 0 0 1 ${x + radius} ${y} Z`;
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** `rgb(…)` as the browser reports it, or nothing when it paints nothing. */
export function colourOf(value: string): string | undefined {
  const text = value.trim();
  if (text === '' || text === 'none' || text === 'transparent') return undefined;
  const found = /^rgba?\(([^)]+)\)$/.exec(text);
  if (!found) return text.startsWith('#') ? text : undefined;
  const parts = found[1]!.split(/[\s,/]+/).filter(p => p !== '').map(Number);
  if (parts.length >= 4 && parts[3] === 0) return undefined;       // fully transparent
  const hex = parts.slice(0, 3)
    .map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  return `#${hex}`;
}

/** A fragment as written in an `href`, its escapes undone; as it is, when they are not escapes. */
function unescaped(fragment: string): string {
  try { return decodeURIComponent(fragment); } catch { return fragment; }
}
