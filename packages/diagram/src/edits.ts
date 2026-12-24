// Editing a diagram's layout layer. Dragging a shape writes one pin, which is
// one line, which is one byte range: the semantics section is never touched by
// a move, so a diff of a moved shape is a diff of a coordinate and nothing
// else. Un-pinning is just as important as pinning — a layer that only ever
// grows is a layout nobody can hand back to the engine.

import {
  byteLength, described, LocalizedError, pastLineBreak, sliceBytes,
  type ByteSpan, type Edit, type Phrase,
} from '@docpresenter/base';
import { dgm } from './messages.js';
import { namedPair } from './shape-names.js';
import { isListing } from './draw/listing.js';
import { isIconPath } from './draw/stencil.js';
import { cellChanges, groupHead, isSwimGroup, laneRemoval } from './swim-edits.js';
import { containerOf, members, EMPTY_CELL } from './arrange.js';
import type { Container, DiagramFile, Edge, Item, LineRoute, Node, ShapeKind } from './model.js';

export class DiagramEditError extends LocalizedError {
  constructor(message: Phrase) {
    super(message);
    this.name = 'DiagramEditError';
  }
}

/** Where a shape sits, as the file records it. Sizes are optional as ever. */
export interface Pin {
  readonly x: number;
  readonly y: number;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly z?: number | undefined;
  /** `lock`: an editor leaves the shape where it is. */
  readonly locked?: boolean | undefined;
}

/**
 * Pins a shape where it now sits. An existing pin is rewritten in place, so the
 * line keeps the alignment the author gave it; a shape with none gains one line
 * at the end of the layout block.
 */
export function pinNode(file: DiagramFile, source: string, id: string, pin: Pin): Edit {
  return pinNodes(file, source, new Map([[id, pin]]));
}

/**
 * Pins several shapes at once — dragging a group moves everything inside it,
 * and that has to reach the file as one change. Lines that exist are rewritten
 * where they are; the rest are added together at the end of the layout block.
 */
export function pinNodes(
  file: DiagramFile, source: string, pins: ReadonlyMap<string, Pin>,
): Edit {
  if (pins.size === 0) throw new DiagramEditError(dgm('diagram.edit.nothingToMove'));
  const changes: Change[] = [];
  const added: string[] = [];
  let anyNew = false;

  for (let [id, pin] of pins) {
    if (!file.nodes.some(node => node.id === id)) {
      throw new DiagramEditError(dgm('diagram.edit.missingShape', { id }));
    }
    // A size written on its own goes onto the pin: one line says it, not two.
    const sized = file.sizes?.get(id);
    if (sized && pin.width === undefined) pin = { ...pin, width: sized.width, height: sized.height };
    const existing = file.layout.get(id);
    if (sized && !existing) {
      // The size line becomes the pin, where it stands.
      changes.push({ span: sized.span, text: formatPlacement(id, pin, undefined, idWidth(file)) });
      continue;
    }
    if (sized) changes.push(whole(source, sized.span, ''));
    if (existing) {
      const like = sliceBytes(source, existing.span.start, existing.span.end);
      // Moving a shape moves it. A size or a depth the author set stays set.
      const merged: Pin = {
        x: pin.x, y: pin.y,
        width: pin.width ?? existing.width,
        height: pin.height ?? existing.height,
        z: pin.z ?? existing.z,
        locked: pin.locked ?? existing.locked,
      };
      changes.push({ span: existing.span, text: formatPlacement(id, merged, like) });
      continue;
    }
    anyNew = true;
    added.push(formatPlacement(id, pin, undefined, idWidth(file)));
  }

  if (added.length > 0) {
    if (file.layoutBlock) {
      const { insertAt, indent } = file.layoutBlock;
      changes.push({
        span: { start: insertAt, end: insertAt },
        text: added.map(line => `\n${indent}${line}`).join(''),
      });
    } else {
      // No layout block yet: start one after everything else in the file.
      const end = byteLength(source.replace(/\s+$/, ''));
      changes.push({
        span: { start: end, end: byteLength(source) },
        text: `\n\nlayout {\n${added.map(line => `  ${line}\n`).join('')}}\n`,
      });
    }
  }
  return splice(source, changes, anyNew ? dgm('diagram.did.pin') : dgm('diagram.did.move'));
}

/**
 * Locks shapes where they are, or lets them go: `lock` at the end of each
 * one's pin. Only a pinned shape has a place to keep; the others are refused.
 */
export function setLocked(
  file: DiagramFile, source: string, ids: readonly string[], locked: boolean,
): Edit {
  const changes: Change[] = [];
  for (const id of ids) {
    const pin = file.layout.get(id);
    if (!pin) throw new DiagramEditError(dgm('diagram.edit.lockNeedsPin', { id }));
    if ((pin.locked ?? false) === locked) continue;
    const like = sliceBytes(source, pin.span.start, pin.span.end);
    changes.push({ span: pin.span, text: formatPlacement(id, { ...pin, locked }, like) });
  }
  if (changes.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  return splice(source, changes, dgm(locked ? 'diagram.did.lock' : 'diagram.did.unlock'));
}

/**
 * Brings shapes in front of everything else, or puts them behind it: a
 * depth one past the frontmost or the backmost shape of the drawing, kept on
 * each one's pin. Their order among themselves stays as it was.
 */
export function restack(
  file: DiagramFile, source: string, ids: readonly string[], to: 'front' | 'back',
  depths: ReadonlyMap<string, number>,
): Edit {
  const others = [...depths].filter(([id]) => !ids.includes(id)).map(([, z]) => z);
  if (others.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  const mine = [...ids].sort((a, b) => (depths.get(a) ?? 0) - (depths.get(b) ?? 0));
  const start = to === 'front' ? Math.max(...others) + 1 : Math.min(...others) - mine.length;
  const pins = new Map<string, Pin>();
  mine.forEach((id, index) => {
    const pin = file.layout.get(id);
    if (!pin) throw new DiagramEditError(dgm('diagram.edit.lockNeedsPin', { id }));
    pins.set(id, { x: pin.x, y: pin.y, z: start + index });
  });
  return { ...pinNodes(file, source, pins), ...described(dgm(to === 'front' ? 'diagram.did.front' : 'diagram.did.back')) };
}

/**
 * Sets how big a shape is and nothing about where it goes: `id WxH`. For a
 * shape a container holds — a pin would take it out of the container, and a
 * text box made taller in a form should stay in the form. A shape that is
 * pinned already has its size written on its pin, so that is where it goes.
 */
export function sizeNode(
  file: DiagramFile, source: string, id: string, size: { width: number; height: number },
): Edit {
  if (!file.nodes.some(node => node.id === id)) {
    throw new DiagramEditError(dgm('diagram.edit.missingShape', { id }));
  }
  const pin = file.layout.get(id);
  if (pin) return pinNode(file, source, id, { x: pin.x, y: pin.y, width: size.width, height: size.height });
  const text = `${padTo(id, idWidth(file))}${round(size.width)}x${round(size.height)}`;
  const existing = file.sizes?.get(id);
  if (existing) return splice(source, [{ span: existing.span, text }], dgm('diagram.did.resize'));
  if (file.layoutBlock) {
    const { insertAt, indent } = file.layoutBlock;
    return splice(source, [{ span: { start: insertAt, end: insertAt }, text: `\n${indent}${text}` }], dgm('diagram.did.resize'));
  }
  const end = byteLength(source.replace(/\s+$/, ''));
  return splice(source, [{ span: { start: end, end: byteLength(source) }, text: `\n\nlayout {\n  ${text}\n}\n` }],
    dgm('diagram.did.resize'));
}

/**
 * Writes the corners a connection turns through. An empty list removes the
 * line, which is how a bend is taken out again: the same gesture that made it
 * puts the connection back on a straight path.
 */
export function bendEdge(
  file: DiagramFile, source: string, from: string, to: string,
  points: readonly { readonly x: number; readonly y: number }[],
): Edit {
  if (!file.edges.some(e => e.from === from && e.to === to)) {
    throw new DiagramEditError(dgm('diagram.edit.missingLine', { from, to }));
  }
  const existing = file.bends.get(`${from}->${to}`);
  const line = `${from} -> ${to} @ `
    + points.map(p => `(${Math.round(p.x)}, ${Math.round(p.y)})`).join('; ');

  if (points.length === 0) {
    if (!existing) throw new DiagramEditError(dgm('diagram.edit.notBent', { from, to }));
    return splice(source, [whole(source, existing.span, '')], dgm('diagram.did.dropBend'));
  }
  if (existing) {
    return { span: existing.span, text: line, ...described(dgm('diagram.did.moveBend')) };
  }
  if (file.layoutBlock) {
    const { insertAt, indent } = file.layoutBlock;
    return {
      span: { start: insertAt, end: insertAt },
      text: `\n${indent}${line}`,
      ...described(dgm('diagram.did.bend')),
    };
  }
  const end = byteLength(source.replace(/\s+$/, ''));
  return {
    span: { start: end, end: byteLength(source) },
    text: `\n\nlayout {\n  ${line}\n}\n`,
    ...described(dgm('diagram.did.bend')),
  };
}

/**
 * How one line of a free drawing runs: straight, round the shapes in its way,
 * or (undefined) as the drawing says. Corners put in by hand go, since a line
 * with corners runs through them whatever it is told.
 */
export function setLineRoute(
  file: DiagramFile, source: string, from: string, to: string, route: LineRoute | undefined,
): Edit {
  if (!file.edges.some(e => e.from === from && e.to === to)) {
    throw new DiagramEditError(dgm('diagram.edit.missingLine', { from, to }));
  }
  const existing = file.bends.get(`${from}->${to}`);
  if (existing?.points.length === 0 && existing.route === route) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  const phrase = dgm('diagram.did.route');
  if (route === undefined) {
    if (!existing) throw new DiagramEditError(dgm('diagram.edit.noChange'));
    return splice(source, [whole(source, existing.span, '')], phrase);
  }
  const line = `${from} -> ${to} route: ${route}`;
  if (existing) return { span: existing.span, text: line, ...described(phrase) };
  return { ...intoLayout(file, source, line), ...described(phrase) };
}

/** How the lines of a free drawing run unless one says otherwise: `route: avoid` in its layout. */
export function setDrawingRoute(file: DiagramFile, source: string, route: LineRoute): Edit {
  const phrase = dgm('diagram.did.route');
  if ((file.route?.value ?? 'straight') === route) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  // Straight is what a drawing does when it says nothing, so saying it is a line too many.
  if (route === 'straight') return splice(source, [whole(source, file.route!.span, '')], phrase);
  if (file.route) return { span: file.route.span, text: `route: ${route}`, ...described(phrase) };
  return { ...intoLayout(file, source, `route: ${route}`), ...described(phrase) };
}

/** A line added at the end of the layout section, or the section made for it. */
function intoLayout(file: DiagramFile, source: string, line: string): Omit<Edit, 'description'> {
  if (file.layoutBlock) {
    const { insertAt, indent } = file.layoutBlock;
    return { span: { start: insertAt, end: insertAt }, text: `\n${indent}${line}` };
  }
  const end = byteLength(source.replace(/\s+$/, ''));
  return { span: { start: end, end: byteLength(source) }, text: `\n\nlayout {\n  ${line}\n}\n` };
}

/** Everything a group holds, including what the groups inside it hold. */
export function groupMembers(file: DiagramFile, id: string): string[] {
  const seen = new Set<string>();
  const walk = (name: string): void => {
    const node = file.nodes.find(n => n.id === name);
    for (const child of node?.children ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      walk(child);
    }
  };
  walk(id);
  return [...seen];
}

/**
 * Hands a shape back to the layout engine by removing its line. Only a diagram
 * that has an engine can take it back: in a freely placed drawing the pin is
 * the only thing that says where the shape is, so removing it would leave the
 * shape with nowhere to be. A group is the exception in any mode — its box is
 * computed from what it contains.
 */
export function unpinNode(file: DiagramFile, source: string, id: string): Edit {
  const existing = file.layout.get(id);
  if (!existing) throw new DiagramEditError(dgm('diagram.edit.alreadyAuto', { id }));
  if (!canUnpin(file, id)) {
    throw new DiagramEditError(dgm('diagram.edit.freeNeedsPin', { id }));
  }
  // The span starts after the indent, so take the indent with it: leaving it
  // behind would push the next line sideways.
  const before = sliceBytes(source, 0, existing.span.start);
  const indent = /[ \t]*$/.exec(before)?.[0] ?? '';
  return {
    span: {
      start: existing.span.start - indent.length,
      end: pastLineBreak(source, existing.span.end),
    },
    text: '',
    ...described(dgm('diagram.did.unpin')),
  };
}

/** Whether a shape has somewhere to go once its pin is gone. */
export function canUnpin(file: DiagramFile, id: string): boolean {
  if (!file.layout.has(id)) return false;
  const node = file.nodes.find(n => n.id === id);
  // A shape a container holds has somewhere to go back to, even in a drawing
  // placed by hand: the container will put it where it belongs.
  return file.mode === 'flow' || node?.shape === 'group' || containerOf(file).has(id);
}

/** Where a callout's marker sits and what it points at, in image pixels. */
export interface CalloutAt {
  readonly x: number;
  readonly y: number;
  readonly targetX: number;
  readonly targetY: number;
}

/** Moves one callout. The wording is not touched, only the two points. */
export function moveCallout(
  file: DiagramFile, source: string, marker: string, to: CalloutAt,
): Edit {
  const callout = file.callouts.find(c => c.marker === marker);
  if (!callout) throw new DiagramEditError(dgm('diagram.edit.missingCallout', { marker }));
  const like = sliceBytes(source, callout.span.start, callout.span.end);
  const text = `${padTo(marker, markerWidth(file))}@ (${round(to.x)}, ${round(to.y)})`
    + ` -> (${round(to.targetX)}, ${round(to.targetY)})`
    + (callout.text === '' ? '' : `  "${callout.text}"`);
  return {
    span: callout.span,
    text: keepColumns(text, like),
    ...described(dgm('diagram.did.moveCallout')),
  };
}

/**
 * One pin as a line. `like` is the line being replaced: its spacing is copied
 * so that a hand-aligned layout block stays aligned after a drag.
 */
export function formatPlacement(
  id: string, pin: Pin, like?: string, idWidth?: number,
): string {
  const size = pin.width !== undefined && pin.height !== undefined
    ? ` ${round(pin.width)}x${round(pin.height)}` : '';
  const z = pin.z !== undefined ? `  z:${pin.z}` : '';
  const lock = pin.locked ? '  lock' : '';
  const text = `${padTo(id, idWidth ?? id.length + 1)}@ (${round(pin.x)}, ${round(pin.y)})${size}${z}${lock}`;
  return like === undefined ? text : keepColumns(text, like);
}

/**
 * Rewrites the new line with the old one's columns: the name is padded to the
 * same width and each number is right-aligned in the field it had. Only spacing
 * is taken from the old line, never a value.
 */
function keepColumns(text: string, like: string): string {
  const name = /^(\S+\s*)(?=@)/.exec(like)?.[1];
  let out = name === undefined ? text : text.replace(/^\S+\s*(?=@)/, m => padTo(m.trim(), name.length));

  const fields = numberFields(like);
  if (fields.length === 0) return out;
  const original = out;
  let index = 0;
  // The generated line already carries one space after each comma, so the
  // whole space-and-number run is what gets widened to the old field.
  return original.replace(/(\s*)(-?\d+)/g, (whole, spaces: string, _number: string, offset: number) => {
    if (!inColumn(original, offset + spaces.length)) return whole;
    const field = fields[index++];
    if (field === undefined || whole.length >= field) return whole;
    return ' '.repeat(field - whole.length) + whole;
  });
}

/** The width each number occupies in a line, counting the spaces before it. */
function numberFields(like: string): readonly number[] {
  return [...like.matchAll(/(\s*)(-?\d+)/g)]
    .filter(m => inColumn(like, m.index + m[1]!.length))
    .map(m => m[1]!.length + m[2]!.length);
}

/**
 * True when a number stands in a column of its own. The height in `380x330` and
 * the depth in `z:-1` follow something else, so padding them would only push
 * the line about.
 */
function inColumn(line: string, at: number): boolean {
  return !/[A-Za-z:]$/.test(line.slice(0, at));
}

/** The width the names occupy in the layout block, so a new line lines up. */
function width(file: DiagramFile): number {
  let widest = 0;
  for (const id of file.layout.keys()) widest = Math.max(widest, id.length);
  return widest + 1;
}

function markerWidth(file: DiagramFile): number {
  let widest = 0;
  for (const callout of file.callouts) widest = Math.max(widest, callout.marker.length);
  return widest + 1;
}

function padTo(text: string, width: number): string {
  return text + ' '.repeat(Math.max(1, width - text.length));
}

/** Coordinates are whole numbers. Nobody drags a shape by half a pixel. */
function round(value: number): number {
  return Math.round(value);
}

// --- 図形の追加・削除・書き換え ------------------------------------------
//
// These touch the semantics layer, which is the part a human writes. So the
// rules are stricter than for a move: the line keeps the notation the author
// would have typed, and nothing else in the file is rewritten to suit it.

/** The brackets that say what a shape is, as the parser reads them back. */
const BRACKETS: Readonly<Record<ShapeKind, readonly [string, string]>> = {
  rect: ['[', ']'],
  'round-rect': ['(', ')'],
  stadium: ['([', '])'],
  cylinder: ['[(', ')]'],
  ellipse: ['((', '))'],
  diamond: ['{', '}'],
  note: ['>', ']'],
  text: ['"', '"'],
  group: ['[', ']'],
  parallelogram: ['[/', '/]'],
  hexagon: ['{{', '}}'],
  trapezoid: ['[/', '\\]'],
  manual: ['[\\', '/]'],
  subroutine: ['[[', ']]'],
  // No bracket pair: written by name (shape-names.ts).
  document: namedPair('document')!,
  documents: namedPair('documents')!,
  gauge: namedPair('gauge')!,
  'loop-start': namedPair('loop-start')!,
  'loop-end': namedPair('loop-end')!,
  'manual-input': namedPair('manual-input')!,
  display: namedPair('display')!,
  'off-page': namedPair('off-page')!,
  annotation: namedPair('annotation')!,
  parallel: namedPair('parallel')!,
  delay: namedPair('delay')!,
  collate: namedPair('collate')!,
  extract: namedPair('extract')!,
  merge: namedPair('merge')!,
  sort: namedPair('sort')!,
  // A line is written as the connector it is drawn like, and has nothing to
  // put between a pair: the text it would hold is never drawn.
  line: ['--', ''],
};

/** What a new shape of each kind is called, before anyone renames it. */
const BASE: Readonly<Record<ShapeKind, string>> = {
  rect: 'box', 'round-rect': 'box', stadium: 'pill', cylinder: 'store',
  ellipse: 'oval', diamond: 'branch', note: 'note', text: 'label', group: 'group',
  parallelogram: 'io', hexagon: 'prep', trapezoid: 'trap', manual: 'manual',
  'loop-start': 'loop', 'loop-end': 'loopEnd',
  'manual-input': 'input', display: 'display', 'off-page': 'page', annotation: 'comment', parallel: 'parallel',
  delay: 'delay', collate: 'collate', extract: 'extract', merge: 'merge', sort: 'sort',
  subroutine: 'sub', document: 'doc', documents: 'docs', gauge: 'gauge',
  line: 'rule',
};

/**
 * Parts are named for what they are, not for the shape that carries them: a
 * check box put on a screen is `checkbox1`, a router `router1`. `part` is left
 * for a name with nothing in it to go by.
 */
const PART_BASE = 'part';

/**
 * What a shape written as a part or a picture is called before anyone renames
 * it: the part's name, or the picture's own name without its folder and
 * extension, written in the characters of an id — `ui/check-on` is `checkOn`.
 */
export function partIdBase(name: string | undefined): string {
  if (name === undefined) return PART_BASE;
  const last = name.split('/').filter(Boolean).pop() ?? '';
  const bare = last.replace(/\.(svg|png|jpe?g|gif|webp)$/i, '')
    .replace(/[-\s.]+([A-Za-z0-9])/g, (_, next: string) => next.toUpperCase())
    .replace(/[^A-Za-z0-9_぀-鿿]/g, '')
    .replace(/\d+$/, '');
  return bare === '' || /^\d/.test(bare) ? PART_BASE : bare;
}

export interface NewShape {
  readonly shape: ShapeKind;
  readonly text: string;
  /** Where to pin it. A freely placed drawing needs one; a flow does not. */
  readonly at?: { readonly x: number; readonly y: number } | undefined;
  /**
   * A picture to draw instead of an outline — a part from the library, or a
   * path to an image file. It is a look, so it goes in the style section.
   */
  readonly icon?: string | undefined;
  /** The size to give it, where its own would not do: a picture as large as it is. */
  readonly size?: { readonly width: number; readonly height: number } | undefined;
  /**
   * A part of the library to write it as — `idBox textbox:"…"`.
   *
   * Not the same thing as an icon: a part says the shape, the look and the
   * size in one word the library owns, so nothing of it is written here.
   */
  readonly part?: string | undefined;
  /**
   * The container to put it in, instead of a pin: the arrangement decides
   * where it goes, the way it decides for everything else already in there.
   */
  readonly into?: { readonly container: string; readonly after?: string | undefined } | undefined;
  /** In a swim, the cell of its table it is written in (`row` one past the last adds a row). */
  readonly cell?: { readonly row: number; readonly column: number } | undefined;
}

/**
 * Adds a shape: one line in the semantics section, and — when the drawing
 * places by hand — one line in the layout section, since there is no engine to
 * decide where it goes. Both land in the same edit, so one gesture is one
 * change however many lines it took.
 */
/** The name a new zone gets: `zone1`, `zone2`, … */
export function nextZoneId(file: DiagramFile): string {
  const taken = new Set(file.nodes.map(node => node.id));
  for (let n = 1; ; n++) if (!taken.has(`zone${n}`)) return `zone${n}`;
}

/**
 * A zone: a named frame round part of a network — a LAN, a DMZ, a cloud's
 * network. It is a group that holds nothing yet, pinned where it is put and
 * drawn behind what is placed on it, its name in its corner. What goes inside
 * is put there by hand, as everything is in a free drawing.
 */
export function addZone(
  file: DiagramFile, source: string, at: { x: number; y: number }, label: string,
  size: { width: number; height: number } = { width: 320, height: 200 },
): Edit {
  if (!file.body) throw new DiagramEditError(dgm('diagram.edit.noBody'));
  const id = nextZoneId(file);
  const changes: Change[] = [{
    span: { start: file.body.insertAt, end: file.body.insertAt },
    text: `\n${file.body.indent}group ${id} "${label.replace(/"/g, '')}" {\n${file.body.indent}}`,
  }];
  const line = formatPlacement(id, { ...at, ...size }, undefined, idWidth(file));
  if (file.layoutBlock) {
    changes.push({
      span: { start: file.layoutBlock.insertAt, end: file.layoutBlock.insertAt },
      text: `\n${file.layoutBlock.indent}${line}`,
    });
  } else {
    const end = byteLength(source.replace(/\s+$/, ''));
    changes.push({ span: { start: end, end: byteLength(source) }, text: `\n\nlayout {\n  ${line}\n}\n` });
  }
  return splice(source, changes, dgm('diagram.did.addZone'));
}

export function addNode(file: DiagramFile, source: string, shape: NewShape): Edit {
  if (!file.body) throw new DiagramEditError(dgm('diagram.edit.noBody'));
  const named = shape.part !== undefined;
  const id = nextShapeId(file, shape.icon === undefined && !named ? shape.shape : 'part', shape.part ?? shape.icon);
  const [open, close] = BRACKETS[shape.shape];
  // A line has nowhere to keep words, so it is written with none — whatever
  // placeholder the caller hands every other shape.
  const text = shape.shape === 'line' ? '' : shape.text;
  const written = named
    ? `${shape.part}:${text === '' ? '' : `"${text}"`}`
    : `${open}${text}${close}`;
  // In a swim it is written in its cell; anywhere else on a line of its own.
  const changes: Change[] = shape.cell && file.grid
    ? cellChanges(file, source, shape.cell, `${id} ${written}`)
    : [{
      span: { start: file.body.insertAt, end: file.body.insertAt },
      text: `\n${file.body.indent}${id} ${written}`,
    }];
  // Sections the file does not have yet are written once, after everything
  // else: two separate appends would both claim the end of the file.
  const tail: string[] = [];

  // Into an arrangement, or at a coordinate — never both: a pin would win
  // over the container that was just asked to place it.
  if (shape.into) {
    const container = file.containers.get(shape.into.container);
    if (!container) throw new DiagramEditError(dgm('diagram.edit.missingContainer', { id: shape.into.container }));
    changes.push({
      span: container.span,
      text: containerText(container,
        sliceBytes(source, container.span.start, container.span.end),
        joined(container, id, shape.into.after), file.layoutBlock?.indent),
    });
  }
  const placed = shape.into ? undefined : shape.at;
  if (placed || shape.size) {
    const line = placed
      ? formatPlacement(id, { ...placed, ...shape.size }, undefined, idWidth(file))
      : `${padTo(id, idWidth(file))}${round(shape.size!.width)}x${round(shape.size!.height)}`;
    if (file.layoutBlock) {
      changes.push({
        span: { start: file.layoutBlock.insertAt, end: file.layoutBlock.insertAt },
        text: `\n${file.layoutBlock.indent}${line}`,
      });
    } else {
      tail.push(`layout {\n  ${line}\n}`);
    }
  }

  if (shape.icon !== undefined) {
    const line = `${id} { icon: ${shape.icon} }`;
    if (file.styleBlock) {
      changes.push({
        span: { start: file.styleBlock.insertAt, end: file.styleBlock.insertAt },
        text: `\n${file.styleBlock.indent}${line}`,
      });
    } else {
      tail.push(`style {\n  ${line}\n}`);
    }
  }

  if (tail.length > 0) {
    const end = byteLength(source.replace(/\s+$/, ''));
    changes.push({
      span: { start: end, end: byteLength(source) },
      text: `\n\n${tail.join('\n\n')}\n`,
    });
  }
  return splice(source, changes,
    shape.icon !== undefined && isIconPath(shape.icon) ? dgm('diagram.did.addPicture')
      : shape.icon === undefined && !named ? dgm('diagram.did.addShape') : dgm('diagram.did.addPart'));
}

/** Removes several shapes as one change. */
export function removeNodes(file: DiagramFile, source: string, ids: readonly string[]): Edit {
  if (ids.length === 0) throw new DiagramEditError(dgm('diagram.edit.nothingToDelete'));
  return splice(
    source, removalOf(file, source, ids),
    ids.length === 1 ? dgm('diagram.did.deleteShape') : dgm('diagram.did.deleteShapes'),
  );
}

/**
 * Makes a group of the shapes given. A group is a line in the semantics layer
 * like any other shape, holding the names of what it contains — so grouping
 * adds one line and moves nothing.
 */
export function groupNodes(
  file: DiagramFile, source: string, ids: readonly string[], text: string,
): Edit {
  if (!file.body) throw new DiagramEditError(dgm('diagram.edit.noBody'));
  if (ids.length < 2) throw new DiagramEditError(dgm('diagram.edit.pickTwo'));
  for (const id of ids) find(file, id);
  const id = nextShapeId(file, 'group');
  return splice(source, [{
    span: { start: file.body.insertAt, end: file.body.insertAt },
    text: `\n${file.body.indent}${groupText({ id, text, shape: 'group', className: undefined, children: [], items: [], span: { start: 0, end: 0 } }, ids, file.body.indent)}`,
  }], dgm('diagram.did.group'));
}

/**
 * The group that names this shape among what it holds, if any. A lane is not
 * counted: which lane a shape is in is a different question, and a block lane
 * holds its shapes by where their lines are, not by naming them.
 */
export function parentGroup(file: DiagramFile, id: string): Node | undefined {
  return file.nodes.find(n => n.shape === 'group' && !isSwimGroup(n) && n.children.includes(id));
}

/**
 * The groups these shapes could be put into: every group that is not one of
 * them, nor inside one of them (a group cannot hold itself), and that does
 * not already hold all of them.
 */
export function groupsToJoin(file: DiagramFile, ids: readonly string[]): Node[] {
  const inside = new Set(ids);
  for (const id of ids) for (const member of groupMembers(file, id)) inside.add(member);
  return file.nodes.filter(n => n.shape === 'group' && !isSwimGroup(n) && !inside.has(n.id)
    && !ids.every(id => n.children.includes(id)));
}

/**
 * Puts shapes into a group that is already there. The group's line gains
 * their names, and whichever group named them before loses them: a shape is
 * held by one group, and a group inside the one it leaves still keeps it
 * inside that one. Nothing moves — a pin stays a pin.
 */
export function joinGroup(file: DiagramFile, source: string, group: string, ids: readonly string[]): Edit {
  const target = find(file, group);
  if (target.shape !== 'group' || target.lane !== undefined) {
    throw new DiagramEditError(dgm('diagram.edit.notGroup', { id: group }));
  }
  for (const id of ids) find(file, id);
  if (!groupsToJoin(file, ids).some(n => n.id === group)) {
    const id = ids.find(one => one === group || groupMembers(file, one).includes(group)) ?? ids[0] ?? group;
    throw new DiagramEditError(dgm(id === group || groupMembers(file, id).includes(group)
      ? 'diagram.edit.groupInItself' : 'diagram.edit.alreadyIn', { id, name: group }));
  }
  const moving = ids.filter(id => !target.children.includes(id));
  const children = new Map<string, string[]>();
  for (const id of moving) {
    const from = parentGroup(file, id);
    if (from) children.set(from.id, (children.get(from.id) ?? [...from.children]).filter(one => one !== id));
  }
  children.set(group, [...(children.get(group) ?? target.children), ...moving]);
  return splice(source, regrouped(file, source, children), dgm('diagram.did.joinGroup', { name: group }));
}

/**
 * Takes shapes out of the group that holds them, one step out: into the group
 * around that one, if there is one, and otherwise out of every group.
 */
export function leaveGroup(file: DiagramFile, source: string, ids: readonly string[]): Edit {
  const children = new Map<string, string[]>();
  const current = (node: Node): string[] => children.get(node.id) ?? [...node.children];
  let any = false;
  for (const id of ids) {
    find(file, id);
    const from = parentGroup(file, id);
    if (!from) continue;
    any = true;
    children.set(from.id, current(from).filter(one => one !== id));
    const outer = parentGroup(file, from.id);
    if (outer) children.set(outer.id, [...current(outer), id]);
  }
  if (!any) throw new DiagramEditError(dgm('diagram.edit.inNoGroup', { id: ids[0] ?? '' }));
  return splice(source, regrouped(file, source, children), dgm('diagram.did.leaveGroup'));
}

/** Each group's line rewritten to hold what the map says it now holds. */
function regrouped(file: DiagramFile, source: string, children: ReadonlyMap<string, readonly string[]>): Change[] {
  return [...children].map(([id, held]) => {
    const node = find(file, id);
    return { span: node.span, text: groupText(node, held, indentBefore(file, source, node.span.start)) };
  });
}

/**
 * Removes a shape and everything that referred to it: its pin, the connections
 * at either end of it, and its name inside a group. A file left pointing at a
 * shape that is gone renders as a warning, which is not what "delete" means.
 */
export function removeNode(file: DiagramFile, source: string, id: string): Edit {
  return removeNodes(file, source, [id]);
}

/**
 * Every line that goes when these shapes go. The group lines are worked out
 * over the whole set at once: a group holding two of them has to lose both
 * names, and rewriting it once per name would put the other one back.
 */
function removalOf(file: DiagramFile, source: string, ids: readonly string[]): Change[] {
  const going = new Set<string>();
  for (const id of ids) {
    if (!file.nodes.some(n => n.id === id)) throw new DiagramEditError(dgm('diagram.edit.missingShape', { id }));
    going.add(id);
  }

  // A swim's lanes that lose an entry are written again without it.
  const lanes = laneRemoval(file, source, going);
  const changes: Change[] = lanes.changes;
  for (const node of file.nodes) {
    if (going.has(node.id)) {
      if (!lanes.handled.has(node.id)) changes.push(whole(source, node.span, ''));
      const pin = file.layout.get(node.id);
      if (pin) changes.push(whole(source, pin.span, ''));
      const sized = file.sizes?.get(node.id);
      if (sized) changes.push(whole(source, sized.span, ''));
      continue;
    }
    // A swim's lanes and step groups were written again with their lanes.
    if (node.shape !== 'group' || isSwimGroup(node) || !node.children.some(child => going.has(child))) continue;
    changes.push({
      span: node.span,
      text: groupText(node, node.children.filter(child => !going.has(child)), indentBefore(file, source, node.span.start)),
    });
  }
  for (const edge of file.edges) {
    if (!going.has(edge.from) && !going.has(edge.to)) continue;
    changes.push(whole(source, edge.span, ''));
    const bend = file.bends.get(`${edge.from}->${edge.to}`);
    if (bend) changes.push(whole(source, bend.span, ''));
  }
  // A container naming a shape that is gone is a container nobody can read.
  // The same rule as a group's membership and a connection's ends: deleting
  // means deleting what pointed at it.
  for (const container of file.containers.values()) {
    if (going.has(container.id)) {
      changes.push(whole(source, container.span, ''));
      continue;
    }
    if (!members(container).some(name => going.has(name))) continue;
    // A grid keeps its shape — a cell that lost its shape becomes an empty
    // cell, because the ones beside it did not move — while a stack is a list,
    // so the name simply goes.
    const left = container.cells.map(row =>
      row.map(cell => (going.has(cell) ? EMPTY_CELL : cell)));
    changes.push({
      span: container.span,
      text: containerText(
        container, sliceBytes(source, container.span.start, container.span.end), left, file.layoutBlock?.indent),
    });
  }
  return changes;
}

/**
 * Puts a container's cells in a new order — what dragging one of the shapes it
 * holds to another place in it comes to.
 *
 * One line of the file, or one block of it: the shapes themselves are not
 * touched, because nothing about them changed. Where they sit was the
 * container's to say and it is still the container saying it.
 */
export function setContainerCells(
  file: DiagramFile, source: string, id: string, cells: readonly (readonly string[])[],
): Edit {
  const container = file.containers.get(id);
  if (!container) throw new DiagramEditError(dgm('diagram.edit.missingContainer', { id }));
  const text = sliceBytes(source, container.span.start, container.span.end);
  const written = containerText(container, text, cells, file.layoutBlock?.indent);
  if (written === text) throw new DiagramEditError(dgm('diagram.edit.sameOrder'));
  return { span: container.span, text: written, ...described(dgm('diagram.did.reorder')) };
}

/**
 * The cells with one more name in them.
 *
 * A stack takes it after the one that was picked, which is where somebody
 * looking at that one expects the next thing to appear. A grid takes it into
 * the first cell nobody is using; with none free the grid grows by a row,
 * because the alternative is refusing to add anything at all to a full one.
 */
function joined(
  container: Container, id: string, after: string | undefined,
): readonly (readonly string[])[] {
  if (container.kind === 'grid') {
    const row = container.cells.findIndex(cells => cells.includes(EMPTY_CELL));
    if (row < 0) {
      const width = Math.max(1, ...container.cells.map(cells => cells.length));
      return [...container.cells,
        [id, ...Array.from({ length: width - 1 }, () => EMPTY_CELL)]];
    }
    const col = container.cells[row]!.indexOf(EMPTY_CELL);
    return container.cells.map((cells, r) =>
      cells.map((cell, c) => (r === row && c === col ? id : cell)));
  }
  const held = [...members(container)];
  const at = after === undefined ? -1 : held.indexOf(after);
  held.splice(at < 0 ? held.length : at + 1, 0, id);
  return container.flow === 'down' ? held.map(one => [one]) : [held];
}

/**
 * Puts a shape into a container: its name joins the cells, and its pin goes.
 *
 * The two go together or not at all. A name in the cells with a pin still on
 * the shape is the rule "a pin wins" applied to a shape somebody just dropped
 * into a row — it would land in the arrangement and be drawn somewhere else.
 */
export function putIntoContainer(
  file: DiagramFile, source: string, name: string,
  cells: readonly (readonly string[])[], id: string,
): Edit {
  const container = file.containers.get(name);
  if (!container) throw new DiagramEditError(dgm('diagram.edit.missingContainer', { id: name }));
  find(file, id);
  if (containerOf(file).get(id) === name) throw new DiagramEditError(dgm('diagram.edit.alreadyIn', { id, name }));
  const text = sliceBytes(source, container.span.start, container.span.end);
  const changes: Change[] = [
    { span: container.span, text: containerText(container, text, cells, file.layoutBlock?.indent) },
  ];
  const pin = file.layout.get(id);
  if (pin) {
    // The indent goes with the line, as everywhere else: leaving it behind
    // would push whatever follows sideways.
    const indent = /[ \t]*$/.exec(sliceBytes(source, 0, pin.span.start))?.[0] ?? '';
    changes.push({
      span: {
        start: pin.span.start - indent.length,
        end: pastLineBreak(source, pin.span.end),
      },
      text: '',
    });
  }
  return splice(source, changes, dgm('diagram.did.putInto'));
}

/**
 * The container's own text with another set of cells in it.
 *
 * The settings and the way it was written are kept — one line stays one line,
 * a block stays a block at its own indent: this is a move, not a reformatting.
 */
function containerText(
  container: Container, text: string, cells: readonly (readonly string[])[], indent = '  ',
): string {
  const open = text.indexOf('{');
  const head = text.slice(0, open + 1);
  const rows = cells
    .map(row => row.filter(cell => container.kind === 'grid' || cell !== EMPTY_CELL))
    .filter(row => row.length > 0 && row.some(cell => cell !== EMPTY_CELL));
  // A stack or a set of tabs of two or more is a list, one name to a line:
  // a name added or moved is then one line of a diff, and merges as one.
  const list = container.kind !== 'grid' && rows.flat().length >= 2;

  if (!text.includes('\n') && !list) return `${head} ${rows.map(row => row.join(' ; ')).join(' ; ')} }`;
  const close = /\n(\s*)\}$/.exec(text)?.[1] ?? indent;
  const inner = /\n(\s*)\S/.exec(text)?.[1] ?? `${close}  `;
  const lines = list ? rows.flat() : rows.map(row => row.join(' ; '));
  return `${head}\n${lines.map(line => inner + line).join('\n')}\n${close}}`;
}

/**
 * Turns a stack down or across. The setting is rewritten where it is written:
 * `down` and `right` swap in place, and a stack that says neither (down, by
 * default) gains `right` at the front of its settings.
 */
export function setStackFlow(file: DiagramFile, source: string, id: string, flow: 'down' | 'right'): Edit {
  const container = file.containers.get(id);
  if (!container || container.kind !== 'stack') throw new DiagramEditError(dgm('diagram.edit.missingContainer', { id }));
  if (container.flow === flow) throw new DiagramEditError(dgm('diagram.edit.sameFlow'));
  const text = sliceBytes(source, container.span.start, container.span.end);
  const open = text.indexOf('{');
  const head = text.slice(0, open);
  const settings = /\(([^)]*)\)/.exec(head);
  let written: string;
  if (!settings) {
    written = flow === 'right' ? `${head.trimEnd()} (right) ${text.slice(open)}` : text;
  } else {
    const parts = settings[1]!.split(';').map(part => part.trim()).filter(part => part !== '');
    const at = parts.findIndex(part => part === 'down' || part === 'right');
    if (at >= 0) parts[at] = flow;
    else if (flow === 'right') parts.unshift('right');
    const inside = parts.join('; ');
    const newHead = inside === ''
      ? head.slice(0, settings.index).trimEnd() + ' '
      : head.slice(0, settings.index) + `(${inside})` + head.slice(settings.index + settings[0].length);
    written = newHead + text.slice(open);
  }
  return { span: container.span, text: written, ...described(dgm('diagram.did.flow')) };
}

/**
 * Rewrites what a shape says. The shape and the id are left alone — and a
 * group is written as a group, not turned into a box with a list of names for
 * a label.
 */
export function setNodeText(
  file: DiagramFile, id: string, text: string, source?: string,
): Edit {
  const node = find(file, id);
  // A shape written as a part stays that part: `idLabel label:"…"` is renamed
  // in its words, not turned into a box of the same words.
  const part = file.partOf.get(id);
  if (node.shape === 'group' && node.inCell && source !== undefined) {
    const head = groupHead(source, node);
    return { span: head, text: `group ${node.id} "${text.replace(/"/g, '\\"')}" {`, ...described(dgm('diagram.did.text')) };
  }
  // A part that holds rows (a group of radio buttons, whose words are its
  // caption) is renamed on its first line: the rows under it stay as written.
  if (part !== undefined && node.items.length > 0 && source !== undefined) {
    const written = sliceBytes(source, node.span.start, node.span.end);
    const open = written.indexOf('{');
    const head = `${node.id}${gapOf(node, source)}${part}:${text === '' ? ' ' : `"${text}" `}`;
    return {
      span: node.span, text: head + written.slice(open), ...described(dgm('diagram.did.text')),
    };
  }
  const line = node.shape === 'group'
    ? groupText({ ...node, text }, node.children, indentBefore(file, source, node.span.start))
    : part !== undefined
      ? `${node.id}${gapOf(node, source)}${part}:${text === '' ? '' : `"${text}"`}`
      : nodeLine(node, node.shape, text, gapOf(node, source));
  return { span: node.span, text: line, ...described(dgm('diagram.did.text')) };
}

/**
 * The spaces the author put between the id and the shape, so that renaming
 * something does not pull one line out of a column the rest of the block is
 * lined up in. Diffs are the point of this format; a line that moves sideways
 * for no reason is a line a reviewer has to read.
 */
function gapOf(node: Node, source: string | undefined): string {
  if (source === undefined) return ' ';
  const line = sliceBytes(source, node.span.start, node.span.end);
  const gap = new RegExp(`^${node.id}(\\s+)`).exec(line);
  return gap?.[1] ?? ' ';
}

/**
 * Changes a shape's look: declarations in, or out, of its own style rule.
 *
 * The style layer is where "how it is drawn" lives, so a canvas that lets
 * someone thicken a line or turn its arrow off writes here and nowhere else —
 * the semantics line keeps saying what the shape is. A value of `undefined`
 * takes a declaration out, and a rule with nothing left in it goes with it: a
 * shape carrying an empty `{ }` is a line a reviewer has to read for nothing.
 */
export function setNodeStyle(
  file: DiagramFile, source: string, id: string,
  declarations: Readonly<Record<string, string | undefined>>,
): Edit {
  find(file, id);
  // What the shape is drawn with says whether anything changes; what its line
  // says is what is written back. The two differ by what its part gives it,
  // which stays in the library and is not copied into the drawing.
  const drawn = file.style.get(id);
  const merged = new Map((file.ownStyle ? file.ownStyle.get(id) : drawn) ?? []);
  let moved = false;
  for (const [property, value] of Object.entries(declarations)) {
    // Written out rather than with `||=`: that short-circuits, and the thing on
    // its right is the deletion itself — the second one would never happen.
    if (value === undefined) {
      if (merged.delete(property)) moved = true;
      continue;
    }
    if ((drawn?.get(property) ?? merged.get(property)) !== value) moved = true;
    merged.set(property, value);
  }
  if (!moved) throw new DiagramEditError(dgm('diagram.edit.sameLook'));

  const span = file.styleSpans.get(id);
  const written = [...merged].map(([property, value]) => `${property}: ${value}`).join(', ');
  const line = `${id}${styleGap(file, source, id)}{ ${written} }`;

  if (span) {
    return splice(source, [merged.size === 0
      ? whole(source, span, '')
      : { span, text: line }], dgm('diagram.did.look'));
  }
  if (file.styleBlock) {
    return splice(source, [{
      span: { start: file.styleBlock.insertAt, end: file.styleBlock.insertAt },
      text: `\n${file.styleBlock.indent}${line}`,
    }], dgm('diagram.did.look'));
  }
  // No style section yet: one is written at the end, the way adding a shape to
  // a file with no layout section writes that one.
  const end = byteLength(source.replace(/\s+$/, ''));
  return splice(source, [{
    span: { start: end, end: byteLength(source) },
    text: `\n\nstyle {\n  ${line}\n}\n`,
  }], dgm('diagram.did.look'));
}

/** The spaces the author left between the id and its `{`, for the same reason. */
function styleGap(file: DiagramFile, source: string, id: string): string {
  const span = file.styleSpans.get(id);
  if (!span) return ' ';
  const line = sliceBytes(source, span.start, span.end);
  return new RegExp(`^${id}(\\s+)\\{`).exec(line)?.[1] ?? ' ';
}

/**
 * Rewrites the rows of a tree, a list or a menu.
 *
 * The rows are the one thing in this format that a single shape spans several
 * lines for, so they are written back together: the block from the `{` to the
 * `}` is one byte range, and a diff still shows only the lines that changed.
 * How the author indented is kept — two spaces or four, this is an edit, not a
 * reformatting.
 */
export function setItems(
  file: DiagramFile, source: string, id: string, items: readonly Item[],
): Edit {
  const node = find(file, id);
  // Rows are written under a part (`id part: {`). Under any other shape the
  // block is not something the format reads, and the whole drawing would stop
  // being readable. A shape that only shows the picture of one — the group of
  // radio buttons from the pictures, say — is written as that part from its
  // first row on, keeping its words.
  const part = rowsPart(file, id);
  if (part === undefined) throw new DiagramEditError(dgm('diagram.edit.rowsNeedPart', { id }));
  const own = file.partOf.has(id);
  const text = own
    ? sliceBytes(source, node.span.start, node.span.end)
    : `${id} ${part}:${node.text === '' || node.text === id ? '' : `"${node.text}"`}`;
  const open = text.indexOf('{');
  const head = open < 0 ? `${text.trimEnd()} {` : text.slice(0, open + 1);
  // A list with nothing in it is written without a block at all: an empty pair
  // of braces is a thing someone would have to read and then ignore.
  if (items.length === 0) {
    const bare = head.replace(/\s*\{$/, '');
    if (bare === text && own) throw new DiagramEditError(dgm('diagram.edit.alreadyEmpty'));
    return { span: node.span, text: bare, ...described(dgm('diagram.did.items')) };
  }

  const lines = text.split('\n');
  const rows = lines.slice(1, -1).filter(one => one.trim() !== '');
  const indents = [...new Set(rows.map(one => one.length - one.trimStart().length))].sort(
    (a, b) => a - b);
  const indent = /[ \t]*$/.exec(sliceBytes(source, 0, node.span.start))?.[0] ?? '';
  const base = indents[0] ?? indent.length + 2;
  const step = (indents[1] ?? base + 2) - base;
  const close = lines.length > 1 ? /^\s*/.exec(lines[lines.length - 1] ?? '')?.[0] ?? indent : indent;

  const written = items.map(item =>
    ' '.repeat(base + Math.max(0, item.depth) * Math.max(1, step))
    + `${item.closed ? '+' : '-'} ${item.text}${item.picked ? ' *' : ''}`);
  const next = `${head}\n${written.join('\n')}\n${close}}`;
  if (next === text) throw new DiagramEditError(dgm('diagram.edit.sameItems'));
  return { span: node.span, text: next, ...described(dgm('diagram.did.items')) };
}

/**
 * The part a shape's rows are written under: its own, or — for a shape that
 * only shows the picture of a tree, a list, a menu or a group of radio
 * buttons — the library's part drawn with that picture. Undefined when the
 * shape can hold no rows.
 */
export function rowsPart(file: DiagramFile, id: string): string | undefined {
  const own = file.partOf.get(id);
  if (own !== undefined) return own;
  const icon = file.style.get(id)?.get('icon')?.trim();
  if (!isListing(icon)) return undefined;
  for (const [name, part] of file.library) {
    if (part.style.get('icon')?.trim() === icon) return name;
  }
  return undefined;
}

/** Rewrites which shape it is, by changing the brackets around the text. */
export function setNodeShape(file: DiagramFile, id: string, shape: ShapeKind): Edit {
  const node = find(file, id);
  if (node.shape === 'group') throw new DiagramEditError(dgm('diagram.edit.groupShape'));
  // The shape's range covers the rows as well, so writing one line over it
  // would take them with it. Rows belong to a part; stop rather than drop.
  if (node.items.length > 0) throw new DiagramEditError(dgm('diagram.edit.rowsShape'));
  // A shape written as a part stops being one: the part said what it looked
  // like, and what it looks like is what was just chosen. Said in the
  // description, because an edit that quietly drops a word is one nobody finds.
  return {
    span: node.span, text: nodeLine(node, shape, node.text),
    ...described(file.partOf.has(id) ? dgm('diagram.did.unpart') : dgm('diagram.did.shape')),
  };
}

/**
 * Rewrites which part a shape is written as — `select:` becomes `checkbox:`.
 *
 * One token on one line, so the words, the rows, the class and everything in
 * the other two layers stay exactly as they were. A shape that was not written
 * as a part becomes one, keeping its words: that is the same question asked
 * from the other side ("make this box a text field").
 */
export function setNodePart(file: DiagramFile, source: string, id: string, name: string): Edit {
  const node = find(file, id);
  if (node.shape === 'group') throw new DiagramEditError(dgm('diagram.edit.groupPart'));
  if (file.partOf.get(id) === name) throw new DiagramEditError(dgm('diagram.edit.alreadyPart', { id, name }));

  const whole = sliceBytes(source, node.span.start, node.span.end);
  const head = whole.slice(0, whole.indexOf('\n') < 0 ? whole.length : whole.indexOf('\n'));
  const written = head.slice(node.id.length);
  const gap = /^\s*/.exec(written)?.[0] ?? ' ';
  const rest = written.slice(gap.length);

  // A part is named by the one token before the colon, so changing it is
  // changing that token — whatever follows it (a label, the brace that opens
  // the rows) is this shape's own and stays.
  const token = file.partOf.has(id) ? /^[A-Za-z0-9_-]+:/.exec(rest) : undefined;
  const line = token
    ? `${node.id}${gap}${name}:${rest.slice(token[0].length)}`
    : `${node.id}${gap}${name}:${node.text === '' ? '' : `"${node.text}"`}`
      + (node.className === undefined ? '' : `:::${node.className}`);
  return {
    span: { start: node.span.start, end: node.span.start + byteLength(head) },
    text: line,
    ...described(token ? dgm('diagram.did.changePart') : dgm('diagram.did.makePart')),
  };
}

/** Draws a connection. One line at the end of the semantics section. */
export function connectNodes(file: DiagramFile, source: string, from: string, to: string): Edit {
  if (!file.body) throw new DiagramEditError(dgm('diagram.edit.noBody'));
  find(file, from);
  find(file, to);
  if (file.edges.some(e => e.from === from && e.to === to)) {
    throw new DiagramEditError(dgm('diagram.edit.alreadyConnected', { from, to }));
  }
  return splice(source, [{
    span: { start: file.body.insertAt, end: file.body.insertAt },
    text: `\n${file.body.indent}${from} --> ${to}`,
  }], dgm('diagram.did.connect'));
}

/**
 * Moves one end of a connection to another shape. The line is rewritten from
 * its own text, so the connector, the label and the spacing the author chose
 * all survive a re-attachment.
 */
export function reconnect(
  file: DiagramFile, source: string, edge: { from: string; to: string },
  ends: { readonly from?: string; readonly to?: string },
): Edit {
  const found = file.edges.find(e => e.from === edge.from && e.to === edge.to);
  if (!found) throw new DiagramEditError(dgm('diagram.edit.missingLine', { from: edge.from, to: edge.to }));
  const from = ends.from ?? found.from;
  const to = ends.to ?? found.to;
  find(file, from);
  find(file, to);
  if (from !== found.from || to !== found.to) {
    if (file.edges.some(e => e.from === from && e.to === to)) {
      throw new DiagramEditError(dgm('diagram.edit.alreadyConnected', { from, to }));
    }
  }
  const line = sliceBytes(source, found.span.start, found.span.end);
  const written = line.replace(
    /^(\S+?)(\s*)(<-->|<->|<-\.->|-->|->|--|-\.->|~~~)(\s*)(\S+)/,
    (_whole, _a, before: string, arrow: string, after: string) =>
      `${from}${before}${arrow}${after}${to}`,
  );
  const changes: Change[] = [{ span: found.span, text: written }];

  // The corners belong to this line, so they follow it to its new name. They
  // may want moving afterwards, but dropping them would be losing something
  // the author put there by hand.
  const bend = file.bends.get(`${found.from}->${found.to}`);
  if (bend) {
    changes.push({
      span: bend.span,
      text: bend.points.length === 0 && bend.route !== undefined
        ? `${from} -> ${to} route: ${bend.route}`
        : `${from} -> ${to} @ ` + bend.points.map(p => `(${p.x}, ${p.y})`).join('; '),
    });
  }
  return splice(source, changes, dgm('diagram.did.reconnect'));
}

/** The connectors an editor offers, each spelt the one way a formatter does (spec/dgm.md §3.2). */
export const CONNECTORS = ['-->', '--', '<-->', '-.->', '<-.->'] as const;
export type Connector = (typeof CONNECTORS)[number];

/** The connector a connection is drawn as; undefined for the invisible one. */
export function connectorOf(edge: Edge): Connector | undefined {
  if (edge.line === 'invisible') return undefined;
  const dashed = edge.line === 'dashed';
  if (edge.arrow === 'both') return dashed ? '<-.->' : '<-->';
  if (edge.arrow === 'arrow') return dashed ? '-.->' : '-->';
  return '--';
}

/**
 * Draws a connection another way: solid or dashed, and which ends have an
 * arrowhead. Only the connector is rewritten — the label, the spacing and a
 * trailing `~` stay as written.
 */
export function setConnector(
  file: DiagramFile, source: string, from: string, to: string, connector: Connector,
): Edit {
  const edge = file.edges.find(e => e.from === from && e.to === to);
  if (!edge) throw new DiagramEditError(dgm('diagram.edit.missingLine', { from, to }));
  if (connectorOf(edge) === connector) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  const line = sliceBytes(source, edge.span.start, edge.span.end);
  const found = /^(\S+?\s*)(<-->|<->|<-\.->|-->|->|--|-\.->|~~~)(?=\s*\S)/.exec(line);
  if (!found) throw new DiagramEditError(dgm('diagram.edit.missingLine', { from, to }));
  const start = edge.span.start + byteLength(found[1]!);
  return {
    span: { start, end: start + byteLength(found[2]!) }, text: connector,
    ...described(dgm('diagram.did.connector')),
  };
}

/** Removes one connection, named by its two ends. */
export function disconnectNodes(
  file: DiagramFile, source: string, from: string, to: string,
): Edit {
  const edge = file.edges.find(e => e.from === from && e.to === to);
  if (!edge) throw new DiagramEditError(dgm('diagram.edit.missingLine', { from, to }));
  const changes: Change[] = [whole(source, edge.span, '')];
  const bend = file.bends.get(`${from}->${to}`);
  // The corners were corners of this line. With the line gone they name
  // nothing, and a layout line naming nothing is a line nobody can read.
  if (bend) changes.push(whole(source, bend.span, ''));
  return splice(source, changes, dgm('diagram.did.disconnect'));
}

function find(file: DiagramFile, id: string): Node {
  const node = file.nodes.find(n => n.id === id);
  if (!node) throw new DiagramEditError(dgm('diagram.edit.missingShape', { id }));
  return node;
}

function nodeLine(node: Node, shape: ShapeKind, text: string, gap = ' '): string {
  const [open, close] = BRACKETS[shape];
  const name = node.className === undefined ? '' : `:::${node.className}`;
  return `${node.id}${gap}${open}${text}${close}${name}`;
}

/**
 * A group as it is written: its members one to a line under it and the
 * closing brace on its own, at `indent` — the indent of the group's own
 * line, which the span it replaces starts after. A lane is written as it was:
 * a block lane's span is only its opening line, what it holds being below it,
 * and a one-line lane stays on one line, since a block of bare ids under
 * `lane x {` would read as the shapes it holds.
 */
export function groupText(group: Node, children: readonly string[], indent: string): string {
  // A swim's lane is its opening line; what it holds is written inside it.
  if (group.lane) return `lane ${group.id} "${group.text.replace(/"/g, '\\"')}" {`;
  const way = group.direction === undefined ? '' : ` ${group.direction}`;
  const head = `group ${group.id} "${group.text}"${way}`;
  if (children.length === 0) return `${head} {}`;
  return `${head} {\n${children.map(child => `${indent}  ${child}`).join('\n')}\n${indent}}`;
}

/** The blanks a line starts with, before the byte `start` on it. */
function indentBefore(file: DiagramFile, source: string | undefined, start: number): string {
  if (source === undefined) return file.body?.indent ?? '  ';
  const before = sliceBytes(source, 0, start);
  return /[ \t]*$/.exec(before.slice(before.lastIndexOf('\n') + 1))?.[0] ?? '';
}

/**
 * The name the next shape of this kind will get: a name nobody else is using,
 * numbered so it stays readable in a diff. Exported so the caller can select
 * what it just added — the same file and the same kind always give the same
 * answer.
 */
export function nextShapeId(file: DiagramFile, shape: ShapeKind | 'part', part?: string): string {
  const base = shape === 'part' ? partIdBase(part) : BASE[shape];
  const taken = new Set(file.nodes.map(n => n.id));
  for (let n = 1; ; n++) {
    const id = `${base}${n}`;
    if (!taken.has(id)) return id;
  }
}

/** How wide the ids of the layout section are written, so a new pin lines up. */
export function idWidth(file: DiagramFile): number {
  let widest = 0;
  for (const id of file.layout.keys()) widest = Math.max(widest, id.length);
  return widest + 1;
}

/** One line with its indent and its newline, so removing it removes a line. */
export function whole(source: string, span: ByteSpan, text: string): Change {
  const before = sliceBytes(source, 0, span.start);
  const indent = /[ \t]*$/.exec(before)?.[0] ?? '';
  return {
    span: {
      start: span.start - indent.length,
      end: pastLineBreak(source, span.end),
    },
    text,
  };
}

export interface Change {
  readonly span: ByteSpan;
  readonly text: string;
}

/**
 * Several line changes as one edit. The range covers only what is touched, and
 * everything between the touched lines is carried over unchanged — so a diff
 * still shows the lines that changed and nothing else, while the write-back
 * stays a single byte range.
 */
export function splice(source: string, changes: readonly Change[], description: Phrase): Edit {
  const sorted = [...changes].sort((a, b) => a.span.start - b.span.start);
  const first = sorted[0];
  if (!first) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  const start = first.span.start;
  const end = Math.max(...sorted.map(c => c.span.end));

  let text = '';
  let at = start;
  for (const change of sorted) {
    if (change.span.start < at) throw new DiagramEditError(dgm('diagram.edit.overlap'));
    text += sliceBytes(source, at, change.span.start) + change.text;
    at = change.span.end;
  }
  text += sliceBytes(source, at, end);
  return { span: { start, end }, text, ...described(description) };
}

/**
 * The drawing's text with a parts library named: `use "<name>"` above its
 * first section, after the comments that open the file. A screen drawn with
 * no library takes the shipped one the moment one of its parts is put on it.
 */
export function withLibrary(source: string, name: string): string {
  // Measured on the text read as LF, as every range of the drawing is.
  const text = source.replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  let at = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed !== '' && !trimmed.startsWith('#')) break;
    at += line.length + 1;
  }
  at = Math.min(at, text.length);
  return `${text.slice(0, at)}use "${name}"\n\n${text.slice(at)}`;
}

/**
 * One edit that turns one text into the other: the smallest range in which
 * they differ. For a gesture worked out on a text the file does not have yet
 * — the drawing with a library named — and then written as one change.
 */
export function editBetween(before: string, after: string, description: Phrase): Edit {
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < shorter - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  return {
    span: { start: byteLength(before.slice(0, head)), end: byteLength(before.slice(0, before.length - tail)) },
    text: after.slice(head, after.length - tail),
    ...described(description),
  };
}

/**
 * Rewrites the words on a connection: `a --> b "label"`. An empty label takes
 * them off. The connector, the spacing and a trailing `~` stay as written.
 */
export function setEdgeLabel(
  file: DiagramFile, source: string, from: string, to: string, label: string,
): Edit {
  const edge = file.edges.find(e => e.from === from && e.to === to);
  if (!edge) throw new DiagramEditError(dgm('diagram.edit.missingLine', { from, to }));
  // A double quote would end the label early: the parser reads up to the next one.
  const now = label.trim().replace(/"/g, '”');
  if ((edge.label ?? '') === now) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  const line = sliceBytes(source, edge.span.start, edge.span.end);
  let body = line.replace(/\s+$/, '');
  let tail = '';
  const loose = /(\s*~)$/.exec(body);
  // `a ~~~ b` ends in a name, so a `~` at the very end is the loose mark.
  if (loose && !/~~~\s*$/.test(body)) { tail = loose[1]!; body = body.slice(0, loose.index); }
  body = body.replace(/\s*"[^"]*"$/, '');
  const written = `${body}${now === '' ? '' : ` "${now}"`}${tail}`;
  return { span: edge.span, text: written, ...described(dgm('diagram.did.edgeLabel')) };
}

/** What a shape's name may be made of, as the parser reads one. */
const ID_WORD = 'A-Za-z0-9_\u3040-\u9fff';

/**
 * Gives a shape another name, everywhere the drawing names it: its own line,
 * its connections, the groups and containers that hold it, its pin, its size,
 * its look and its corners. Words a reader sees — labels in quotes, text in
 * brackets — are left alone, even when they happen to spell the old name.
 */
export function renameNode(file: DiagramFile, source: string, was: string, now: string): Edit {
  find(file, was);
  if (!new RegExp(`^[${ID_WORD}]+$`, 'u').test(now)) {
    throw new DiagramEditError(dgm('diagram.edit.badId', { id: now }));
  }
  if (now === was) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  if (file.nodes.some(node => node.id === now) || file.containers.has(now)) {
    throw new DiagramEditError(dgm('diagram.edit.takenId', { id: now }));
  }
  const word = new RegExp(`(?<![${ID_WORD}])${escapeRegExp(was)}(?![${ID_WORD}])`, 'gu');
  const changes: Change[] = [];
  /** The name at the start of a line, and nothing after it. */
  const lead = (span: ByteSpan): void => {
    const text = sliceBytes(source, span.start, span.end);
    if (!text.startsWith(was) || new RegExp(`^[${ID_WORD}]`, 'u').test(text.slice(was.length))) return;
    changes.push({ span: { start: span.start, end: span.start + byteLength(was) }, text: now });
  };
  /** Every name in a line or a block, outside what is quoted or bracketed. */
  const words = (span: ByteSpan): void => {
    const text = sliceBytes(source, span.start, span.end);
    const next = text.replace(/("[^"]*"|\[[^\]\n]*\])|([^"[]+)/g,
      (all: string, kept: string | undefined) => (kept !== undefined ? all : all.replace(word, now)));
    if (next !== text) changes.push({ span, text: next });
  };
  for (const node of file.nodes) {
    if (node.shape === 'group') words(node.span);
    else if (node.id === was) lead(node.span);
  }
  for (const edge of file.edges) if (edge.from === was || edge.to === was) words(edge.span);
  for (const container of file.containers.values()) words(container.span);
  for (const [key, bend] of file.bends) if (key.split('->').includes(was)) words(bend.span);
  const pin = file.layout.get(was);
  if (pin) lead(pin.span);
  const sized = file.sizes?.get(was);
  if (sized) lead(sized.span);
  const look = file.styleSpans.get(was);
  if (look) lead(look);
  // A line inside a block already rewritten goes with the block.
  const kept = changes.filter(one => !changes.some(other => other !== one
    && other.span.start <= one.span.start && one.span.end <= other.span.end
    && (other.span.end - other.span.start) > (one.span.end - one.span.start)));
  return splice(source, kept, dgm('diagram.did.rename'));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Moves every pin and corner so the shape furthest up and to the left sits at
 * (0, 0). Only ever asked for: done on every save, it would rewrite every
 * line of a layout a diff is meant to read.
 */
export function moveToOrigin(file: DiagramFile, source: string): Edit {
  const pins = [...file.layout];
  if (pins.length === 0) throw new DiagramEditError(dgm('diagram.edit.nothingToMove'));
  const dx = Math.min(...pins.map(([, pin]) => pin.x));
  const dy = Math.min(...pins.map(([, pin]) => pin.y));
  if (dx === 0 && dy === 0) throw new DiagramEditError(dgm('diagram.edit.atOrigin'));
  const changes: Change[] = pins.map(([id, pin]) => ({
    span: pin.span,
    text: formatPlacement(id, { ...pin, x: pin.x - dx, y: pin.y - dy },
      sliceBytes(source, pin.span.start, pin.span.end)),
  }));
  for (const [key, bend] of file.bends) {
    // A line that only says how it runs has no corner to move.
    if (bend.points.length === 0) continue;
    const [from, to] = key.split('->');
    changes.push({
      span: bend.span,
      text: `${from} -> ${to} @ ` + bend.points.map(p => `(${round(p.x - dx)}, ${round(p.y - dy)})`).join('; '),
    });
  }
  return splice(source, changes, dgm('diagram.did.origin'));
}
