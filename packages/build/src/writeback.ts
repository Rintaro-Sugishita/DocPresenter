// A deck that came back, written into the drawings it came from.
//
// PowerPoint is the second editor for these drawings. Someone receives a deck,
// moves a box, retypes a label, adds a shape, draws or reconnects a line, and
// sends it back — and the point of putting node ids into the slides is that
// those edits can be written into the `.dgm` as the same byte-range changes
// the canvas would have made.
//
// What cannot be read back is not guessed at. A shape nobody recognises, a
// label whose formatting was flattened, a line left hanging in the air, a
// drawing whose slide lost its name: each is reported. Silently dropping an
// edit someone made by hand is the worst thing this could do.

import {
  applyEdit, replaceBytes, spanInFile, toLf, type Edit,
} from '@docpresenter/base';
import {
  addNode, connectNodes, disconnectNodes, groupNodes, layOutDiagram, lineText, nextShapeId, noteOf, noteValue, parseDiagram,
  parseLabel, pinNodes, reconnect, removeNodes, setEdgeLabel, setNodeStyle, setNodeText, withParts,
  type DiagramFile, type LaidOutDiagram, type Pin,
} from '@docpresenter/diagram';
import { joinPath } from '@docpresenter/markdown';
import { drawingOf, readDrawings, shapeKindOf, type ReadDrawing, type ReadShape } from '@docpresenter/pptx';
import { DEFAULT_LOCALE, describeError, type Locale } from '@docpresenter/base';
import { said, type BuildMessage } from './messages.js';
import { writeBackTables } from './writeback-tables.js';
import { writeBackText } from './writeback-text.js';
import type { BuildDiagnostic, Workspace } from './workspace.js';

export interface WriteBack {
  /** The file this concerns: a `.dgm`, a `.table` or a document. */
  readonly path: string;
  readonly source: string;
  /** What the file becomes. Identical to `source` when nothing changed. */
  readonly text: string;
  readonly changes: readonly string[];
}

export interface WriteBackResult {
  readonly files: readonly WriteBack[];
  readonly diagnostics: readonly BuildDiagnostic[];
}

/** How far a shape has to move before it counts as moved, in drawing pixels. */
const MOVED = 2;

export function writeBack(pptx: Uint8Array, workspace: Workspace, locale: Locale = DEFAULT_LOCALE): WriteBackResult {
  const read = readDrawings(pptx, locale);
  const diagnostics: BuildDiagnostic[] = read.diagnostics.map(message => ({
    severity: 'warning', message, path: '',
  }));
  const files: WriteBack[] = [];
  for (const drawing of read.drawings) {
    if (drawing.source === '') continue;
    const back = drawingBack(drawing, workspace, locale, diagnostics);
    if (back) files.push(back);
  }
  files.push(...writeBackTables(read.tables, workspace, locale, diagnostics));
  files.push(...writeBackText(read.texts, workspace, locale, diagnostics));
  return { files, diagnostics };
}

/** One drawing's slide, written into its `.dgm`. */
function drawingBack(
  drawing: ReadDrawing, workspace: Workspace, locale: Locale, diagnostics: BuildDiagnostic[],
): WriteBack | undefined {
  const path = drawing.source;
  const warn = (id: BuildMessage, params?: Record<string, string | number>): void => {
    diagnostics.push({ severity: 'warning', path, ...said(locale, id, params) });
  };
  const source = workspace.read(path);
  if (source === undefined) {
    diagnostics.push({ severity: 'error', path, ...said(locale, 'build.writeback.missing') });
    return undefined;
  }

  // Measured on the LF text, like every other range the build speaks
  // (asLf), and each edit restated for the file as it is: a CRLF file stays
  // CRLF, and nothing outside the edit changes.
  const measured = toLf(source);
  let file: DiagramFile;
  try {
    file = parseDiagram(measured);
  } catch (error) {
    diagnostics.push({ severity: 'error', path, ...said(locale, 'build.unreadable', { message: describeError(error, locale) }) });
    return undefined;
  }

  // Where the slide drew each shape, and which shapes and lines it drew: the
  // file the deck was built from. Taken before anything is written back — a
  // shorter label lays out narrower and shifts its neighbours, and comparing
  // the slide with *that* would pin every shape the author never touched.
  const drawn = layOutDiagram(file);
  const written = drawingOf(withParts(file, used => {
    const text = workspace.read(joinPath(path, used));
    return text === undefined ? undefined : toLf(text);
  }));
  const isNode = (id: string): boolean => file.nodes.some(one => one.id === id);
  const nodeOfNote = (id: string): string | undefined =>
    id.endsWith('-note') && !isNode(id) && isNode(id.slice(0, -'-note'.length)) ? id.slice(0, -'-note'.length) : undefined;
  const drawnShapes = written.shapes.map(one => one.id).filter(isNode);

  let text = measured;
  let out = source;
  const changes: string[] = [];
  const apply = (edit: Edit): void => {
    const there = spanInFile(out, edit);
    out = replaceBytes(out, there.span.start, there.span.end, there.text);
    text = applyEdit(text, edit);
    file = parseDiagram(text);
  };
  /** An edit that may be refused — a lane that still holds shapes — said rather than thrown. */
  const tryApply = (make: () => Edit, change: string): boolean => {
    try {
      apply(make());
      changes.push(change);
      return true;
    } catch (error) {
      warn('build.writeback.refused', { message: describeError(error, locale) });
      return false;
    }
  };
  const say = (id: BuildMessage, params?: Record<string, string | number>): string => said(locale, id, params).message;
  const list = (ids: readonly string[]): string => ids.join(locale === 'ja' ? '・' : ', ');

  // A gauge is drawn on a slide as three shapes; its ground and its filled
  // part go with the gauge and are not shapes someone added.
  const partOfGauge = (id: string): boolean => {
    const found = /^(.+)-(ground|level)$/.exec(id);
    return !!found && !isNode(id) && file.nodes.some(one => one.id === found[1] && one.shape === 'gauge');
  };
  const ours = drawing.shapes.filter(shape => isNode(shape.id));
  const notes = drawing.shapes.filter(shape => nodeOfNote(shape.id) !== undefined);
  const added = drawing.shapes.filter(shape => !isNode(shape.id) && nodeOfNote(shape.id) === undefined && !partOfGauge(shape.id));

  // Text first: a label is written by its own line, and moving a shape
  // rewrites a line in the layout block, so the two never collide — but the
  // file is re-read between them so every byte range stays true.
  for (const shape of ours) {
    const node = file.nodes.find(one => one.id === shape.id)!;
    if (node.shape === 'group') continue;        // a group's label is its own
    // A slide's text holds its lines run together, so a `\n` the label
    // broke at is not a change.
    const shown = lineText(parseLabel(node.text)).replace(/\n/g, '');
    if (shape.text === shown || shape.text === '') continue;
    if (shown !== node.text) warn('build.writeback.formatted', { id: shape.id, from: node.text, to: shape.text });
    apply(setNodeText(file, shape.id, shape.text, text));
    changes.push(say('build.writeback.text', { id: shape.id, text: shape.text }));
  }

  // A note's balloon retyped: the note in the shape's style rule.
  for (const shape of notes) {
    const id = nodeOfNote(shape.id)!;
    const was = noteOf(file.style.get(id));
    if (was === undefined || was.replace(/\\n/g, '') === shape.text || shape.text === '') continue;
    apply(setNodeStyle(file, text, id, { note: noteValue(shape.text) }));
    changes.push(say('build.writeback.note', { id, text: shape.text }));
  }

  // A line's label retyped, or its box taken away. Written before the lines
  // are reconnected: the label is found by the ends it was written with.
  const labelled = new Map(drawing.edgeLabels.map(label => [`${label.from}->${label.to}`, label.text]));
  for (const connector of written.connectors) {
    const between = connector.between;
    if (!between) continue;
    const edge = file.edges.find(one => one.from === between.from && one.to === between.to);
    if (!edge) continue;
    const was = edge.label === undefined ? '' : lineText(parseLabel(edge.label)).replace(/\n/g, '');
    const key = `${between.from}->${between.to}`;
    let now = labelled.get(key);
    // A label box gone while its line is still there: the label was taken off.
    if (now === undefined) {
      if (edge.label === undefined || !drawing.namedLines) continue;
      if (!drawing.connectors.some(one => one.edge?.from === between.from && one.edge.to === between.to)) continue;
      now = '';
    }
    if (now === was) continue;
    if (edge.label !== undefined && was !== edge.label) {
      warn('build.writeback.formatted', { id: `${between.from} → ${between.to}`, from: edge.label, to: now });
    }
    apply(setEdgeLabel(file, text, between.from, between.to, now));
    changes.push(say(now === '' ? 'build.writeback.edgeLabelGone' : 'build.writeback.edgeLabel',
      { from: between.from, to: between.to, text: now }));
  }

  // A slide holds the drawing as it was laid out, which is not where the
  // file says things are: a computed layout has no coordinates at all, and
  // even a pinned one is shifted to sit on the canvas. So a shape is compared
  // with where it was drawn, and only what moved becomes a pin — pinning
  // everything would turn a computed drawing into a hand-placed one, which
  // is the opposite of what the layout layer is for.
  const pins = movedPins(ours, file, drawn);
  if (pins.size > 0) {
    apply(pinNodes(file, text, pins));
    changes.push(say('build.writeback.moved', { ids: list([...pins.keys()]) }));
  }

  // Shapes taken off the slide go from the file, and their lines with them.
  // Every one of them gone is not an edit anybody makes shape by shape: the
  // drawing was more likely replaced, so nothing is taken away.
  const onSlide = new Set(ours.map(shape => shape.id));
  const gone = drawnShapes.filter(id => !onSlide.has(id));
  if (gone.length > 0 && gone.length === drawnShapes.length) {
    warn('build.writeback.allGone');
  } else if (gone.length > 0) {
    tryApply(() => removeNodes(file, text, gone), say('build.writeback.removed', { ids: list(gone) }));
  }

  // Lines taken off the slide. Only a slide that names its lines can say one
  // is missing; on an older deck every line would look gone.
  if (drawing.namedLines) {
    for (const connector of written.connectors) {
      const between = connector.between;
      if (!between) continue;
      if (!file.edges.some(one => one.from === between.from && one.to === between.to)) continue;
      if (drawing.connectors.some(one => one.edge?.from === between.from && one.edge.to === between.to)) continue;
      tryApply(() => disconnectNodes(file, text, between.from, between.to),
        say('build.writeback.disconnected', { from: between.from, to: between.to }));
    }
  }

  // Shapes added in PowerPoint: a preset the notation has a shape for becomes
  // that shape, where it was put — in a swim, in the cell it was put in.
  const byNumber = new Map(ours.map(shape => [shape.number, shape.id]));
  for (const shape of added) {
    const kind = shape.preset === undefined ? undefined
      : shapeKindOf(shape.preset, { adjust: shape.adjust, flipV: shape.flipV, textBox: shape.textBox });
    if (!kind) {
      warn('build.writeback.extraShape', { id: shape.id });
      continue;
    }
    const id = nextShapeId(file, kind);
    const cell = file.grid ? cellOf(drawn, shape) : undefined;
    const at = { x: Math.round(shape.x - drawn.origin.x), y: Math.round(shape.y - drawn.origin.y) };
    if (!tryApply(() => addNode(file, text, {
      shape: kind, text: shape.text, ...(cell ? { cell } : { at }),
    }), say('build.writeback.added', { id, text: shape.text }))) continue;
    // Its size too, unless a lane places it.
    if (!cell) apply(pinNodes(file, text, new Map([[id, { ...at, width: shape.width, height: shape.height }]])));
    byNumber.set(shape.number, id);
  }

  // Shapes put in a group in PowerPoint: a group of the drawing round them.
  // Where they are was read through the group already, so a group made of
  // shapes nobody moved pins nothing; the group's frame is drawn round them,
  // as any group of the drawing is. Shapes already in a group, a drawing's
  // own group frame put in with its shapes, a swim's lanes: not regrouped.
  const groups = new Map<number, { name: string; ids: string[] }>();
  for (const shape of drawing.shapes) {
    const id = byNumber.get(shape.number);
    if (!shape.group || id === undefined) continue;
    const entry = groups.get(shape.group.number) ?? { name: shape.group.name, ids: [] };
    entry.ids.push(id);
    groups.set(shape.group.number, entry);
  }
  for (const { name, ids: grouped } of groups.values()) {
    if (file.grid) {
      warn('build.writeback.groupInSwim', { name });
      continue;
    }
    const frames = grouped.filter(one => file.nodes.find(node => node.id === one)?.shape === 'group');
    const members = grouped.filter(one => !frames.includes(one));
    // The drawing's group itself, frame and shapes together: nothing new.
    const existing = file.nodes.find(node => node.shape === 'group' && members.length > 0
      && members.every(one => node.children.includes(one)) && node.children.every(one => members.includes(one)));
    if (existing || members.length < 2) continue;
    if (frames.length > 0 || members.some(one => file.nodes.some(node => node.shape === 'group' && node.children.includes(one)))) {
      warn('build.writeback.groupNested', { name });
      continue;
    }
    tryApply(() => groupNodes(file, text, members, ''), say('build.writeback.grouped', { ids: list(members) }));
  }

  // Lines: ours reconnected to another shape, and lines drawn in PowerPoint
  // between two shapes. A line whose end is not fixed to a shape says nothing
  // about what it joins, so it is left as it was, or reported.
  for (const connector of drawing.connectors) {
    const from = connector.from === undefined ? undefined : byNumber.get(connector.from);
    const to = connector.to === undefined ? undefined : byNumber.get(connector.to);
    const edge = connector.edge;
    if (edge) {
      if (!file.edges.some(one => one.from === edge.from && one.to === edge.to)) continue;
      const ends = { from: from ?? edge.from, to: to ?? edge.to };
      if (ends.from === edge.from && ends.to === edge.to) continue;
      tryApply(() => reconnect(file, text, edge, ends),
        say('build.writeback.reconnected', { was: `${edge.from} → ${edge.to}`, now: `${ends.from} → ${ends.to}` }));
      continue;
    }
    if (from === undefined || to === undefined) {
      warn('build.writeback.looseLine', { name: connector.name });
      continue;
    }
    if (file.edges.some(one => one.from === from && one.to === to)) continue;
    tryApply(() => connectNodes(file, text, from, to), say('build.writeback.connected', { from, to }));
  }

  for (const id of drawing.unknown) warn('build.writeback.unreadable', { id });

  return { path, source, text: out, changes };
}

/** The shapes that moved or were resized, as the pins that put them where the slide has them. */
function movedPins(shapes: readonly ReadShape[], file: DiagramFile, laid: LaidOutDiagram): Map<string, Pin> {
  const pins = new Map<string, Pin>();
  for (const shape of shapes) {
    const box = laid.boxes.get(shape.id);
    if (!box) continue;
    const pin = file.layout.get(shape.id);
    const moved = Math.abs(box.x - shape.x) > MOVED || Math.abs(box.y - shape.y) > MOVED;
    const resized = Math.abs(box.width - shape.width) > MOVED
      || Math.abs(box.height - shape.height) > MOVED;
    if (!moved && !resized) continue;
    pins.set(shape.id, {
      x: Math.round(shape.x - laid.origin.x),
      y: Math.round(shape.y - laid.origin.y),
      ...(pin?.width !== undefined || resized ? { width: shape.width } : {}),
      ...(pin?.height !== undefined || resized ? { height: shape.height } : {}),
      ...(pin?.z !== undefined ? { z: pin.z } : {}),
    });
  }
  return pins;
}

/** The cell of a swim a shape's middle is in; a step past the last for one put under them all. */
function cellOf(laid: LaidOutDiagram, shape: ReadShape): { row: number; column: number } | undefined {
  const cells = laid.cells;
  if (!cells) return undefined;
  const x = shape.x + shape.width / 2;
  const y = shape.y + shape.height / 2;
  const column = cells.columns.findIndex(one => x >= one.start && x < one.end);
  if (column < 0) return undefined;
  const row = cells.rows.findIndex(one => y >= one.start && y < one.end);
  if (row >= 0) return { row, column };
  const last = cells.rows[cells.rows.length - 1];
  return !last || y >= last.end ? { row: cells.rows.length, column } : undefined;
}
