// A drawing, as shapes PowerPoint can edit.
//
// This is the one output that reads the drawing model rather than the picture
// the browser made of it: a slide has to carry shapes with handles, and a
// handle is something only the model knows about. The vocabulary was
// restricted to DrawingML presets from the start for this, so the mapping
// below is a table rather than an approximation.

import {
  border, edgeLabelBox, iconPicture, isFramelessGroup, layOutDiagram, LEVEL_FILL, levelBox, levelFillOf, levelOf,
  levelSideOf, pictureFrame,
  type Box, type DiagramFile, type Point, type Run, type ShapeKind,
} from '@docpresenter/diagram';
import type { Attachment, DrawingBlock, DrawnConnector, DrawnMark, DrawnPicture, DrawnShape } from './model.js';
import { pictureSize } from './picture.js';
import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { PPTX_MESSAGES } from './messages.js';

/** A colour an author wrote, as opposed to a token only the theme can resolve. */
const COLOUR = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;

/** The default theme's diff colours, for a deck that cannot read a stylesheet. */
const DIFF: Readonly<Record<string, string>> = {
  added: '#e6f4e9', changed: '#fdf0d5', removed: '#fde8e8',
};

/**
 * A preset per shape — except the line, which is not a shape here at all: a
 * slide draws a lone line with the same connector it draws a connection with,
 * so that PowerPoint hands it back with two draggable ends.
 */
const PRESETS: Readonly<Record<
  Exclude<ShapeKind, 'line'>, { preset: string; adjust?: number; flipV?: boolean }
>> = {
  'rect':          { preset: 'rect' },
  'round-rect':    { preset: 'roundRect', adjust: 12000 },
  'stadium':       { preset: 'roundRect', adjust: 50000 },
  'cylinder':      { preset: 'can' },
  'diamond':       { preset: 'diamond' },
  'ellipse':       { preset: 'ellipse' },
  'note':          { preset: 'foldedCorner' },
  'text':          { preset: 'rect' },
  'group':         { preset: 'rect' },
  'parallelogram': { preset: 'parallelogram' },
  'hexagon':       { preset: 'hexagon' },
  // A trapezoid in DrawingML is wide at the bottom; the one wide at the top
  // is PowerPoint's manual operation.
  'trapezoid':     { preset: 'trapezoid' },
  'manual':        { preset: 'flowChartManualOperation' },
  // A loop's ends: a box with two corners cut off, and the same turned over.
  'loop-start':    { preset: 'snip2SameRect' },
  'loop-end':      { preset: 'snip2SameRect', flipV: true },
  'subroutine':    { preset: 'flowChartPredefinedProcess' },
  'document':      { preset: 'flowChartDocument' },
  'documents':     { preset: 'flowChartMultidocument' },
  'manual-input':  { preset: 'flowChartManualInput' },
  'display':       { preset: 'flowChartDisplay' },
  'off-page':      { preset: 'flowChartOffpageConnector' },
  'annotation':    { preset: 'leftBracket' },
  // PowerPoint has no parallel mode: a rectangle is the nearest.
  'parallel':      { preset: 'rect' },
  'delay':         { preset: 'flowChartDelay' },
  'collate':       { preset: 'flowChartCollate' },
  'extract':       { preset: 'flowChartExtract' },
  'merge':         { preset: 'flowChartMerge' },
  'sort':          { preset: 'flowChartSort' },
  'gauge':         { preset: 'rect' },
};

/**
 * The kind of shape a preset on a slide draws, for a shape somebody added in
 * PowerPoint: ours, read back the way they are written, and the flowchart
 * shapes PowerPoint offers for the same things. Undefined for a preset the
 * notation has no shape for.
 */
export function shapeKindOf(
  preset: string, options: { readonly adjust?: number | undefined; readonly flipV?: boolean; readonly textBox?: boolean } = {},
): Exclude<ShapeKind, 'line' | 'group'> | undefined {
  switch (preset) {
    case 'rect': return options.textBox ? 'text' : 'rect';
    case 'flowChartProcess': return 'rect';
    // A rounded rectangle rounded right off is the stadium.
    case 'roundRect': return (options.adjust ?? 16667) >= 40000 ? 'stadium' : 'round-rect';
    case 'flowChartAlternateProcess': return 'round-rect';
    case 'flowChartTerminator': return 'stadium';
    case 'can': case 'flowChartMagneticDisk': return 'cylinder';
    case 'diamond': case 'flowChartDecision': return 'diamond';
    case 'ellipse': case 'flowChartConnector': return 'ellipse';
    case 'foldedCorner': return 'note';
    case 'parallelogram': case 'flowChartInputOutput': return 'parallelogram';
    case 'hexagon': case 'flowChartPreparation': return 'hexagon';
    // Turned over, a trapezoid is wide at the top: the manual operation.
    case 'trapezoid': return options.flipV ? 'manual' : 'trapezoid';
    case 'flowChartManualOperation': return 'manual';
    case 'snip2SameRect': return options.flipV ? 'loop-end' : 'loop-start';
    case 'flowChartPredefinedProcess': return 'subroutine';
    case 'flowChartDocument': return 'document';
    case 'flowChartMultidocument': return 'documents';
    case 'flowChartManualInput': return 'manual-input';
    case 'flowChartDisplay': return 'display';
    case 'flowChartOffpageConnector': return 'off-page';
    case 'leftBracket': return 'annotation';
    case 'flowChartDelay': return 'delay';
    case 'flowChartCollate': return 'collate';
    case 'flowChartExtract': return 'extract';
    case 'flowChartMerge': return 'merge';
    case 'flowChartSort': return 'sort';
    default: return undefined;
  }
}

export interface DrawingOptions {
  /** The file the drawing was read from; carried into the slide (§8.1). */
  readonly source?: string;
  /**
   * What a build found changed since another version, by node id. A slide has
   * no CSS to resolve a class, so the colour is decided here — the one place
   * this output has to hold a colour of its own.
   */
  readonly marks?: ReadonlyMap<string, 'added' | 'removed' | 'changed'>;
  /**
   * The bytes of a picture a shape points at, as a data URL, by its path as the
   * drawing writes it. Without it such a shape is said not to have gone in.
   */
  readonly picture?: (path: string) => string | undefined;
  /** Colours the theme resolves, which the model cannot. Keyed by style token. */
  readonly tokens?: Readonly<Record<string, string>>;
  readonly diagnostics?: string[];
  /** The language the diagnostics are written in. */
  readonly locale?: Locale;
}

/**
 * A picture as the fill of its shape: how far in from each side it stands, as
 * a share of the box, so that it keeps its proportions. The shape stays one
 * shape — moved, resized and read back like any other. Undefined for a kind of
 * picture PowerPoint's own format does not hold (SVG, WebP).
 */
function pictureOn(
  data: string, frame: { x: number; y: number; width: number; height: number },
  box: { x: number; y: number; width: number; height: number },
): DrawnPicture | undefined {
  const size = pictureSize(data);
  if (!size || box.width <= 0 || box.height <= 0) return undefined;
  const scale = Math.min(frame.width / size.width, frame.height / size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  const left = (frame.x - box.x + (frame.width - width) / 2) / box.width;
  const top = (frame.y - box.y + (frame.height - height) / 2) / box.height;
  return { data, left, top, right: 1 - left - width / box.width, bottom: 1 - top - height / box.height };
}

export function drawingOf(diagram: DiagramFile, options: DrawingOptions = {}): DrawingBlock {
  const locale = options.locale ?? DEFAULT_LOCALE;
  const t = PPTX_MESSAGES.in(locale);
  const laid = layOutDiagram(diagram, locale);
  const byId = new Map(diagram.nodes.map(node => [node.id, node]));
  const shapes: DrawnShape[] = [];
  const lines: DrawnConnector[] = [];

  for (const id of laid.order) {
    const node = byId.get(id);
    const box = laid.boxes.get(id);
    if (!node || !box) continue;
    // A group at a step with no label only holds shapes together: no frame.
    if (isFramelessGroup(node)) continue;
    const style = diagram.style.get(id);
    const fill = resolve(style?.get('fill'), options);
    const line = resolve(style?.get('line'), options);
    const colour = resolve(style?.get('color'), options);
    const align = style?.get('align');
    const weight = Number(style?.get('weight'));

    if (node.shape === 'line') {
      const arrow = style?.get('arrow');
      const up = style?.get('slope') === 'up';
      lines.push({
        points: [
          { x: box.x, y: up ? box.y + box.height : box.y },
          { x: box.x + box.width, y: up ? box.y : box.y + box.height },
        ],
        arrow: arrow === 'end' || arrow === 'both',
        startArrow: arrow === 'start' || arrow === 'both',
        dashed: style?.get('line') === 'dashed',
        ...(line ? { line } : {}),
        ...(weight > 0 ? { weight } : {}),
      });
      continue;
    }
    const preset = PRESETS[node.shape];

    const file = iconPicture(diagram, style?.get('icon'));
    const data = file === undefined ? undefined : options.picture?.(file);
    const pictured = data === undefined ? undefined : pictureOn(data, pictureFrame(diagram, node, box), box);
    const table = laid.tables.find(one => one.container === id);
    if (table) {
      // A table that holds its cells is its frame and its rules: the cells are
      // shapes of their own and come as such. The rules are lines of the slide,
      // so they can be moved with the rest.
      for (const y of table.rows) {
        lines.push({ points: [{ x: box.x, y }, { x: box.x + box.width, y }], arrow: false, startArrow: false, dashed: false, line: '#aeb4bd' });
      }
      for (const x of table.columns) {
        lines.push({ points: [{ x, y: box.y }, { x, y: box.y + box.height }], arrow: false, startArrow: false, dashed: false, line: '#d3d7dd' });
      }
    } else if (style?.get('icon') !== undefined && !pictured) {
      // A part is a picture, not a shape (design/diagram-model.md §10.2). It
      // is said out loud rather than drawn as an empty box.
      options.diagnostics?.push(t('pptx.part', { id }));
    }
    // What a container draws of itself — the headings of a tab control, the bar
    // down a list that is cut off — is drawn by the SVG renderer and not here.
    // The arrangement itself does arrive: the boxes were computed in common.
    const container = diagram.containers.get(id);
    if (container?.kind === 'tabs') {
      options.diagnostics?.push(t('pptx.tabs', { id }));
    } else if (container && container.scroll !== 'none') {
      options.diagnostics?.push(t('pptx.scroll', { id }));
    }

    const marked = options.marks?.get(id);
    // A gauge is its ground, then its filled part, then the shape itself with
    // no fill of its own, holding the outline and the words: one slide shape
    // cannot be filled part of the way.
    const gauge = node.shape === 'gauge' ? levelOf(style) : undefined;
    if (node.shape === 'gauge') {
      const ground = (marked ? DIFF[marked] : undefined) ?? fill ?? '#ffffff';
      const plain = { lines: [], dashed: false, fontSize: 10.5, align: 'center' as const, behind: box.z < 0 };
      if (style?.get('fill') !== 'none' || marked) {
        shapes.push({ id: `${id}-ground`, preset: 'rect', x: box.x, y: box.y, width: box.width, height: box.height, fill: ground, ...plain });
      }
      if (gauge !== undefined && gauge > 0) {
        const part = levelBox(box, gauge, levelSideOf(style));
        const colour = levelFillOf(style);
        shapes.push({
          id: `${id}-level`, preset: 'rect', ...part,
          fill: colour.startsWith('#') ? colour : LEVEL_FILL, ...plain,
        });
      }
    }
    shapes.push({
      id,
      preset: preset.preset,
      ...(preset.adjust !== undefined ? { adjust: [['adj', preset.adjust]] as const } : {}),
      ...(preset.flipV ? { flipV: true } : {}),
      x: box.x, y: box.y, width: box.width, height: box.height,
      lines: node.shape === 'group' ? groupLabel(box) : box.lines.map(line => [...line]),
      // `fill: none` is see-through: a frame drawn round a screen shows what
      // is behind it rather than painting it white.
      ...(pictured ? { picture: pictured } : {}),
      ...(pictured || node.shape === 'text' || node.shape === 'gauge' || (style?.get('fill') === 'none' && !marked)
        ? {}
        : { fill: (marked ? DIFF[marked] : undefined)
            ?? fill ?? (node.shape === 'group' ? '#f7f8fa' : '#ffffff') }),
      ...(pictured || node.shape === 'text' ? {} : { line: line ?? '#3a4048' }),
      ...(colour ? { colour } : {}),
      dashed: style?.get('line') === 'dashed',
      ...(weight > 0 ? { weight } : {}),
      fontSize: node.shape === 'group' ? 9 : 10.5,
      align: align === 'left' ? 'left' : align === 'right' ? 'right' : 'center',
      behind: box.z < 0 || node.shape === 'group',
    });
  }

  // A note is a callout of the slide, its tail reaching its shape: PowerPoint
  // keeps where the tail points as a fraction of the callout's own size.
  for (const note of laid.annotations) {
    const target = laid.boxes.get(note.id);
    const { box } = note;
    const tip = target ? border(target, 'rect', { x: box.x + box.width / 2, y: box.y + box.height / 2 }) : undefined;
    shapes.push({
      id: `${note.id}-note`,
      preset: 'wedgeRoundRectCallout',
      x: box.x, y: box.y, width: box.width, height: box.height,
      lines: box.lines.map(line => [...line]),
      fill: '#fff8d6', line: '#c9a227', colour: '#4a3b00',
      dashed: false, fontSize: 9, align: 'left', behind: false,
      ...(tip ? { adjust: [
        ['adj1', ((tip.x - (box.x + box.width / 2)) / box.width) * 100000],
        ['adj2', ((tip.y - (box.y + box.height / 2)) / box.height) * 100000],
      ] as const } : {}),
    });
  }

  const drawn = new Set(shapes.map(shape => shape.id));
  // A link that is not drawn (`~~~`) only ordered the layout.
  const connectors: DrawnConnector[] = laid.routes.filter(route => route.edge.line !== 'invisible').map((route): DrawnConnector => {
    // Ends stop at the outlines, as on screen: a line run to the centre would
    // put its arrowhead under the shape it points at.
    const points = route.points.map(point => ({ x: point.x, y: point.y }));
    const from = laid.boxes.get(route.edge.from);
    const to = laid.boxes.get(route.edge.to);
    if (from && to && points.length >= 2) {
      points[0] = border(from, byId.get(route.edge.from)?.shape ?? 'rect', points[1]!, route.points[0]);
      points[points.length - 1] = border(
        to, byId.get(route.edge.to)?.shape ?? 'rect', points[points.length - 2]!,
        route.points[route.points.length - 1]);
    }
    const start = from && drawn.has(route.edge.from) ? sideOf(from, points[0]!) : undefined;
    const end = to && drawn.has(route.edge.to) ? sideOf(to, points[points.length - 1]!) : undefined;
    const plate = edgeLabelBox(route);
    return {
      points,
      arrow: route.edge.arrow !== 'none',
      startArrow: route.edge.arrow === 'both',
      dashed: route.edge.line === 'dashed',
      ...(plate ? {
        label: plate.lines.map(line => [...line]),
        // The plate the screen sets the label on, the same size in the same place.
        labelBox: { x: plate.x, y: plate.y, width: plate.width, height: plate.height },
      } : {}),
      between: { from: route.edge.from, to: route.edge.to },
      ...(start ? { start: { shape: route.edge.from, side: start } } : {}),
      ...(end ? { end: { shape: route.edge.to, side: end } } : {}),
    };
  });

  for (const message of laid.diagnostics) options.diagnostics?.push(message);

  // The same look the theme gives them on screen: a red ring for a number, the
  // `required` part's colours for a mark.
  const marks: DrawnMark[] = laid.marks.map(mark => {
    if (mark.kind === 'number') {
      return {
        text: mark.text, x: mark.x, y: mark.y, width: mark.width, height: mark.height,
        round: true, fill: '#ffffff', line: '#b3261e', colour: '#b3261e', fontSize: 8,
      };
    }
    const fill = resolve(mark.style.get('fill'), options);
    const line = resolve(mark.style.get('line'), options);
    return {
      text: mark.text, x: mark.x, y: mark.y, width: mark.width, height: mark.height, round: false,
      ...(fill ? { fill } : {}), ...(line ? { line } : {}),
      colour: resolve(mark.style.get('color'), options) ?? '#b3261e', fontSize: 10.5,
    };
  });

  return {
    kind: 'drawing',
    ...(options.source === undefined ? {} : { source: options.source }),
    width: laid.width, height: laid.height, shapes,
    ...(marks.length > 0 ? { marks } : {}),
    // The lines someone drew on their own come first, so a connection between
    // two shapes is never hidden under a rule drawn across them.
    connectors: [...lines, ...connectors],
  };
}

/**
 * The side an end leaves through, when it leaves through the middle of one.
 * Only then is it the point PowerPoint would put it back on; an end anywhere
 * else is left unattached rather than moved.
 */
function sideOf(box: Box, at: Point): Attachment['side'] | undefined {
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  if (near(at.x, cx) && near(at.y, box.y)) return 'top';
  if (near(at.x, cx) && near(at.y, box.y + box.height)) return 'bottom';
  if (near(at.y, cy) && near(at.x, box.x)) return 'left';
  if (near(at.y, cy) && near(at.x, box.x + box.width)) return 'right';
  return undefined;
}

/** A group's own label sits at its top-left; it is not the label of a box. */
function groupLabel(box: Box): readonly (readonly Run[])[] {
  return box.lines.map(line => [...line]);
}

/**
 * A style value is either a colour the author wrote or a token the theme
 * resolves. Only the first can be carried into a deck on its own; a token
 * needs the theme, which is CSS and does not travel to PowerPoint.
 */
function resolve(value: string | undefined, options: DrawingOptions): string | undefined {
  if (value === undefined) return undefined;
  if (COLOUR.test(value)) return value;
  const known = options.tokens?.[value];
  if (known !== undefined) return known;
  return undefined;
}
