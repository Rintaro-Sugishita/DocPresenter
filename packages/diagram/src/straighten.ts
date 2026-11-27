// Lines made level or plumb by moving the shapes at their ends.
//
// A line a few degrees off the horizontal is drawn with jagged steps along
// it, and the eye goes to them instead of to the drawing. Nobody wants the
// line moved; they want the shape at its end moved the few pixels that make
// it straight. That is a pin, written for each shape that moves, in one edit.

import { described, type Edit } from '@docpresenter/base';
import { DiagramEditError, pinNodes, type Pin } from './edits.js';
import { drawnRoutes } from './draw/render.js';
import type { LaidOutDiagram } from './layout.js';
import { dgm } from './messages.js';
import type { DiagramFile, Point } from './model.js';

/**
 * How far off level or plumb a line may be, for the whole drawing, and still
 * be taken as meant to be level or plumb: about 30°. A line steeper than that
 * is a diagonal on purpose.
 */
const MEANT = Math.tan(Math.PI / 6);

/**
 * Moves shapes so that lines run level or plumb. With `lines` (names written
 * `from->to`), those lines are made straight whatever their slope, each by
 * moving the end that has fewer other lines and is not locked. Without, every
 * line in the drawing that is nearly level or nearly plumb is, starting from
 * the shape with the most lines and moving outwards, so that a shape already
 * lined up with one neighbour is not pulled off it by the next.
 */
export function straightenLines(
  file: DiagramFile, source: string, laid: LaidOutDiagram, lines?: readonly string[],
): Edit {
  const name = (from: string, to: string): string => `${from}->${to}`;
  const movable = (id: string): boolean => {
    const node = file.nodes.find(one => one.id === id);
    return node !== undefined && node.shape !== 'group' && node.shape !== 'line' && file.layout.has(id);
  };
  const ends = new Map<string, { from: string; to: string; a: Point; b: Point }>();
  for (const route of drawnRoutes(file, laid)) {
    const { from, to } = route.edge;
    if (from === to || route.points.length !== 2) continue;
    if ((file.bends.get(name(from, to))?.points.length ?? 0) > 0) continue;
    if (lines !== undefined && !lines.includes(name(from, to))) continue;
    if (!movable(from) && !movable(to)) continue;
    ends.set(name(from, to), { from, to, a: route.points[0]!, b: route.points[1]! });
  }
  if (ends.size === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));

  const degree = new Map<string, number>();
  for (const { from, to } of ends.values()) {
    degree.set(from, (degree.get(from) ?? 0) + 1);
    degree.set(to, (degree.get(to) ?? 0) + 1);
  }
  const locked = (id: string): boolean => file.layout.get(id)?.locked === true || !movable(id);
  const offset = new Map<string, Point>();
  const at = (id: string, point: Point): Point => {
    const by = offset.get(id) ?? { x: 0, y: 0 };
    return { x: point.x + by.x, y: point.y + by.y };
  };
  /** Moves `mover` so the line from `still` runs level or plumb; false when it is a diagonal left alone. */
  const square = (still: Point, moving: Point, mover: string, any: boolean): boolean => {
    const dx = moving.x - still.x;
    const dy = moving.y - still.y;
    const level = Math.abs(dy) <= Math.abs(dx);
    if (!any && Math.abs(level ? dy : dx) > Math.abs(level ? dx : dy) * MEANT) return false;
    const was = offset.get(mover) ?? { x: 0, y: 0 };
    offset.set(mover, level ? { x: was.x, y: was.y - dy } : { x: was.x - dx, y: was.y });
    return true;
  };

  if (lines !== undefined) {
    // Which end moves: not a locked one, else the one with fewer lines in
    // the whole drawing, else the end the line points at.
    const lineCount = (id: string): number => file.edges.filter(e => e.from === id || e.to === id).length;
    for (const line of ends.values()) {
      const fromStays = locked(line.from)
        || (!locked(line.to) && lineCount(line.from) >= lineCount(line.to));
      const mover = fromStays ? line.to : line.from;
      if (locked(mover)) continue;
      const a = at(line.from, line.a);
      const b = at(line.to, line.b);
      square(fromStays ? a : b, fromStays ? b : a, mover, true);
    }
  } else {
    // Outwards from what stays: the locked shapes first, then the busiest.
    const settled = new Set([...degree.keys()].filter(locked));
    const done = new Set<string>();
    const byBusiest = [...degree.keys()].sort((p, q) => (degree.get(q) ?? 0) - (degree.get(p) ?? 0));
    const spread = (queue: string[]): void => {
      while (queue.length > 0) {
        const here = queue.shift()!;
        for (const [key, line] of ends) {
          if (done.has(key) || (line.from !== here && line.to !== here)) continue;
          const there = line.from === here ? line.to : line.from;
          if (settled.has(there)) { done.add(key); continue; }
          done.add(key);
          const mine = at(here, line.from === here ? line.a : line.b);
          const theirs = at(there, line.from === here ? line.b : line.a);
          if (square(mine, theirs, there, false)) {
            settled.add(there);
            queue.push(there);
          }
        }
      }
    };
    spread([...settled]);
    for (const seed of byBusiest) {
      if ([...ends].every(([key]) => done.has(key))) break;
      if (!settled.has(seed)) settled.add(seed);
      spread([seed]);
    }
  }

  const pins = new Map<string, Pin>();
  for (const [id, by] of offset) {
    const pin = file.layout.get(id);
    if (!pin || (Math.abs(by.x) < 0.5 && Math.abs(by.y) < 0.5)) continue;
    pins.set(id, { x: Math.round(pin.x + by.x), y: Math.round(pin.y + by.y) });
  }
  if (pins.size === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  return { ...pinNodes(file, source, pins), ...described(dgm('diagram.did.square')) };
}
