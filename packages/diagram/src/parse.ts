// Parses a .dgm file. The notation follows Mermaid's flowchart syntax closely,
// so someone who writes Mermaid can write this, and the layout and style
// sections stay separate so that moving a shape never touches the semantics.

import { splitDeclarations, STYLE_RULE_LINE } from './note.js';
import { byteLength, LocalizedError, type ByteSpan, type Phrase } from '@docpresenter/base';
import { dgm } from './messages.js';
import type {
  ArrowStyle, Bend, Callout, DiagramFile, DiagramMode, Edge, EdgeStyle, FlowDirection, LayoutBlock, Node,
  SwimEntry, SwimGrid, SwimLane, SwimSlot,
  Container, Item, LineRoute, Part, Placement, Point, Section, ShapeKind, Sizing,
} from './model.js';

/** One source line, trimmed, with the bytes it occupies. */
interface SourceLine {
  readonly text: string;
  /** How far it was indented, in characters — the depth of a tree's rows. */
  readonly indent: number;
  readonly span: { readonly start: number; readonly end: number };
  /** 1-based, for error messages. */
  readonly number: number;
}

export class DiagramParseError extends LocalizedError {
  constructor(message: Phrase, readonly line: number) {
    super({ id: 'base.atLine', params: { message, line } });
    this.name = 'DiagramParseError';
  }
}

/** Bracket pairs decide the shape, as in Mermaid. */
const SHAPES: readonly { open: string; close: string; shape: ShapeKind }[] = [
  // Mermaid's own bracket pairs, including the two trapezoids it draws for
  // what a flowchart calls the start and the end of a loop.
  { open: '[[', close: ']]', shape: 'subroutine' },
  { open: '[/', close: '\\]', shape: 'loop-start' },
  { open: '[\\', close: '/]', shape: 'loop-end' },
  { open: '[/', close: '/]', shape: 'parallelogram' },
  { open: '{{', close: '}}', shape: 'hexagon' },
  { open: '([', close: '])', shape: 'stadium' },
  { open: '[(', close: ')]', shape: 'cylinder' },
  { open: '((', close: '))', shape: 'ellipse' },
  { open: '>',  close: ']',  shape: 'note' },
  { open: '[',  close: ']',  shape: 'rect' },
  { open: '{',  close: '}',  shape: 'diamond' },
  { open: '(',  close: ')',  shape: 'round-rect' },
  // A label with no outline. Screen mock-ups are mostly text sitting on
  // something else, so it needs a shape of its own rather than a borderless
  // rectangle nobody can tell apart from a missing one.
  { open: '"',  close: '"',  shape: 'text' },
];

/**
 * A line on its own: `rule1 --`.
 *
 * Borrowed from the connector it is drawn like, so nobody has to learn a second
 * way of writing a line. There is no bracket pair because there is nothing to
 * put inside one — a line holds no words — and the form is exact so that a
 * mistyped connection (`a --> b` with the `b` lost) is refused rather than
 * quietly read as a line.
 */
const LINE_SHAPE = /^-{2,}$/;
/** The same thing on a line of the drawing: `rule1 --`. Read before the connections. */
const LINE_NODE = /^([A-Za-z0-9_぀-鿿]+)\s*(-{2,})$/;

/**
 * The characters of an id (spec/dgm.md §2). No hyphen: connectors are made of
 * hyphens, and an id that could end in one made `a-->b` a connection from `a-`.
 */
const ID_CHARS = 'A-Za-z0-9_぀-鿿';
const NODE = /^([A-Za-z0-9_぀-鿿]+)\s*(.+?)(?::::([\w-]+))?$/;
const EDGE = /^([A-Za-z0-9_぀-鿿]+)\s*(<-->|<->|<-\.->|-->|->|--|-\.->|~~~)\s*([A-Za-z0-9_぀-鿿]+)\s*(?:"([^"]*)")?\s*(~)?\s*$/;
const GROUP = /^group\s+([A-Za-z0-9_぀-鿿]+)\s*(?:"([^"]*)")?\s*(?:(TB|TD|BT|LR|RL)\s*)?\{([^}]*)\}\s*$/;
/**
 * `group g "名前" {` with its members on the lines below, one to a line, and
 * `}` on a line of its own. The canonical way to write one: a member added
 * or taken out is a line added or taken out, which two branches can each do
 * without their merge colliding on one long line.
 */
const GROUP_OPEN = /^group\s+([A-Za-z0-9_぀-鿿]+)\s*(?:"([^"]*)")?\s*(?:(TB|TD|BT|LR|RL)\s*)?\{([^}]*)$/;
/**
 * `flow LR {` — Mermaid's words for the way a flow runs. Written first, as
 * Mermaid writes `flowchart LR`, or last, after a title (`flow 構成 LR {`).
 */
const DIRECTION = /^(TB|TD|BT|LR|RL)$/;
/** `id WxH`: a size and no place. */
const SIZING = /^([A-Za-z0-9_぀-鿿]+)\s+(\d+)x(\d+)\s*$/;
const PLACEMENT = /^([A-Za-z0-9_぀-鿿]+)\s*@\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)\s*(?:(\d+)x(\d+))?\s*(?:z\s*:\s*(-?\d+))?\s*(lock)?\s*$/;
/** `a -> b @ (120, 200); (320, 200)` — the corners a connection turns through. */
const BEND = /^([A-Za-z0-9_぀-鿿]+)\s*-+>\s*([A-Za-z0-9_぀-鿿]+)\s*@\s*(.+)$/;
/** `route: avoid` — how the lines of the drawing run, in its layout section. */
const ROUTE_ALL = /^route\s*:\s*(straight|avoid)\s*$/;
/** `a -> b route: avoid` — how one line runs. */
const ROUTE_LINE = /^([A-Za-z0-9_぀-鿿]+)\s*-+>\s*([A-Za-z0-9_぀-鿿]+)\s+route\s*:\s*(straight|avoid)\s*$/;

/**
 * Where an id stands on a line — first (after `group`, `stack`, `grid` or
 * `tabs`), and after a connector — read with hyphens allowed, so that one
 * written with a hyphen is refused by name rather than as a line nobody can
 * read. The first is cut where a connector or a bracket starts.
 */
const LEADING_NAME = new RegExp(
  `^(?:group\\s+|lane\\s+|callout\\s+|(?:stack|grid|tabs)\\s+)?([${ID_CHARS}-]+?)(?=\\s|$|[\\[({>"@:<~]|-[-.>])`);
const TARGET_NAME = new RegExp(
  `^[${ID_CHARS}]+\\s*(?:<-\\.->|<-->|<->|-\\.->|-->|->|--|-+>|~~~)\\s*([${ID_CHARS}-]+)`);

/** Refuses an id written with a hyphen, naming it. */
function refuseHyphen(name: string | undefined, line: number): void {
  const id = name?.trim();
  if (id !== undefined && id.includes('-') && new RegExp(`[${ID_CHARS}]`).test(id)) {
    throw new DiagramParseError(dgm('diagram.parse.hyphenInId', { id }), line);
  }
}

/** The ids a line names where an id stands, each refused if it has a hyphen. */
function refuseHyphens(text: string, line: number): void {
  refuseHyphen(LEADING_NAME.exec(text)?.[1], line);
  refuseHyphen(TARGET_NAME.exec(text)?.[1], line);
}
const POINT = /\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/g;

const CALLOUT = /^(\S+)\s*@\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)\s*->\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)\s*(?:"([^"]*)")?\s*$/;

export function parseDiagram(source: string): DiagramFile {
  // A CRLF file keeps its CR in the line until the offsets are counted: the
  // ranges are in the text as given, and the CR is a byte of it.
  const ended = source.split('\n');
  const raw = ended.map(line => line.replace(/\r$/, ''));

  // Byte offset of the start of each line, built once so every pin can carry
  // the range it occupies: dragging a shape rewrites that range and nothing
  // else.
  const lines: SourceLine[] = [];
  let at = 0;
  raw.forEach((line, index) => {
    const lead = line.length - line.trimStart().length;
    const start = at + byteLength(line.slice(0, lead));
    const text = line.trim();
    lines.push({
      text, indent: lead, span: { start, end: start + byteLength(text) }, number: index + 1,
    });
    at += byteLength(ended[index]!) + 1;
  });

  const comments: string[] = [];
  const uses: string[] = [];
  let itemTable: { path: string; span: ByteSpan } | undefined;
  const parts = new Map<string, Part>();
  const partOf = new Map<string, string>();
  let partsBlock: Section | undefined;
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const layout = new Map<string, Placement>();
  const sizes = new Map<string, Sizing>();
  let route: { value: LineRoute; span: ByteSpan } | undefined;
  let grid: SwimGrid | undefined;
  const bends = new Map<string, Bend>();
  const containers = new Map<string, Container>();
  const style = new Map<string, ReadonlyMap<string, string>>();
  const styleSpans = new Map<string, ByteSpan>();
  const callouts: Callout[] = [];
  let theme: string | undefined;
  let mode: DiagramMode | undefined;
  let image: string | undefined;
  let layoutBlock: LayoutBlock | undefined;
  let body: Section | undefined;
  let direction: FlowDirection | undefined;
  let swim = false;
  let styleBlock: Section | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const text = line.text;
    if (text === '') continue;
    if (text.startsWith('#')) { comments.push(text.replace(/^#\s?/, '')); continue; }

    // `use "…"` names a file of parts. It is not a section, and it is resolved
    // outside the parser — reading files is the host's business, not this
    // package's.
    const used = /^use\s+"([^"]+)"\s*$/.exec(text);
    if (used) { uses.push(used[1]!); continue; }

    // `items "…"` names the table that lists this screen's items. Like a
    // library, it is read by the host and applied with the parts.
    const listed = /^items\s+"([^"]+)"\s*$/.exec(text);
    if (listed) { itemTable = { path: listed[1]!, span: line.span }; continue; }

    const section = /^(free|flow|swim|overlay|layout|style|parts)\b([^{]*)\{$/.exec(text);
    if (!section) throw new DiagramParseError(dgm('diagram.parse.unreadableLine', { text }), line.number);

    const kind = section[1]!;
    const header = (section[2] ?? '').trim();
    const inner: SourceLine[] = [];
    let depth = 1;
    const start = i;
    while (++i < lines.length) {
      const line = lines[i]!;
      depth += countChar(line.text, '{') - countChar(line.text, '}');
      if (depth === 0) break;
      inner.push(line);
    }
    if (depth !== 0) throw new DiagramParseError(dgm('diagram.parse.unclosed', { kind }), lines[start]!.number);

    if (kind === 'free' || kind === 'flow' || kind === 'swim') {
      // A swim is a flow with lanes: laid out, routed and edited as one.
      mode = kind === 'swim' ? 'flow' : kind;
      swim = kind === 'swim';
      const words = header.split(/\s+/);
      const way = [words[0], words[words.length - 1]].find(word => word !== undefined && DIRECTION.test(word));
      direction = way as FlowDirection | undefined;
      if (swim) grid = parseSwim(inner, raw, nodes, edges, partOf);
      else parseBody(inner, nodes, edges, partOf);
      body = blockOf(lines, raw, start, i, inner);
    } else if (kind === 'parts') {
      // A file may hold nothing but parts. It is then a library, not a drawing,
      // and has no shapes of its own to place.
      mode = mode ?? 'parts';
      parseParts(inner, parts);
      partsBlock = blockOf(lines, raw, start, i, inner);
    } else if (kind === 'overlay') {
      mode = kind;
      const quoted = /^"([^"]*)"$/.exec(header);
      if (!quoted) throw new DiagramParseError(dgm('diagram.parse.overlayNeedsImage'), lines[start]!.number);
      image = quoted[1]!;
      parseCallouts(inner, callouts);
    } else if (kind === 'layout') {
      parseLayout(inner, layout, bends, containers, sizes, found => { route = found; });
      layoutBlock = blockOf(lines, raw, start, i, inner);
    } else {
      theme = parseStyle(inner, style, styleSpans) ?? theme;
      styleBlock = blockOf(lines, raw, start, i, inner);
    }
  }

  // A file that only reaches for other libraries is a library too: it declares
  // no parts of its own, and what it offers is what it was built on.
  if (!mode && uses.length > 0) mode = 'parts';
  if (!mode) throw new DiagramParseError(dgm('diagram.parse.noSection'), 1);
  return {
    mode, direction, ...(swim ? { swim: true as const } : {}), ...(grid ? { grid } : {}), ...(route ? { route } : {}),
    comments, nodes, edges, body, layout, sizes, bends, containers, layoutBlock, styleBlock,
    theme, style, styleSpans, image, callouts, uses, itemTable, itemLinks: undefined,
    parts, partOf, partSizes: new Map(),
    // What the file can reach is known only once the parts are applied, which
    // needs a reader of other files. Until then a drawing offers nothing.
    library: new Map(),
    partsBlock,
  };
}

/** A section's extent, and where a new line inside it would go. */
function blockOf(
  lines: readonly SourceLine[], raw: readonly string[],
  open: number, close: number, inner: readonly SourceLine[],
): Section {
  const last = lines[Math.min(close, lines.length - 1)]!;
  return {
    span: { start: lines[open]!.span.start, end: last.span.end },
    insertAt: inner[inner.length - 1]?.span.end ?? lines[open]!.span.end,
    indent: indentOf(raw[open + 1] ?? '  '),
  };
}

/** The indent of the first line inside a block, so a new line matches it. */
function indentOf(line: string): string {
  const found = /^\s*/.exec(line)?.[0] ?? '';
  return found === '' ? '  ' : found;
}

function countChar(text: string, char: string): number {
  let n = 0;
  for (const c of text) if (c === char) n++;
  return n;
}

/**
 * `textbox [ ] { fill: …, line: … } 320x34` — a name, a shape, a look, a size.
 *
 * The size is last and optional because it is the part people change least: a
 * system's input boxes are all one height long before anyone argues about it.
 */
const PART_NAME = /^([A-Za-z0-9_-]+)\s+(.*)$/;
/**
 * `# --- ボタン ---` — a heading over a run of parts.
 *
 * Comments are not data anywhere else in this format, and they are not data
 * here either: nothing is read from the words. What is read is that a heading
 * was written, and which parts come under it, so that a list of forty can be
 * shown the way its author already divided it.
 */
const PART_GROUP = /^#\s*-{2,}\s*(.+?)\s*-{2,}\s*$/;
const PART_STYLE = /\{([^}]*)\}/;
const PART_SIZE = /(\d+)x(\d+)\s*$/;

function parseParts(body: readonly SourceLine[], out: Map<string, Part>): void {
  let group: string | undefined;
  for (const source of body) {
    const text = source.text;
    if (text.startsWith('#')) {
      const heading = PART_GROUP.exec(text);
      if (heading) group = heading[1];
      continue;
    }
    if (text === '') continue;
    const named = PART_NAME.exec(text);
    if (!named) throw new DiagramParseError(dgm('diagram.parse.unreadablePart', { text }), source.number);

    // Taken apart from the outside in: the style is the only part with braces,
    // the size is the only part at the end, and a shape such as `[ ]` holds a
    // space — so none of the three can be found by splitting on whitespace.
    let rest = named[2]!;
    const style = new Map<string, string>();
    const styled = PART_STYLE.exec(rest);
    if (styled) {
      for (const one of styled[1]!.split(/[,;]/)) {
        const kv = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(one);
        if (kv) style.set(kv[1]!, kv[2]!);
      }
      rest = `${rest.slice(0, styled.index)} ${rest.slice(styled.index + styled[0].length)}`;
    }
    const sized = PART_SIZE.exec(rest);
    if (sized) rest = rest.slice(0, sized.index);

    const written = rest.trim();
    const shape = shapeOf(written);
    if (!shape) throw new DiagramParseError(dgm('diagram.parse.unknownPartShape', { text: written }), source.number);
    const words = wordsOf(written);
    out.set(named[1]!, {
      name: named[1]!, shape, style,
      width: sized === null ? undefined : Number(sized[1]),
      height: sized === null ? undefined : Number(sized[2]),
      span: source.span, group,
      ...(words === '' ? {} : { text: words }),
    });
  }
}

/**
 * How a shape is written, with nothing in it: `[ ]`, `( )`, `" "`.
 *
 * The notation is the answer to "how do I make one of these", so a parts list
 * that shows the look should show this beside it. Without it a reader sees
 * three rectangles of different colours and cannot tell what decided that.
 */
export function notationOf(shape: ShapeKind): string {
  if (shape === 'line') return '--';
  if (shape === 'document') return '@{ shape: doc }';
  if (shape === 'gauge') return '@{ shape: gauge }';
  const found = SHAPES.find(one => one.shape === shape);
  return found ? `${found.open} ${found.close}` : shape;
}

/** The shape a bracket pair means, with nothing inside it. */
/** The words inside a shape as written: `必須` of `"必須"`. */
function wordsOf(written: string): string {
  const named = readNamed(written);
  if (named) return named.text;
  for (const { open, close } of SHAPES) {
    if (written.startsWith(open) && written.endsWith(close) && written.length >= open.length + close.length) {
      return written.slice(open.length, written.length - close.length).trim();
    }
  }
  return '';
}

function shapeOf(written: string): ShapeKind | undefined {
  if (LINE_SHAPE.test(written)) return 'line';
  const named = readNamed(written);
  if (named) return named.shape;
  for (const { open, close, shape } of SHAPES) {
    if (written.startsWith(open) && written.endsWith(close)
      && written.length >= open.length + close.length) return shape;
  }
  return undefined;
}

/**
 * Mermaid's shapes by name (`@{ shape: doc }`), as Mermaid 11 spells them, and
 * the dgm shape each is. A name for a shape dgm also writes with brackets is
 * read too, so a flowchart copied from Mermaid reads as it was written.
 */
const NAMED_SHAPES: Readonly<Record<string, ShapeKind>> = {
  rect: 'rect', rectangle: 'rect', proc: 'rect', process: 'rect',
  rounded: 'round-rect', event: 'round-rect',
  stadium: 'stadium', pill: 'stadium', terminal: 'stadium',
  subproc: 'subroutine', subprocess: 'subroutine', subroutine: 'subroutine',
  'fr-rect': 'subroutine', 'framed-rectangle': 'subroutine',
  cyl: 'cylinder', cylinder: 'cylinder', database: 'cylinder', db: 'cylinder',
  circle: 'ellipse', circ: 'ellipse',
  diam: 'diamond', diamond: 'diamond', decision: 'diamond', question: 'diamond',
  hex: 'hexagon', hexagon: 'hexagon', prepare: 'hexagon',
  'lean-r': 'parallelogram', 'lean-right': 'parallelogram', 'in-out': 'parallelogram',
  'trap-b': 'loop-start', trapezoid: 'loop-start', 'trapezoid-bottom': 'loop-start',
  'trap-t': 'loop-end', 'inv-trapezoid': 'loop-end', 'trapezoid-top': 'loop-end',
  doc: 'document', document: 'document',
  text: 'text',
  // dgm's own: Mermaid has no shape that is filled part of the way.
  gauge: 'gauge',
};

/**
 * `@{ shape: doc, label: "仕様書" }` — Mermaid's way of naming a shape that has
 * no bracket pair. The label is optional, and `\"` is a quote inside it.
 */
function readNamed(written: string): { text: string; shape: ShapeKind } | undefined {
  const body = /^@\{(.*)\}$/s.exec(written)?.[1];
  if (body === undefined) return undefined;
  const name = /(?:^|,)\s*shape\s*:\s*([\w-]+)\s*(?:,|$)/.exec(body)?.[1];
  const shape = name === undefined ? undefined : NAMED_SHAPES[name.toLowerCase()];
  if (shape === undefined) return undefined;
  const label = /(?:^|,)\s*label\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(body)?.[1];
  return { shape, text: (label ?? '').replace(/\\"/g, '"').trim() };
}

/** `idBox textbox:"yamada@example.co.jp"` — a shape written as a part. */
const PART_USE = /^([A-Za-z0-9_-]+):\s*(?:"([^"]*)")?$/;
/**
 * A swim's body: its lanes — `lane id "label" {` … `}` — and everything a
 * flow holds besides, outside the lanes. In a lane every line is a step: an
 * entry (a shape, or a group of shapes written inside it) or a blank line for
 * a step the lane has nothing at. A comment is not a step.
 */
function parseSwim(
  body: readonly SourceLine[], raw: readonly string[],
  nodes: Node[], edges: Edge[], partOf: Map<string, string>,
): SwimGrid {
  const rest: SourceLine[] = [];
  const lanes: SwimLane[] = [];
  const laneNodes: Node[] = [];
  for (let i = 0; i < body.length; i++) {
    const source = body[i]!;
    const open = LANE_OPEN.exec(source.text);
    if (!open) {
      if (/^lanes\s*\{/.test(source.text) || source.text.startsWith('|')) {
        throw new DiagramParseError(dgm('diagram.parse.oldLane', { text: source.text }), source.number);
      }
      rest.push(source);
      continue;
    }
    const inner: SourceLine[] = [];
    let depth = 1;
    let close: SourceLine | undefined;
    while (++i < body.length) {
      const next = body[i]!;
      depth += countChar(next.text, '{') - countChar(next.text, '}');
      if (depth === 0) { close = next; break; }
      inner.push(next);
    }
    if (!close) throw new DiagramParseError(dgm('diagram.parse.unclosedLane', { id: open[1]! }), source.number);
    const entries: SwimEntry[] = [];
    const slots: SwimSlot[] = [];
    let step = 0;
    for (let j = 0; j < inner.length; j++) {
      const line = inner[j]!;
      if (line.text.startsWith('#')) continue;
      step += 1;
      if (line.text === '') { slots.push({ step, span: line.span }); continue; }
      if (STEP.test(line.text)) throw new DiagramParseError(dgm('diagram.parse.stepNumber', { text: line.text }), line.number);
      const text = line.text;
      const start = line.span.start;
      if (/^lane\b/.test(text)) throw new DiagramParseError(dgm('diagram.parse.laneInLane', { id: open[1]! }), line.number);
      const group = GROUP_BLOCK.exec(text);
      if (group) {
        // Shapes side by side at this step: written inside the group, up to
        // its matching brace. A blank line in there is not a step.
        const members: SourceLine[] = [];
        let level = 1;
        let end: SourceLine | undefined;
        while (++j < inner.length) {
          const next = inner[j]!;
          level += countChar(next.text, '{') - countChar(next.text, '}');
          if (level === 0) { end = next; break; }
          members.push(next);
        }
        if (!end) throw new DiagramParseError(dgm('diagram.parse.unclosed', { kind: 'group' }), line.number);
        const before = nodes.length;
        parseBody(members, nodes, edges, partOf);
        const span = { start, end: end.span.end };
        nodes.push({
          id: group[1]!, text: group[2] ?? group[1]!, shape: 'group', direction: 'LR', inCell: true,
          className: undefined, items: [], children: nodes.slice(before).filter(n => n.shape !== 'group').map(n => n.id), span,
        });
        entries.push({ id: group[1]!, step, span });
        slots.push({ step, span: line.span, entry: group[1]! });
        continue;
      }
      const before = nodes.length;
      const edgesBefore = edges.length;
      parseBody([line], nodes, edges, partOf);
      if (edges.length !== edgesBefore) { step -= 1; continue; }
      if (nodes.length !== before + 1) {
        throw new DiagramParseError(dgm('diagram.parse.notAShapeInCell', { text }), line.number);
      }
      const made = nodes[before]!;
      nodes[before] = { ...made, inCell: true };
      entries.push({ id: made.id, step, span: line.span });
      slots.push({ step, span: line.span, entry: made.id });
    }
    const laneLead = raw[source.number - 1]!.length - raw[source.number - 1]!.trimStart().length;
    const firstEntry = inner.find(one => one.text !== '' && !one.text.startsWith('#'));
    const indent = firstEntry
      ? raw[firstEntry.number - 1]!.slice(0, raw[firstEntry.number - 1]!.length - raw[firstEntry.number - 1]!.trimStart().length)
      : ' '.repeat(laneLead + 2);
    const closeLead = raw[close.number - 1]!.length - raw[close.number - 1]!.trimStart().length;
    lanes.push({
      id: open[1]!, span: { start: source.span.start, end: close.span.end },
      closeAt: close.span.start - byteLength(raw[close.number - 1]!.slice(0, closeLead)), indent, entries, slots,
    });
    laneNodes.push({
      id: open[1]!, text: open[2] ?? open[1]!, shape: 'group', lane: true, className: undefined, items: [],
      children: entries.map(entry => entry.id), span: source.span,
    });
  }
  parseBody(rest, nodes, edges, partOf);
  nodes.push(...laneNodes);
  const steps = Math.max(0, ...lanes.flatMap(lane => lane.entries.map(entry => entry.step)));
  const rows = Array.from({ length: steps }, (_, r) => ({
    cells: lanes.map(lane => ({ items: lane.entries.filter(entry => entry.step === r + 1).map(entry => ({ id: entry.id })) })),
  }));
  return { lanes, rows };
}

/** `lane cust "顧客" {` alone on its line: a lane of a swim, its entries inside it. */
const LANE_OPEN = /^lane\s+([A-Za-z0-9_぀-鿿]+)\s*(?:"([^"]*)")?\s*\{$/;
/** A step written as a number, which a lane does not take: its lines are its steps. */
const STEP = /^\d+\s*:/;
/** `group prep "出荷準備" {` — shapes side by side at one step, framed. */
const GROUP_BLOCK = /^group\s+([A-Za-z0-9_぀-鿿]+)\s*(?:"([^"]*)")?\s*\{$/;


/**
 * `nav tree: {` — a part that holds a list of rows rather than a sentence.
 *
 * The rows are written as a markdown bullet list, which is what a tree looks
 * like written down: `-` for a row, `+` for a branch drawn closed, and a `*`
 * at the end for the one that is chosen. Indentation is the depth.
 */
const PART_ITEMS = /^([A-Za-z0-9_-]+):\s*\{\s*(.*)$/;
const ITEM = /^([-+])\s+(.*)$/;

function parseBody(
  body: readonly SourceLine[], nodes: Node[], edges: Edge[], partOf: Map<string, string>,
): void {
  for (let i = 0; i < body.length; i++) {
    const source = body[i]!;
    let span = source.span;
    const text = source.text;
    if (text === '' || text.startsWith('#')) continue;
    const line = source.number;
    refuseHyphens(text, line);

    const opened = GROUP.exec(text) ? null : GROUP_OPEN.exec(text);
    if (opened) {
      const members = opened[4]!.split(';');
      let closed = false;
      while (++i < body.length) {
        const inner = body[i]!;
        span = { start: span.start, end: inner.span.end };
        if (inner.text === '' || inner.text.startsWith('#')) continue;
        const end = inner.text.indexOf('}');
        members.push(...(end < 0 ? inner.text : inner.text.slice(0, end)).split(';'));
        if (end >= 0) {
          if (inner.text.slice(end + 1).trim() !== '') {
            throw new DiagramParseError(dgm('diagram.parse.unreadableLine', { text: inner.text }), inner.number);
          }
          closed = true;
          break;
        }
      }
      if (!closed) throw new DiagramParseError(dgm('diagram.parse.unclosed', { kind: 'group' }), line);
      for (const member of members) refuseHyphen(member, line);
      nodes.push({
        id: opened[1]!,
        text: opened[2] ?? opened[1]!,
        shape: 'group',
        className: undefined, items: [],
        children: members.map(one => one.trim()).filter(one => one !== ''),
        ...(opened[3] === undefined ? {} : { direction: opened[3] as FlowDirection }),
        span,
      });
      continue;
    }

    const group = GROUP.exec(text);
    if (group) {
      for (const member of group[4]!.split(';')) refuseHyphen(member, line);
      nodes.push({
        id: group[1]!,
        text: group[2] ?? group[1]!,
        shape: 'group',
        className: undefined, items: [],
        children: group[4]!.split(';').map(s => s.trim()).filter(s => s !== ''),
        ...(group[3] === undefined ? {} : { direction: group[3] as FlowDirection }),
        span,
      });
      continue;
    }

    const alone = LINE_NODE.exec(text);
    if (alone) {
      nodes.push({
        id: alone[1]!, text: '', shape: 'line',
        className: undefined, children: [], items: [], span,
      });
      continue;
    }

    const edge = EDGE.exec(text);
    if (edge) {
      const connector = edge[2]!;
      // `~~~` is Mermaid's link that is not drawn: it only says which shape
      // the flow puts after which. A label on it would be words nobody sees.
      if (connector === '~~~' && edge[4] !== undefined) {
        throw new DiagramParseError(dgm('diagram.parse.invisibleLabel', { from: edge[1]!, to: edge[3]! }), source.number);
      }
      const line: EdgeStyle = connector === '~~~' ? 'invisible' : connector.includes('.') ? 'dashed' : 'solid';
      // `<-->` reads both ways at a glance, which is the point of writing it
      // rather than two connections drawn on top of each other.
      const arrow: ArrowStyle = connector.startsWith('<') ? 'both' : connector.endsWith('>') ? 'arrow' : 'none';
      // A trailing `~`: drawn, but the flow is not ordered by it.
      const loose = edge[5] !== undefined;
      if (loose && line === 'invisible') {
        throw new DiagramParseError(dgm('diagram.parse.invisibleLoose', { from: edge[1]!, to: edge[3]! }), source.number);
      }
      edges.push({ from: edge[1]!, to: edge[3]!, label: edge[4], line, arrow, loose, span });
      continue;
    }

    const node = NODE.exec(text);
    if (node) {
      const written = node[2]!.trim();
      // A shape written as a part carries no shape of its own: the part says
      // what it looks like. Resolution happens later, so the parser keeps the
      // name and leaves a plain rectangle in its place until then.
      // A part that holds rows: the block that follows is its list, and the
      // shape's own range covers all of it so that deleting it deletes it all.
      const listed = PART_ITEMS.exec(written);
      if (listed) {
        const rows: SourceLine[] = [];
        let last = source;
        const tail = listed[2]!;
        if (tail.includes('}')) {
          if (tail.slice(0, tail.indexOf('}')).trim() !== '') {
            throw new DiagramParseError(dgm('diagram.parse.itemsPerLine', { text }), line);
          }
        } else {
          while (++i < body.length) {
            last = body[i]!;
            if (last.text === '}') break;
            if (last.text !== '' && !last.text.startsWith('#')) rows.push(last);
          }
          if (last.text !== '}') {
            throw new DiagramParseError(dgm('diagram.parse.unclosedItems', { name: listed[1]! }), line);
          }
        }
        span = { start: source.span.start, end: last.span.end };
        partOf.set(node[1]!, listed[1]!);
        nodes.push({
          id: node[1]!, text: '', shape: 'rect', className: node[3],
          children: [], items: readItems(rows), span,
        });
        continue;
      }

      const used = PART_USE.exec(written);
      if (used) {
        partOf.set(node[1]!, used[1]!);
        nodes.push({
          id: node[1]!, text: used[2] ?? '', shape: 'rect', className: node[3],
          children: [], items: [], span,
        });
        continue;
      }
      const shaped = readShape(written);
      if (!shaped) throw new DiagramParseError(dgm('diagram.parse.unreadableShape', { text }), line);
      nodes.push({
        id: node[1]!, text: shaped.text, shape: shaped.shape, className: node[3],
        children: [], items: [], span,
      });
      continue;
    }

    throw new DiagramParseError(dgm('diagram.parse.unreadableLine', { text }), line);
  }
}

/**
 * The rows written inside a `{ … }` after a part's name.
 *
 * Depth comes from the indent, by how the indents nest rather than by a fixed
 * number of spaces: two files that agree with themselves are both readable.
 */
function readItems(rows: readonly SourceLine[]): Item[] {
  const items: Item[] = [];
  const steps: number[] = [];
  for (const row of rows) {
    const found = ITEM.exec(row.text);
    if (!found) throw new DiagramParseError(dgm('diagram.parse.unreadableItem', { text: row.text }), row.number);
    while (steps.length > 0 && row.indent < steps[steps.length - 1]!) steps.pop();
    if (steps.length === 0 || row.indent > steps[steps.length - 1]!) steps.push(row.indent);
    const written = found[2]!.trim();
    const picked = written.endsWith('*');
    items.push({
      text: (picked ? written.slice(0, -1) : written).trim(),
      depth: steps.length - 1,
      closed: found[1] === '+',
      picked,
    });
  }
  return items;
}

function readShape(text: string): { text: string; shape: ShapeKind } | undefined {
  const named = readNamed(text);
  if (named) return named;
  for (const { open, close, shape } of SHAPES) {
    if (text.startsWith(open) && text.endsWith(close) && text.length >= open.length + close.length) {
      return { text: text.slice(open.length, text.length - close.length).trim(), shape };
    }
  }
  return undefined;
}

function parseCallouts(body: readonly SourceLine[], out: Callout[]): void {
  body.forEach(source => {
    const text = source.text;
    if (text === '' || text.startsWith('#')) return;
    const m = CALLOUT.exec(text);
    if (!m) throw new DiagramParseError(dgm('diagram.parse.unreadableCallout', { text }), source.number);
    out.push({
      marker: m[1]!,
      x: Number(m[2]), y: Number(m[3]),
      targetX: Number(m[4]), targetY: Number(m[5]),
      text: m[6] ?? '',
      span: source.span,
    });
  });
}

/**
 * `grid form (cols: 120, 1fr; gap: 8 12) {` — a container and how it arranges.
 *
 * The settings are optional: a container with none is an even share of the
 * room, which is what a form of labels and fields wants.
 */
const CONTAINER = /^(stack|grid|tabs)\s+([A-Za-z0-9_぀-鿿]+)\s*(?:\(([^)]*)\))?\s*\{\s*(.*)$/;
const DEFAULT_GAP = 12;
const DEFAULT_PAD = 16;

function parseLayout(
  body: readonly SourceLine[], out: Map<string, Placement>, bends: Map<string, Bend>,
  containers: Map<string, Container>, sizes: Map<string, Sizing>,
  setRoute: (route: { value: LineRoute; span: ByteSpan }) => void = () => {},
): void {
  for (let i = 0; i < body.length; i++) {
    const source = body[i]!;
    const text = source.text;
    const all = ROUTE_ALL.exec(text);
    if (all) { setRoute({ value: all[1] as LineRoute, span: source.span }); continue; }
    const one = ROUTE_LINE.exec(text);
    if (one) {
      bends.set(`${one[1]}->${one[2]}`, { points: [], route: one[3] as LineRoute, span: source.span });
      continue;
    }
    if (text === '' || text.startsWith('#')) continue;
    refuseHyphens(text, source.number);

    const container = CONTAINER.exec(text);
    if (container) {
      // A container may be written on one line or spread over several; the
      // rows of a grid are its lines, so the written shape is the shape drawn.
      const rows: string[] = [];
      let last = source;
      const tail = container[4]!;
      if (tail.includes('}')) rows.push(tail.slice(0, tail.indexOf('}')));
      else {
        while (++i < body.length) {
          last = body[i]!;
          if (last.text === '}') break;
          if (last.text !== '' && !last.text.startsWith('#')) rows.push(last.text);
        }
        if (last.text !== '}') {
          throw new DiagramParseError(dgm('diagram.parse.unclosed', { kind: container[1]! }), source.number);
        }
      }
      for (const row of rows) for (const cell of row.split(';')) refuseHyphen(cell, source.number);
      const one = readContainer(container, rows, source.number);
      containers.set(one.id, { ...one, span: { start: source.span.start, end: last.span.end } });
      continue;
    }

    const bend = BEND.exec(text);
    if (bend) {
      const points: Point[] = [];
      POINT.lastIndex = 0;
      for (let found = POINT.exec(bend[3]!); found; found = POINT.exec(bend[3]!)) {
        points.push({ x: Number(found[1]), y: Number(found[2]) });
      }
      if (points.length === 0) {
        throw new DiagramParseError(dgm('diagram.parse.unreadableBend', { text }), source.number);
      }
      bends.set(`${bend[1]}->${bend[2]}`, { points, span: source.span });
      continue;
    }

    const sized = SIZING.exec(text);
    if (sized) {
      sizes.set(sized[1]!, { width: Number(sized[2]), height: Number(sized[3]), span: source.span });
      continue;
    }

    const m = PLACEMENT.exec(text);
    if (!m) throw new DiagramParseError(dgm('diagram.parse.unreadablePlacement', { text }), source.number);
    out.set(m[1]!, {
      x: Number(m[2]), y: Number(m[3]),
      width: m[4] ? Number(m[4]) : undefined,
      height: m[5] ? Number(m[5]) : undefined,
      z: m[6] ? Number(m[6]) : undefined,
      ...(m[7] ? { locked: true } : {}),
      span: source.span,
    });
  }
}

/** The settings in the brackets, and the cells in the braces. */
function readContainer(
  found: RegExpExecArray, rows: readonly string[], line: number,
): Omit<Container, 'span'> {
  const kind = found[1] as 'stack' | 'grid' | 'tabs';
  const id = found[2]!;
  let flow: 'down' | 'right' = 'down';
  let cols: string[] = [];
  let names: (string | undefined)[] = [];
  let gap = { x: DEFAULT_GAP, y: DEFAULT_GAP };
  // A tab control is a frame around pages, not a padded box: its pages bring
  // their own padding, the way they do in every toolkit.
  let pad = kind === 'tabs' ? 0 : DEFAULT_PAD;
  let scroll: Container['scroll'] = 'none';
  let show: string | undefined;
  let head = kind === 'grid' ? DEFAULT_HEAD : 0;
  let foot = 0;

  for (const setting of (found[3] ?? '').split(';')) {
    const written = setting.trim();
    if (written === '') continue;
    if (written === 'down' || written === 'right') { flow = written; continue; }
    // `scroll` on its own runs the way the container does; a tabbed area or a
    // grid has no flow of its own, so there it means down the page.
    if (written === 'scroll') { scroll = kind === 'stack' ? flow : 'down'; continue; }
    const kv = /^([\w-]+)\s*:\s*(.+?)$/.exec(written);
    // A misspelt setting is refused rather than ignored: a gap nobody applied
    // is a drawing that silently disagrees with its own file.
    if (!kv) throw new DiagramParseError(dgm('diagram.parse.unreadableContainerSetting', { text: written }), line);
    const value = kv[2]!.trim();
    if (kv[1] === 'cols') {
      const columns = value.split(',').map(one => one.trim()).filter(one => one !== '')
        .map(one => readColumn(one, written, line));
      cols = columns.map(one => one.width);
      names = columns.map(one => one.name);
    }
    else if (kv[1] === 'pad') pad = Number(value);
    else if (kv[1] === 'show') show = value;
    else if (kv[1] === 'head' || kv[1] === 'foot') {
      if (!/^\d+$/.test(value)) throw new DiagramParseError(dgm('diagram.parse.rowCount', { text: written }), line);
      if (kv[1] === 'head') head = Number(value); else foot = Number(value);
    }
    else if (kv[1] === 'scroll') {
      if (value !== 'down' && value !== 'right' && value !== 'both') {
        throw new DiagramParseError(dgm('diagram.parse.scrollDirection', { value }), line);
      }
      scroll = value;
    }
    else if (kv[1] === 'gap') {
      // `gap: 8 12` is the rows then the columns, as CSS writes it.
      const two = value.split(/\s+/).map(Number);
      gap = { y: two[0] ?? DEFAULT_GAP, x: two[1] ?? two[0] ?? DEFAULT_GAP };
    } else throw new DiagramParseError(dgm('diagram.parse.unreadableContainerSetting', { text: written }), line);
  }

  const cells = rows
    .map(row => row.split(';').map(cell => cell.trim()).filter(cell => cell !== ''))
    .filter(row => row.length > 0);
  if (cells.length === 0) throw new DiagramParseError(dgm('diagram.parse.emptyContainer', { id }), line);

  // A stack is a grid of one column — or, laid across, one row. Saying it this
  // way means one arrangement to compute rather than two.
  if (kind === 'stack') {
    const members = cells.flat();
    return {
      id, kind, flow, gap, pad, scroll, show, names: [], head: 0, foot: 0,
      cols: flow === 'down' ? ['1fr'] : members.map(() => 'auto'),
      cells: flow === 'down' ? members.map(one => [one]) : [members],
    };
  }
  // The pages of a tab control are a list, like a stack's members: they are
  // side by side in the strip and one at a time underneath it.
  if (kind === 'tabs') {
    const pages = cells.flat();
    return { id, kind, flow, gap, pad, scroll, show, names: [], head: 0, foot: 0, cols: ['1fr'], cells: [pages] };
  }
  return { id, kind, flow, gap, pad, scroll, show, cols, names, head, foot, cells };
}

/** A grid has one heading row unless it says otherwise. */
const DEFAULT_HEAD = 1;
/** What a column's width is written as: units, a share, or as wide as it needs. */
const COLUMN_WIDTH = /^(\d+(\.\d+)?|\d*(\.\d+)?fr|auto)$/;
const COLUMN_NAME = new RegExp(`^[${ID_CHARS}]+$`);

/**
 * One entry of `cols:` — a width, a name and a width (`pick 40`), or a name
 * alone, which takes a share of the room as an unnamed `1fr` would.
 */
function readColumn(text: string, setting: string, line: number): { name: string | undefined; width: string } {
  const words = text.split(/\s+/);
  if (words.length === 1 && COLUMN_WIDTH.test(words[0]!)) return { name: undefined, width: words[0]! };
  const [name, width = '1fr'] = words;
  if (words.length > 2 || !COLUMN_NAME.test(name!) || COLUMN_WIDTH.test(name!) || !COLUMN_WIDTH.test(width)) {
    throw new DiagramParseError(dgm('diagram.parse.unreadableColumn', { text, setting }), line);
  }
  return { name, width };
}

function parseStyle(
  body: readonly SourceLine[], out: Map<string, ReadonlyMap<string, string>>,
  spans: Map<string, ByteSpan>,
): string | undefined {
  let theme: string | undefined;
  for (const source of body) {
    const text = source.text;
    if (text === '' || text.startsWith('#')) continue;
    const themeDecl = /^theme\s*:\s*(\S+)\s*$/.exec(text);
    if (themeDecl) { theme = themeDecl[1]!; continue; }
    // A rule for an id written with a hyphen is refused rather than ignored: the
    // look it asks for would silently never apply.
    refuseHyphen(new RegExp(`^([${ID_CHARS}-]+)\\s*\\{`).exec(text)?.[1], source.number);
    // A note's quoted words may hold a comma or a brace: they are its own.
    const rule = STYLE_RULE_LINE.exec(text);
    if (!rule) continue;
    const declarations = new Map<string, string>();
    for (const part of splitDeclarations(rule[2]!)) {
      const kv = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(part);
      if (kv) declarations.set(kv[1]!, kv[2]!);
    }
    out.set(rule[1]!, declarations);
    spans.set(rule[1]!, source.span);
  }
  return theme;
}
