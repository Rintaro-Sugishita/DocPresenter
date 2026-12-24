// Draws a diagram as SVG. Geometry comes from the layout pass, so this file
// only turns boxes into shapes; it emits class names rather than colours, the
// same way the table renderer does, so one theme styles both. Arrowheads are
// drawn as plain polygons rather than markers: a marker needs an id, and an id
// cannot be repeated across the many diagrams of one page.

import { noteOf } from '../note.js';
import { levelBox, levelFillOf, levelOf, levelSideOf } from '../gauge.js';
import {
  EDGE_LABEL, edgeLabelBox, layOutDiagram, type Box, type EdgeRoute, type ItemMark, type LaidOutDiagram,
} from '../layout.js';
import { fontOf, isDisabled, isHidden } from '../states.js';
import { ANNOTATION, lineHeightFor, type Annotation } from '../layout.js';
import { lineText, type TextLine } from '../inline.js';
import { textWidth } from '../text.js';
import { isFramelessGroup, type DiagramFile, type Item, type Node, type Point, type ShapeKind } from '../model.js';
import { DEFAULT_LOCALE, darkValue, escapeAttr, escapeHtml, type Locale } from '@docpresenter/base';
import { isIconPath, stencilArt, textPlace } from './stencil.js';
import { darkIconPicture, iconPicture } from '../icon-set.js';
import { isAcross, isListing, listingArt } from './listing.js';
import { TABLE_PICTURE, type TableRules } from '../arrange.js';
import { members, scrollsAcross, scrollsDown, shownPage, tabPages, SCROLL_BAR, TAB_STRIP } from '../arrange.js';
import {
  arrowHead as arrowCorners, balloonPath, border, cylinderRadius, labelLayout, n, roundedPath, shapeOutlines,
  LINE_HEIGHT, PLAIN_LINE, type LineLook, type Outline, type ShapePart,
} from './geometry.js';

/** What a build found changed since another version, for the drawing's parts. */
export interface DiagramMarks {
  readonly nodes: ReadonlyMap<string, string>;
  /** Keyed `from->to`. */
  readonly edges: ReadonlyMap<string, string>;
}

/**
 * Draws a diagram. `url` resolves a picture a part points at by path; without
 * it such a part is drawn as its name, which is at least visible.
 *
 * `marks` says which shapes and connections a build found changed. They are
 * class names, like everything else here: the theme decides what "added" looks
 * like, and a diagram with no marks is byte for byte what it always was.
 */
export function renderDiagram(
  diagram: DiagramFile, url?: (path: string) => string, marks?: DiagramMarks,
  locale: Locale = DEFAULT_LOCALE,
  /**
   * Draws the links that are not drawn (`~~~`), for an editor: they have to
   * be seen to be picked. A document leaves them out.
   */
  hidden = false,
  /** The drawing laid out already, by a caller that laid it out its own way (an editor's room on the left). */
  laidOut?: LaidOutDiagram,
): string {
  const laid = laidOut ?? layOutDiagram(diagram, locale);
  const byId = new Map(diagram.nodes.map(n => [n.id, n]));
  const tables = new Map(laid.tables.map(table => [table.container, table]));

  // A shape written `visible: false` keeps its room and is not drawn, nor is
  // what it holds, nor a connection to it. An editor keeps it in the picture,
  // marked, so its outline can be shown when it is picked; it draws nothing.
  const unseen = new Set<string>();
  const hide = (id: string, depth = 0): void => {
    if (unseen.has(id) || depth > 64) return;
    unseen.add(id);
    const container = diagram.containers.get(id);
    for (const one of container ? container.cells.flat() : byId.get(id)?.children ?? []) hide(one, depth + 1);
  };
  for (const node of diagram.nodes) if (isHidden(diagram.style.get(node.id))) hide(node.id);

  const behind: string[] = [];
  const front: string[] = [];
  for (const id of laid.order) {
    const node = byId.get(id);
    const box = laid.boxes.get(id);
    if (!node || !box) continue;
    if (unseen.has(id) && !hidden) continue;
    const drawn = renderNode(node, box, diagram, url, marks, tables.get(id));
    (box.z < 0 ? behind : front).push(unseen.has(id) ? drawn.replace('class="dp-node', 'class="dp-unseen dp-node') : drawn);
  }

  // Connections are drawn in two passes: every line and plate first, then every
  // label, so one connection's plate can never blank out another's label.
  const rounded = diagram.mode === 'flow';
  // A picture with its name under it is met at the picture: a line that
  // stopped at the box round both would end well short of the icon, out in
  // the words below it. Only where lines run straight between shapes — a
  // flow's square corners are worked out on the whole box.
  const ends = new Map<string, Box>();
  if (diagram.mode !== 'flow') {
    for (const node of diagram.nodes) {
      const box = laid.boxes.get(node.id);
      const art = box ? artBox(diagram, node, box) : undefined;
      if (art) ends.set(node.id, art);
    }
  }
  const drawn = laid.routes
    .filter(route => !unseen.has(route.edge.from) && !unseen.has(route.edge.to))
    .filter(route => hidden || route.edge.line !== 'invisible')
    .map(route => renderEdge(route, byId, laid.boxes, rounded, marks, ends));
  const edges = [
    ...drawn.map(e => e.geometry),
    ...drawn.map(e => e.label),
  ].filter(svg => svg !== '');

  const warnings = laid.diagnostics.map(
    text => `<!-- ${escapeHtml(text).replace(/-->/g, '')} -->`,
  );

  // A swim's rows, lightly ruled across its lanes: a step is read along its
  // row. A step is there to arrange by, not a thing of the drawing as a lane
  // is, so its rule is the lanes' colour, faint and finely dotted.
  const ruled = laid.cells
    ? laid.cells.rows.slice(1).map(row => {
      const left = laid.cells!.columns[0]?.start ?? 0;
      const right = laid.cells!.columns[laid.cells!.columns.length - 1]?.end ?? left;
      return `<line class="dp-swim-row" x1="${n(left)}" y1="${n(row.start)}" x2="${n(right)}" y2="${n(row.start)}"`
        + ` style="stroke: var(--dp-row-line, #b6bcc5); stroke-opacity: 0.35; stroke-dasharray: 2 4; stroke-width: 1"/>`;
    })
    : [];
  return [
    `<svg class="dp-diagram" data-mode="${diagram.mode}"`
      + ` viewBox="0 0 ${laid.width} ${laid.height}" width="${laid.width}" height="${laid.height}"`
      + ` xmlns="http://www.w3.org/2000/svg" role="img">`,
    ...warnings,
    ...behind,
    ...ruled,
    ...edges,
    ...front,
    ...laid.marks.map(renderMark),
    // The notes go over everything, as a sticky note on a printout would.
    ...laid.annotations
      .filter(one => !unseen.has(one.id))
      .map(one => renderAnnotation(one, laid.boxes.get(one.id))),
    '</svg>',
  ].join('\n');
}

/**
 * A shape's note in its balloon, the tail reaching the shape. Coloured here
 * rather than by the theme, as the item marks are: a workspace's own copy of
 * the theme was made before notes existed. Named by the shape it is about, so
 * a page can show or hide every note at once (`.dp-annotations-off`).
 */
function renderAnnotation(note: Annotation, target: Box | undefined): string {
  const { box } = note;
  const { lineHeight, padding, fontSize } = ANNOTATION;
  const outline = target
    ? `<path d="${balloonPath(box, target)}"`
    : `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.width)}" height="${n(box.height)}" rx="6"`;
  const spans = box.lines.map((line, i) =>
    `<tspan x="${n(box.x + padding)}" y="${n(box.y + padding + lineHeight / 2 + i * lineHeight - 1)}">${runs(line)}</tspan>`).join('');
  return `<g class="dp-annotation" data-annotation="${escapeAttr(note.id)}">`
    // Through variables, so a dark screen can quieten them (base/view/dark.ts);
    // anything else — a page, a PDF, an SVG file — gets the light ones.
    + `${outline} style="fill: var(--dp-note-fill, #fff8d6); stroke: var(--dp-note-line, #c9a227); stroke-width: 1"/>`
    + `<text class="dp-annotation-text" dominant-baseline="central"`
    + ` style="font-size: ${fontSize}px; fill: var(--dp-note-ink, #4a3b00)">${spans}</text></g>`;
}

/**
 * A number or a "required" from the screen's item table. Drawn last, over
 * everything, and named by the item it belongs to rather than as a shape: it
 * is not in the file, so there is nothing to pick.
 */
function renderMark(mark: ItemMark): string {
  // Coloured here rather than by the theme: a workspace keeps its own copy of
  // the theme, made before these marks existed, and a mark it does not know
  // would be drawn as a black disc. The colours are the overlay callout's.
  const item = ` data-item="${escapeAttr(mark.id)}"`;
  const cx = mark.x + mark.width / 2;
  const cy = mark.y + mark.height / 2;
  const words = (fill: string, size: number, weight = ''): string =>
    `<text x="${n(cx)}" y="${n(cy)}" text-anchor="middle" dominant-baseline="central"`
    + ` fill="${escapeAttr(fill)}" font-size="${size}"${weight}>${escapeHtml(mark.text)}</text>`;
  if (mark.kind === 'number') {
    return `<g class="dp-item-number"${item}>`
      + (mark.width > mark.height
        ? `<rect x="${n(mark.x)}" y="${n(mark.y)}" width="${n(mark.width)}" height="${n(mark.height)}"`
          + ` rx="${n(mark.height / 2)}" fill="#ffffff" stroke="#b3261e" stroke-width="1.5"/>`
        : `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(mark.width / 2)}" fill="#ffffff" stroke="#b3261e" stroke-width="1.5"/>`)
      + `${words('#b3261e', 11)}</g>`;
  }
  // "Required" looks the way the library's `required` part says.
  const colour = (property: string): string | undefined => {
    const value = mark.style.get(property);
    return value !== undefined && COLOUR.test(value) ? value : undefined;
  };
  const fill = colour('fill');
  const line = colour('line');
  const plate = fill !== undefined || line !== undefined
    ? `<rect x="${n(mark.x)}" y="${n(mark.y)}" width="${n(mark.width)}" height="${n(mark.height)}" rx="2"`
      + ` fill="${fill ?? 'none'}" stroke="${line ?? 'none'}"/>` : '';
  return `<g class="dp-item-required"${item}>${plate}${words(colour('color') ?? '#b3261e', 14, ' font-weight="600"')}</g>`;
}

/** The diagnostics the layout pass produced, for callers that surface them. */
export function diagramDiagnostics(diagram: DiagramFile, locale: Locale = DEFAULT_LOCALE): readonly string[] {
  return layOutDiagram(diagram, locale).diagnostics;
}

function renderNode(
  node: Node, box: Box, diagram: DiagramFile, url?: (path: string) => string,
  marks?: DiagramMarks, table?: TableRules,
): string {
  const icon = diagram.style.get(node.id)?.get('icon');
  const classes = [
    'dp-node',
    `dp-shape-${node.shape}`,
    ...(icon ? ['dp-part'] : []),
    ...(node.className ? [`dp-class-${node.className}`] : []),
    ...styleClasses(diagram, node.id),
    ...(isDisabled(diagram.style.get(node.id)) ? ['dp-disabled'] : []),
    ...(marks?.nodes.get(node.id) ? [`dp-diff-${marks.nodes.get(node.id)!}`] : []),
  ];
  // A part is a picture, so no outline is drawn around it. Where its words go
  // is the picture's own business: under it for a thing with a name, inside it
  // for a control that holds a value, nowhere for a scrollbar.
  // A group an editor made to put shapes side by side at a step has no
  // label and draws no frame: only an unseen plate, for it to be pressed.
  const frameless = isFramelessGroup(node);
  if (frameless) classes.push('dp-group-bare');
  const shape = frameless
    ? `<rect class="dp-hit" x="${n(box.x)}" y="${n(box.y)}" width="${n(box.width)}" height="${n(box.height)}"`
      + ` style="fill: none; stroke: none" pointer-events="all"/>`
    : icon
    ? (table && icon === TABLE_PICTURE ? tableArt(box, table)
      : picture(iconPicture(diagram, icon) ?? icon, box, pictureFrame(diagram, node, box), url, node.items, darkIconPicture(diagram, icon), node.text,
        isAcross(diagram.style.get(node.id))))
    : shapeElement(node.shape, box, lineLook(diagram.style.get(node.id)));
  const place = textPlace(icon);
  const text = node.shape === 'group'
    ? (frameless ? '' : groupLabel(box))
    : place === 'none' || node.shape === 'line' || tabPages(diagram).has(node.id)
      ? ''
      : label(withoutButton(box, icon), diagram.style.get(node.id)?.get('align'), node.shape,
        place === 'under' ? pictureFrame(diagram, node, box).height : 0, fontOf(diagram.style.get(node.id)));
  const colours = styleColours(diagram, node.id);
  const style = colours === '' ? '' : ` style="${escapeAttr(colours)}"`;
  // Words with no frame and no words — a table cell not written in yet — are
  // nothing at all, so nothing could be pressed. An unseen plate covers the
  // box. Words that are there are pressed on their letters, as before: a plate
  // under them would catch presses meant for a line drawn across their box.
  // A container's frame is the other kind of empty words; it stays see-through,
  // since what it holds and anything drawn across it are what is pressed.
  const plate = node.shape === 'text' && !icon && node.text.trim() === '' && !diagram.containers.has(node.id)
    ? `<rect class="dp-hit" x="${n(box.x)}" y="${n(box.y)}" width="${n(box.width)}" height="${n(box.height)}"`
      // Said in style, not attributes: a theme's rule for a shape's outline
      // would otherwise draw it.
      + ` style="fill: none; stroke: none" pointer-events="all"/>`
    : '';
  // The note is said on the shape as well, so a pointer resting on it reads
  // the note while the balloons are hidden.
  const note = noteOf(diagram.style.get(node.id));
  const tip = note === undefined ? '' : `<title>${escapeHtml(note.replace(/\\n/g, '\n'))}</title>`;
  return `<g class="${escapeAttr(classes.join(' '))}" data-node="${escapeAttr(node.id)}"${style}>`
    + `${tip}${plate}${shape}${icon ? '' : gaugeLevel(node, box, diagram)}${furniture(node, box, diagram, table)}${text}</g>`;
}

/**
 * How full a gauge is: its filled part, over the shape's ground and under its
 * words, kept just inside the outline so the outline is still drawn whole.
 * Coloured here, as a note is: a workspace's copy of the theme does not know
 * the shape. Through a variable, so a dark screen can quieten it.
 */
function gaugeLevel(node: Node, box: Box, diagram: DiagramFile): string {
  if (node.shape !== 'gauge') return '';
  const style = diagram.style.get(node.id);
  const level = levelOf(style);
  if (level === undefined || level <= 0) return '';
  const inset = 1;
  const inner = { x: box.x + inset, y: box.y + inset, width: Math.max(0, box.width - inset * 2), height: Math.max(0, box.height - inset * 2) };
  const part = levelBox(inner, level, levelSideOf(style));
  return `<rect class="dp-gauge-level" x="${n(part.x)}" y="${n(part.y)}" width="${n(part.width)}" height="${n(part.height)}"`
    + ` style="fill: ${escapeAttr(levelFillOf(style))}; stroke: none" pointer-events="none"/>`;
}

/**
 * What a container draws of itself: the headings of a tab control, the bar
 * down the edge of an area that is cut off.
 *
 * Neither is a shape anyone wrote, and neither is decoration: the headings are
 * the pages this screen has, and the bar is how a reader knows the list goes
 * on. They sit in a group of their own so the theme can style them apart from
 * the outline they are drawn on.
 */
function furniture(node: Node, box: Box, diagram: DiagramFile, table?: TableRules): string {
  const container = diagram.containers.get(node.id);
  if (!container) return '';
  const byId = new Map(diagram.nodes.map(one => [one.id, one]));
  const marks: string[] = [];

  if (container.kind === 'tabs') {
    const shown = shownPage(container);
    let x = box.x + container.pad;
    for (const page of members(container)) {
      const label = byId.get(page)?.text ?? page;
      const width = textWidth(label, TAB_FONT) + TAB_PAD * 2;
      marks.push(`<rect class="dp-page-tab${page === shown ? ' dp-page-tab-on' : ''}"`
        + ` x="${n(x)}" y="${n(box.y + container.pad)}"`
        + ` width="${n(width)}" height="${TAB_STRIP}" rx="3"/>`
        + `<text class="dp-page-tab-label" x="${n(x + width / 2)}"`
        + ` y="${n(box.y + container.pad + TAB_STRIP / 2)}"`
        + ` text-anchor="middle" dominant-baseline="central">${escapeHtml(label)}</text>`);
      x += width + 2;
    }
    return `<g class="dp-page-tabs">${marks.join('')}</g>`;
  }

  if (container.scroll === 'none') return '';
  // The thumb says "there is more", not how much: the drawing knows what is
  // cut off, and a bar drawn to scale would be a measurement nobody wrote.
  // A table's headings stay where they are while its rows scroll, so the bar
  // down the side starts under them; a footer stays under the rows, so the
  // bar ends over it.
  const down = scrollsDown(container);
  const across = scrollsAcross(container);
  const headings = table !== undefined && table.head > 0 ? table.rows[table.head - 1] : undefined;
  const footer = table !== undefined && table.foot > 0 ? table.rows[table.rows.length - table.foot] : undefined;
  const topOf = headings ?? box.y;
  const bottomOf = footer ?? box.y + box.height - (across ? SCROLL_BAR : 0);
  const bars: string[] = [];
  if (down) {
    const track = {
      x: box.x + box.width - SCROLL_BAR, y: topOf,
      width: SCROLL_BAR, height: Math.max(0, bottomOf - topOf),
    };
    const thumb = { x: track.x + 2.5, y: track.y + 3, width: SCROLL_BAR - 5, height: track.height * 0.5 };
    bars.push(scrollBar(track, thumb));
  }
  if (across) {
    const track = {
      x: box.x, y: box.y + box.height - SCROLL_BAR,
      width: box.width - (down ? SCROLL_BAR : 0), height: SCROLL_BAR,
    };
    const thumb = { x: track.x + 3, y: track.y + 2.5, width: track.width * 0.5, height: SCROLL_BAR - 5 };
    bars.push(scrollBar(track, thumb));
  }
  return `<g class="dp-scroll">${bars.join('')}</g>`;
}

/** One bar: its track and the thumb on it. */
function scrollBar(
  track: { x: number; y: number; width: number; height: number },
  thumb: { x: number; y: number; width: number; height: number },
): string {
  return `<rect class="dp-scroll-track" x="${n(track.x)}" y="${n(track.y)}"`
    + ` width="${n(track.width)}" height="${n(track.height)}"/>`
    + `<rect class="dp-scroll-thumb" x="${n(thumb.x)}" y="${n(thumb.y)}"`
    + ` width="${n(thumb.width)}" height="${n(thumb.height)}" rx="${(SCROLL_BAR - 5) / 2}"/>`;
}

/** The headings of a tab control are set smaller than a label, like a tab. */
const TAB_FONT = 12;
const TAB_PAD = 14;

/** `#abc` or `#aabbcc`. Anything else is not a colour and is not emitted. */
const COLOUR = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;

/** A thickness in drawing units: `2`, `1.4`. Anything else is not one. */
const WEIGHT = /^\d+(\.\d+)?$/;

/**
 * Declarations this file reads itself rather than handing to the theme as a
 * class: `icon` and `align` decide what is drawn and where the words go, and
 * the three below are the geometry of a line and its thickness.
 */
const READ_HERE = ['align', 'icon', 'arrow', 'slope', 'weight'];

/** `dmz { line: dashed }` becomes `dp-line-dashed`; the theme decides the rest. */
function styleClasses(diagram: DiagramFile, id: string): string[] {
  const rule = diagram.style.get(id);
  if (!rule) return [];
  return [...rule]
    .filter(([property, value]) => !COLOUR.test(value) && !READ_HERE.includes(property)
      && !((property === 'fill' || property === 'line') && value === 'none'))
    .map(([property, value]) => `dp-${property}-${value}`);
}

/** How a line leans and where it points, as the style layer wrote it. */
function lineLook(rule: ReadonlyMap<string, string> | undefined): LineLook {
  const arrow = rule?.get('arrow');
  return {
    arrow: arrow === 'start' || arrow === 'end' || arrow === 'both' ? arrow : PLAIN_LINE.arrow,
    slope: rule?.get('slope') === 'up' ? 'up' : PLAIN_LINE.slope,
  };
}

/**
 * A table that holds its cells: its frame, the heading rows shaded, and the
 * rules between the rows and columns where the cells say they are. The rule
 * under the headings and the one over a footer are drawn darker, and a footer
 * is shaded lightly, so a total reads as apart from the rows it sums. The
 * cells themselves are shapes, drawn on it like anything else in a container.
 */
function tableArt(box: Box, table: TableRules): string {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const headEnd = table.head > 0 ? table.rows[table.head - 1] : undefined;
  const footStart = table.foot > 0 ? table.rows[table.rows.length - table.foot] : undefined;
  const shade = headEnd === undefined ? ''
    : `<rect class="dp-table-head" x="${n(box.x)}" y="${n(box.y)}" width="${n(box.width)}"`
      + ` height="${n(headEnd - box.y)}" fill="#eef0f3" stroke="none"/>`;
  const footShade = footStart === undefined ? ''
    : `<rect class="dp-table-foot" x="${n(box.x)}" y="${n(footStart)}" width="${n(box.width)}"`
      + ` height="${n(bottom - footStart)}" fill="#f6f7f9" stroke="none"/>`;
  const rows = table.rows.map((y, i) => {
    const strong = i === table.head - 1 || i === table.rows.length - table.foot;
    return `<path d="M${n(box.x)} ${n(y)} H${n(right)}"`
      + ` stroke="${strong ? '#aeb4bd' : '#d3d7dd'}" stroke-width="${strong ? 1.3 : 1}"/>`;
  }).join('');
  const columns = table.columns.map(x => `<path d="M${n(x)} ${n(box.y)} V${n(bottom)}"`
    + ` stroke="#d3d7dd" stroke-width="1"/>`).join('');
  return `<g class="dp-part-art dp-table-art">`
    + `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.width)}" height="${n(box.height)}"`
    + ` fill="#ffffff" stroke="none"/>${shade}${footShade}${rows}${columns}`
    + `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.width)}" height="${n(box.height)}"`
    + ` fill="none" stroke="#aeb4bd" stroke-width="1.3"/></g>`;
}

/** The room a part's picture takes at the top of its box. */
const ICON_ROOM = 44;

/**
 * How big a part's picture is drawn. The name is what a reader needs, so a
 * long name that has to wrap takes its room out of the picture rather than
 * running off the bottom of the box.
 */
/**
 * The square a part's picture is drawn in, when it is drawn as a picture over
 * its name. A control stretched over its whole box, a list drawn from its
 * rows and a shape with no picture are their whole box: undefined.
 */
function artBox(diagram: DiagramFile, node: Node, box: Box): Box | undefined {
  const own = diagram.style.get(node.id)?.get('icon');
  const icon = iconPicture(diagram, own) ?? own;
  if (icon === undefined || icon === TABLE_PICTURE) return undefined;
  if (isListing(icon) && node.items.length > 0) return undefined;
  if (!isIconPath(icon)) {
    const art = stencilArt(icon);
    if (!art || art.fit) return undefined;
  }
  // Only a picture with words under it is smaller than its box.
  if (wordless(box)) return undefined;
  return { ...box, ...pictureFrame(diagram, node, box) };
}

function wordless(box: Box): boolean {
  return box.lines.every(line => lineText(line) === '');
}

interface Frame { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/**
 * Where a shape's picture goes. An icon is a small square over its name. A
 * file with no words under it is a picture in its own right — a screenshot, a
 * photograph — and has the whole box, so making the box larger makes the
 * picture larger. With words under it, it has the box less the words once the
 * author has given the shape a size; until then it is an icon like any other.
 */
export function pictureFrame(diagram: DiagramFile, node: Node, box: Box): Frame {
  const own = diagram.style.get(node.id)?.get('icon');
  const file = iconPicture(diagram, own);
  if (file !== undefined) {
    if (wordless(box)) return { x: box.x, y: box.y, width: box.width, height: box.height };
    const sized = diagram.layout.get(node.id)?.width !== undefined || diagram.sizes?.has(node.id);
    // A name from the repository's icon set is an icon, whatever its box.
    if (sized && own !== undefined && isIconPath(own)) {
      const height = Math.max(16, box.height - LINE_HEIGHT * box.lines.length);
      return { x: box.x, y: box.y, width: box.width, height };
    }
  }
  const size = artSize(box);
  return {
    x: box.x + (box.width - size) / 2,
    y: box.y + Math.max(0, (box.height - LINE_HEIGHT * box.lines.length - size) / 2),
    width: size, height: size,
  };
}

function artSize(box: Box): number {
  const room = Math.min(ICON_ROOM, box.height - LINE_HEIGHT * box.lines.length);
  return Math.max(16, Math.min(room, box.width));
}

/**
 * A part's picture, drawn to fit the box above its label. A name that ends in
 * a file extension is a file the author pointed at; anything else is one of the
 * pictures shipped with the tool.
 */
function picture(
  icon: string, box: Box, frame: Frame, url?: (path: string) => string, items: readonly Item[] = [], dark?: string,
  caption = '', across = false,
): string {
  // Three pictures are drawn from what the shape holds rather than from fixed
  // artwork: a tree with twenty rows is not the same drawing as one with four.
  if (isListing(icon) && items.length > 0) {
    return `<g class="dp-part-art dp-listing">${listingArt(icon, box, items, caption, across)}</g>`;
  }
  // A control is as long as what it sits beside — a scrollbar is the height of
  // its list — so these are drawn onto the whole box rather than square in the
  // middle of it.
  const stretched = stencilArt(icon);
  if (stretched?.fit) {
    const sx = box.width / stretched.fit.width;
    const sy = box.height / stretched.fit.height;
    return `<g class="dp-part-art" transform="translate(${n(box.x)}, ${n(box.y)})`
      + ` scale(${n(sx)}, ${n(sy)})">${stretched.body}</g>`;
  }

  if (isIconPath(icon)) {
    const image = (path: string, classes: string, more = ''): string =>
      `<image class="${classes}" href="${escapeAttr(url ? url(path) : path)}" x="${n(frame.x)}" y="${n(frame.y)}"`
      + ` width="${n(frame.width)}" height="${n(frame.height)}" preserveAspectRatio="xMidYMid meet"${more}/>`;
    if (dark === undefined) return image(icon, 'dp-part-image');
    // Both go in; the dark one is shown only on a dark screen (base/view/dark.ts).
    // Hidden in its own attribute, so a page or a file that knows nothing of
    // the dark screen shows the light one alone.
    return image(icon, 'dp-part-image dp-part-image-light')
      + image(dark, 'dp-part-image dp-part-image-dark', ' style="display: none"');
  }
  const { x, y, width: size } = frame;
  const part = stencilArt(icon);
  if (!part) {
    // P6: an unknown part is said out loud rather than drawn as nothing.
    return `<text class="dp-missing-part" x="${n(box.x + box.width / 2)}" y="${n(y + size / 2)}"`
      + ` text-anchor="middle" dominant-baseline="central">?</text>`;
  }
  const scale = size / 24;
  return `<g class="dp-part-art" transform="translate(${n(x)}, ${n(y)}) scale(${n(scale)})">`
    + `${part.body}</g>`;
}

/**
 * A colour the author picked, as CSS on the group. Drawn shapes inherit it, so
 * one declaration covers the outline, the fill and the label alike.
 */
function styleColours(diagram: DiagramFile, id: string): string {
  const rule = diagram.style.get(id);
  if (!rule) return '';
  const parts: string[] = [];
  for (const [property, value] of rule) {
    // A thickness is a number, so it travels the way the colours do: a class
    // per value would mean the theme deciding in advance which numbers exist.
    if (property === 'weight' && WEIGHT.test(value)) {
      parts.push(`--dp-weight:${value}`);
      continue;
    }
    // How see-through a shape is: what a disabled control is faded with.
    if (property === 'opacity' && /^(0(\.\d+)?|1(\.0+)?|\.\d+)$/.test(value)) {
      parts.push(`opacity:${value}`);
      continue;
    }
    // `fill: none` lets what is behind show through — a frame round a screen.
    if (property === 'fill' && value === 'none') { parts.push('--dp-fill:none'); continue; }
    // `line: none`: no outline — a text box that only shows a value, say.
    if (property === 'line' && value === 'none') { parts.push('--dp-line:none'); continue; }
    if (!COLOUR.test(value)) continue;
    if (property === 'fill') parts.push(`--dp-fill:${value}`);
    if (property === 'line') parts.push(`--dp-line:${value}`);
    if (property === 'color') parts.push(`--dp-text:${value}`);
  }
  return [...parts, ...darkTwins(diagram, id, rule)].join(';');
}

const PAINT_VARIABLE: Readonly<Record<string, string>> = { fill: '--dp-fill', line: '--dp-line', color: '--dp-text' };

/**
 * The colours a part gave a shape, as a dark screen draws them: a control's
 * white face goes dark with the page around it. Only a light face is turned:
 * a dark one (a blue button with white words) already reads on either
 * ground, and turning its words round would put dark on dark. The dark rules
 * put these in place; on paper they are never read.
 */
function darkTwins(diagram: DiagramFile, id: string, rule: ReadonlyMap<string, string>): string[] {
  const taken = diagram.partColours?.get(id);
  if (!taken) return [];
  const fill = rule.get('fill');
  if (fill !== undefined && COLOUR.test(fill) && !isLight(fill)) return [];
  return [...taken].flatMap(property => {
    const value = rule.get(property);
    return value !== undefined && COLOUR.test(value) ? [`${PAINT_VARIABLE[property]}-dark:${darkValue(value)}`] : [];
  });
}

/** Whether a colour is a light one, as paper and the faces of controls are. */
function isLight(colour: string): boolean {
  const digits = colour.slice(1);
  const full = digits.length === 3 ? [...digits].map(d => d + d).join('') : digits;
  const [r, g, b] = [0, 2, 4].map(at => {
    const c = parseInt(full.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4;
}

/** The outline, as SVG. What the marks are is decided in `geometry.ts`. */
function shapeElement(shape: ShapeKind, box: Box, look: LineLook): string {
  return shapeOutlines(shape, box, look).map(markup).join('');
}

function markup(part: ShapePart): string {
  const className = part.detail === 'lid' ? ' class="dp-cylinder-lid"'
    : part.detail === 'fold' ? ' class="dp-note-fold"'
      : part.detail === 'arrow' ? ' class="dp-arrow"' : '';
  return element(part.outline, className);
}

function element(outline: Outline, className: string): string {
  switch (outline.kind) {
    case 'rect': {
      const radius = outline.radius > 0 ? ` rx="${n(outline.radius)}"` : '';
      return `<rect${className} x="${n(outline.x)}" y="${n(outline.y)}"`
        + ` width="${n(outline.width)}" height="${n(outline.height)}"${radius}/>`;
    }
    case 'ellipse':
      return `<ellipse${className} cx="${n(outline.cx)}" cy="${n(outline.cy)}"`
        + ` rx="${n(outline.rx)}" ry="${n(outline.ry)}"/>`;
    case 'polygon':
      return `<polygon${className} points="`
        + `${outline.points.map(p => `${n(p.x)},${n(p.y)}`).join(' ')}"/>`;
    case 'path':
      return `<path${className} d="${outline.d}"/>`;
  }
}

/** How much of a control's right end is its button — a drop-down's chevron, a spinner's arrows. */
const BUTTONS: Readonly<Record<string, number>> = { 'ui/select': 24, 'ui/spinner': 20 };

/**
 * The room a control's value has: the box less the button at its right end,
 * so a value set to the right stops before the chevron rather than under it.
 */
function withoutButton(box: Box, icon: string | undefined): Box {
  const button = icon === undefined ? 0 : BUTTONS[icon] ?? 0;
  return button === 0 ? box : { ...box, width: Math.max(0, box.width - button) };
}

function label(
  box: Box, align: string | undefined, shape: ShapeKind, pictureHeight = 0,
  font: { size: number | undefined; family: string | undefined } = { size: undefined, family: undefined },
): string {
  const at = labelLayout(box, align, shape, pictureHeight,
    font.size === undefined ? undefined : lineHeightFor(font.size));
  const spans = box.lines.map((line, i) =>
    `<tspan x="${n(at.x)}" y="${n(at.top + i * at.lineHeight)}">${runs(line)}</tspan>`);
  // Said in style, not attributes: the theme's size for labels would win over an attribute.
  const type = [
    ...(font.size === undefined ? [] : [`font-size:${font.size}px`]),
    ...(font.family === undefined ? [] : [`font-family:'${font.family}'`]),
  ];
  const style = type.length === 0 ? '' : ` style="${escapeAttr(type.join(';'))}"`;
  return `<text class="dp-label" text-anchor="${at.anchor}" dominant-baseline="central"${style}>`
    + `${spans.join('')}</text>`;
}

/**
 * The runs of one line, as nested `tspan`s. A label takes the same inline
 * formatting as the rest of the document, and SVG says "part of this text is
 * different" the same way: a span inside the text.
 */
function runs(line: TextLine): string {
  return line.map(run => {
    const text = escapeHtml(run.text);
    const attributes = [
      ...(run.bold ? ['font-weight="600"'] : []),
      ...(run.italic ? ['font-style="italic"'] : []),
      ...(run.code ? ['class="dp-code"'] : []),
      ...(run.colour && COLOUR.test(run.colour) ? [`fill="${escapeAttr(run.colour)}"`] : []),
      ...(run.strike || run.underline
        ? [`text-decoration="${[run.underline ? 'underline' : '', run.strike ? 'line-through' : ''].filter(Boolean).join(' ')}"`]
        : []),
      ...(run.script ? [`baseline-shift="${run.script === 'sup' ? 'super' : 'sub'}" font-size="70%"`] : []),
    ];
    return attributes.length === 0 ? text : `<tspan ${attributes.join(' ')}>${text}</tspan>`;
  }).join('');
}

/** A group is named in its top-left corner so the label never covers a shape. */
function groupLabel(box: Box): string {
  const line = box.lines.flatMap(one => [...one]);
  if (lineText(line) === '') return '';
  return `<text class="dp-group-label" x="${n(box.x + 8)}" y="${n(box.y + 14)}">${runs(line)}</text>`;
}

interface DrawnEdge { readonly geometry: string; readonly label: string }

/**
 * Where each connection is drawn: its route, with a straight line to a
 * picture moved to the picture's middle, as `renderEdge` draws it. An editor
 * picks lines by these points; the route's own runs to the middle of the box
 * round the picture and its name, below the line on screen.
 */
export function drawnRoutes(diagram: DiagramFile, laid: LaidOutDiagram): EdgeRoute[] {
  if (diagram.mode === 'flow') return [...laid.routes];
  const ends = new Map<string, Box>();
  for (const node of diagram.nodes) {
    const box = laid.boxes.get(node.id);
    const art = box ? artBox(diagram, node, box) : undefined;
    if (art) ends.set(node.id, art);
  }
  return laid.routes.map(route => {
    const from = laid.boxes.get(route.edge.from);
    const to = laid.boxes.get(route.edge.to);
    const fromArt = ends.get(route.edge.from);
    const toArt = ends.get(route.edge.to);
    if (!from || !to || route.points.length !== 2 || (!fromArt && !toArt)) return route;
    const moved = (point: Point, box: Box, art: Box | undefined): Point => (art ? {
      x: point.x + (art.x + art.width / 2) - (box.x + box.width / 2),
      y: point.y + (art.y + art.height / 2) - (box.y + box.height / 2),
    } : point);
    return { ...route, points: [moved(route.points[0]!, from, fromArt), moved(route.points[1]!, to, toArt)] };
  });
}

function renderEdge(
  route: EdgeRoute, byId: ReadonlyMap<string, Node>, boxes: ReadonlyMap<string, Box>,
  rounded: boolean, marks?: DiagramMarks, ends: ReadonlyMap<string, Box> = new Map(),
): DrawnEdge {
  const { edge } = route;
  let { points } = route;
  const from = boxes.get(edge.from);
  const to = boxes.get(edge.to);
  if (!from || !to || points.length < 2) return { geometry: '', label: '' };

  // A straight line to a picture runs to the picture's middle, keeping any
  // step aside it was given beside a second line between the same two.
  const fromArt = ends.get(edge.from);
  const toArt = ends.get(edge.to);
  if (points.length === 2 && (fromArt || toArt)) {
    const moved = (point: Point, box: Box, art: Box | undefined): Point => (art ? {
      x: point.x + (art.x + art.width / 2) - (box.x + box.width / 2),
      y: point.y + (art.y + art.height / 2) - (box.y + box.height / 2),
    } : point);
    points = [moved(points[0]!, from, fromArt), moved(points[1]!, to, toArt)];
  }
  const clipped = [...points];
  clipped[0] = endAt(from, fromArt, byId.get(edge.from)?.shape ?? 'rect', points[1]!, points[0]!);
  clipped[clipped.length - 1] = endAt(
    to, toArt, byId.get(edge.to)?.shape ?? 'rect', points[points.length - 2]!, points[points.length - 1]!);

  const plate = edgeLabelBox(route);
  const change = marks?.edges.get(`${edge.from}->${edge.to}`);
  const open = `<g class="${['dp-edge', `dp-line-${edge.line}`,
    ...(change ? [`dp-diff-${change}`] : [])].join(' ')}"`
    + ` data-edge="${escapeAttr(`${edge.from}->${edge.to}`)}">`;
  const geometry = [
    open,
    // Corners are turned on a curve, in a free drawing as in a flow: a sharp
    // corner on a thin line reads as a jag. A straight line is a line.
    rounded || clipped.length > 2
      ? `<path class="dp-edge-line" d="${roundedPath(clipped, undefined, route.hops)}"/>`
      : `<polyline points="${clipped.map(p => `${n(p.x)},${n(p.y)}`).join(' ')}"/>`,
    ...(edge.arrow !== 'none'
      ? [arrowHead(clipped[clipped.length - 2]!, clipped[clipped.length - 1]!)] : []),
    ...(edge.arrow === 'both' ? [arrowHead(clipped[1]!, clipped[0]!)] : []),
    ...(plate ? [labelPlate(plate)] : []),
    '</g>',
  ].join('');

  return {
    geometry,
    label: plate && route.labelAt ? open + labelText(plate, route.labelAt) + '</g>' : '',
  };
}

/**
 * Where a line meets a shape. A picture with its name under it is met at the
 * picture — unless the line leaves through the picture's bottom, where it
 * would run on through the name: then it meets the bottom of the name.
 */
function endAt(box: Box, art: Box | undefined, shape: ShapeKind, toward: Point, at: Point): Point {
  if (!art) return border(box, shape, toward, at);
  const met = border(art, 'rect', toward, at);
  const bottom = art.y + art.height;
  if (Math.abs(met.y - bottom) > 0.5 || toward.y <= bottom) return met;
  return border(box, 'rect', toward, at);
}

function arrowHead(start: Point, end: Point): string {
  const points = arrowCorners(start, end).map(p => `${n(p.x)},${n(p.y)}`).join(' ');
  return `<polygon class="dp-arrow" points="${points}"/>`;
}

/** The plate the label sits on, so the line does not run through the text. */
function labelPlate(plate: Box): string {
  return `<rect class="dp-edge-plate" x="${n(plate.x)}" y="${n(plate.y)}"`
    + ` width="${n(plate.width)}" height="${n(plate.height)}" rx="2"/>`;
}

/** The label's lines, centred on the plate as a block. */
function labelText(plate: Box, { x, y }: Point): string {
  const top = y - (plate.lines.length - 1) * EDGE_LABEL.lineHeight / 2;
  const spans = plate.lines.length === 1
    ? runs(plate.lines[0]!)
    : plate.lines.map((line, i) =>
      `<tspan x="${n(x)}" y="${n(top + i * EDGE_LABEL.lineHeight)}">${runs(line)}</tspan>`).join('');
  return `<text class="dp-edge-label" x="${n(x)}" y="${n(y)}"`
    + ` text-anchor="middle" dominant-baseline="central">${spans}</text>`;
}

