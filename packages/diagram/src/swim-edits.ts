// Edits to a swim's lanes (spec/dgm.md §3.6), where every line of a lane is a
// step. Each edit touches the lines it is about and no other: a step is
// inserted as a blank line in each lane, a shape taken from a step leaves a
// blank line there, and one put at a step takes the blank line's place. So
// two people who insert steps or move shapes in different places change
// different lines, and their work merges.

import { sliceBytes, type ByteSpan, type Edit } from '@docpresenter/base';
import type { DiagramFile, Node, SwimGrid, SwimLane } from './model.js';
import { dgm } from './messages.js';
import { DiagramEditError, nextShapeId, splice, whole, type Change } from './edits.js';

/** Where an entry is: its step's row (from 0) and its lane's column. */
export interface CellAt {
  readonly row: number;
  readonly column: number;
}

function gridOf(file: DiagramFile): SwimGrid {
  if (!file.grid || !file.body) throw new DiagramEditError(dgm('diagram.edit.notSwim'));
  return file.grid;
}

/** The blanks before a byte offset's line. */
function indentAt(source: string, start: number): string {
  const before = sliceBytes(source, 0, start);
  return /[ \t]*$/.exec(before.slice(before.lastIndexOf('\n') + 1))?.[0] ?? '';
}

/** The lane entry that places a shape: its own, or that of the group it is drawn in. */
function entryFor(grid: SwimGrid, file: DiagramFile, id: string): { column: number; entry: string } | undefined {
  for (let column = 0; column < grid.lanes.length; column++) {
    for (const entry of grid.lanes[column]!.entries) {
      if (entry.id === id) return { column, entry: entry.id };
      const node = file.nodes.find(n => n.id === entry.id);
      if (node?.shape === 'group' && node.children.includes(id)) return { column, entry: entry.id };
    }
  }
  return undefined;
}

/** Where a shape is: the step and lane of its entry, or of its group's. */
export function cellOf(file: DiagramFile, id: string): CellAt | undefined {
  const grid = file.grid;
  if (!grid) return undefined;
  const found = entryFor(grid, file, id);
  if (!found) return undefined;
  const entry = grid.lanes[found.column]!.entries.find(one => one.id === found.entry)!;
  return { row: entry.step - 1, column: found.column };
}

/** The whole lines of a span, from the start of its first to past its last. */
const lines = (source: string, span: ByteSpan): ByteSpan => whole(source, span, '').span;

/**
 * The changes that put entries (their text, as written) at a step of a lane:
 * on the blank line there, after blank lines past the lane's last step, or —
 * a step already taken — together with what is there, in a group: the group
 * that is there, or a new one round both.
 */
function placing(
  file: DiagramFile, source: string, lane: SwimLane, step: number, texts: readonly string[],
  groupId: () => string = () => nextShapeId(file, 'group'),
): Change[] {
  const indent = lane.indent;
  const slot = lane.slots.find(one => one.step === step);
  if (!slot) {
    // Past the last step: blank lines up to it, then the entries.
    const last = lane.slots.length === 0 ? 0 : lane.slots[lane.slots.length - 1]!.step;
    const blanks = '\n'.repeat(Math.max(0, step - last - 1));
    return [{ span: { start: lane.closeAt, end: lane.closeAt }, text: `${blanks}${entriesText(indent, texts, groupId)}\n` }];
  }
  if (slot.entry === undefined) {
    return [{ span: lines(source, slot.span), text: `${entriesText(indent, texts, groupId)}\n` }];
  }
  const there = file.nodes.find(n => n.id === slot.entry)!;
  const entry = lane.entries.find(one => one.id === slot.entry)!;
  if (there.shape === 'group') {
    // Into the group, before its closing brace.
    const text = sliceBytes(source, entry.span.start, entry.span.end);
    const close = entry.span.start + new TextEncoder().encode(text.slice(0, text.lastIndexOf('\n') + 1)).length;
    const inner = `${indent}  `;
    return [{ span: { start: close, end: close }, text: texts.map(one => `${inner}${one.trim()}\n`).join('') }];
  }
  return [{
    span: lines(source, entry.span),
    text: groupText(indent, [sliceBytes(source, entry.span.start, entry.span.end), ...texts], groupId),
  }];
}

/** Entries for one step: one as it is, several in a new group. */
function entriesText(indent: string, texts: readonly string[], groupId: () => string): string {
  return texts.length === 1 ? `${indent}${texts[0]!.trim()}` : groupText(indent, texts, groupId).replace(/\n$/, '');
}

/** A new group round several entries, so they share a step. */
function groupText(indent: string, texts: readonly string[], groupId: () => string): string {
  const id = groupId();
  return `${indent}group ${id} "" {\n${texts.map(one => `${indent}  ${one.trim()}`).join('\n')}\n${indent}}\n`;
}

/** A new entry: `line` (a shape's line, `box1 [処理]`) at a step of a lane. */
export function addToCell(file: DiagramFile, source: string, at: CellAt, line: string): Edit {
  return splice(source, cellChanges(file, source, at, line), dgm('diagram.did.addShape'));
}

/** The changes that write `line` as an entry at a step of a lane. */
export function cellChanges(file: DiagramFile, source: string, at: CellAt, line: string): Change[] {
  const grid = gridOf(file);
  const lane = grid.lanes[at.column];
  if (!lane || at.row < 0) throw new DiagramEditError(dgm('diagram.edit.noCell'));
  return placing(file, source, lane, at.row + 1, [line]);
}

/** A copy's entry (its lines, as written) and the cell it lands in. */
export interface Placed {
  readonly at: CellAt;
  readonly text: string;
}

/**
 * The changes that write several entries at once, each in its own cell — a
 * copy of shapes from several steps or lanes. Entries for one cell share it,
 * in a group; those past a lane's last step are written as one run of lines,
 * blank lines between, after it. A new group is named past every name in
 * the drawing and in `taken`, the names the copy gives.
 */
export function placeAll(file: DiagramFile, source: string, placed: readonly Placed[], taken: readonly string[]): Change[] {
  const grid = gridOf(file);
  const extra = new Set(taken);
  const groupId = (): string => {
    const id = nextShapeId({ ...file, nodes: [...file.nodes, ...[...extra].map(one => ({ id: one }) as Node)] }, 'group');
    extra.add(id);
    return id;
  };
  const cells = new Map<string, { at: CellAt; texts: string[] }>();
  for (const one of placed) {
    if (!grid.lanes[one.at.column] || one.at.row < 0) throw new DiagramEditError(dgm('diagram.edit.noCell'));
    const key = `${one.at.row},${one.at.column}`;
    const cell = cells.get(key) ?? { at: one.at, texts: [] };
    cell.texts.push(one.text);
    cells.set(key, cell);
  }
  const changes: Change[] = [];
  grid.lanes.forEach((lane, column) => {
    const here = [...cells.values()].filter(cell => cell.at.column === column).sort((a, b) => a.at.row - b.at.row);
    const last = lane.slots.length === 0 ? 0 : lane.slots[lane.slots.length - 1]!.step;
    let tail = '';
    let previous = last;
    for (const cell of here) {
      const step = cell.at.row + 1;
      const slot = lane.slots.find(one => one.step === step);
      // A group among others at a step would be a group in a group.
      if (cell.texts.some(text => /^\s*group\s/.test(text)) && (cell.texts.length > 1 || slot?.entry !== undefined)) {
        throw new DiagramEditError(dgm('diagram.edit.groupInStep'));
      }
      if (slot) { changes.push(...placing(file, source, lane, step, cell.texts, groupId)); continue; }
      tail += `${'\n'.repeat(Math.max(0, step - previous - 1))}${entriesText(lane.indent, cell.texts, groupId)}\n`;
      previous = step;
    }
    if (tail !== '') changes.push({ span: { start: lane.closeAt, end: lane.closeAt }, text: tail });
  });
  return changes;
}

/** Whether nothing is written at a step of a lane: a blank line, or past its last step. */
export function cellFree(file: DiagramFile, at: CellAt): boolean {
  const lane = file.grid?.lanes[at.column];
  return lane !== undefined && lane.slots.every(one => one.step !== at.row + 1 || one.entry === undefined);
}

/**
 * Moves shapes to a step of a lane: each one's entry — the shape, or the
 * group it is drawn in — leaves a blank line where it was and goes there. Its
 * pin, if it had one, goes: the lane places it.
 */
export function moveToCell(file: DiagramFile, source: string, ids: readonly string[], at: CellAt): Edit {
  const grid = gridOf(file);
  const target = grid.lanes[at.column];
  if (!target || at.row < 0) throw new DiagramEditError(dgm('diagram.edit.noCell'));
  const changes: Change[] = [];
  const moving: string[] = [];
  const done = new Set<string>();
  const byId = new Map(file.nodes.map(n => [n.id, n]));
  // Shapes taken out of a group at a step, the group left behind: the group
  // itself moves only when it is named, or everything in it is.
  const leaving = new Map<string, string[]>();
  for (const id of ids) {
    const found = entryFor(grid, file, id);
    if (!found || found.entry === id) continue;
    const group = byId.get(found.entry)!;
    if (ids.includes(found.entry) || group.children.every(member => ids.includes(member))) continue;
    leaving.set(found.entry, [...(leaving.get(found.entry) ?? []), id]);
  }
  for (const [groupId, members] of leaving) {
    const group = byId.get(groupId)!;
    const found = entryFor(grid, file, groupId)!;
    const lane = grid.lanes[found.column]!;
    const entry = lane.entries.find(one => one.id === groupId)!;
    if (found.column === at.column && entry.step === at.row + 1) continue;
    done.add(groupId);
    const staying = group.children.filter(member => !members.includes(member));
    if (staying.length === 1) {
      // One shape left: it takes the group's place, at its step.
      const one = byId.get(staying[0]!)!;
      changes.push({ span: lines(source, entry.span), text: `${lane.indent}${sliceBytes(source, one.span.start, one.span.end)}\n` });
    } else {
      for (const member of members) changes.push({ span: lines(source, byId.get(member)!.span), text: '' });
    }
    for (const member of members) {
      moving.push(sliceBytes(source, byId.get(member)!.span.start, byId.get(member)!.span.end));
      const pin = file.layout.get(member);
      if (pin) changes.push(whole(source, pin.span, ''));
    }
  }
  for (const id of ids) {
    const found = entryFor(grid, file, id);
    if (!found || done.has(found.entry)) continue;
    done.add(found.entry);
    const lane = grid.lanes[found.column]!;
    const entry = lane.entries.find(one => one.id === found.entry)!;
    if (found.column === at.column && entry.step === at.row + 1) continue;
    const text = sliceBytes(source, entry.span.start, entry.span.end);
    // A group among others at a step would be a group in a group.
    if (file.nodes.find(n => n.id === entry.id)?.shape === 'group'
      && (done.size > 1 || target.slots.some(one => one.step === at.row + 1 && one.entry !== undefined))) {
      throw new DiagramEditError(dgm('diagram.edit.groupInStep'));
    }
    changes.push({ span: lines(source, entry.span), text: '\n' });
    moving.push(text);
    for (const one of new Set([id, found.entry])) {
      const pin = file.layout.get(one);
      if (pin) changes.push(whole(source, pin.span, ''));
    }
  }
  if (moving.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  // Moved to a blank line of its own lane that the move just made blank
  // elsewhere: the two changes are on different lines, and both stand.
  changes.push(...placing(file, source, target, at.row + 1, moving));
  return splice(source, changes, dgm('diagram.did.moveToCell'));
}

/** An empty step before row `at`: a blank line in every lane that reaches that far. */
export function insertRow(file: DiagramFile, source: string, at: number): Edit {
  return insertSteps(file, source, at, 1);
}

/** Takes an empty step out: its blank line in every lane. A step with an entry is refused. */
export function removeRow(file: DiagramFile, source: string, at: number): Edit {
  return removeSteps(file, source, at, 1);
}

/** The lanes a change to whole steps is about: those given, or every one. */
function lanesOf(grid: SwimGrid, columns?: readonly number[]): SwimLane[] {
  return columns === undefined ? [...grid.lanes] : grid.lanes.filter((_, column) => columns.includes(column));
}

/**
 * `count` empty steps before row `at`: as many blank lines in each lane that
 * reaches that far — every lane, or the columns given. What is at that step
 * and below goes down by as many; nothing else changes.
 */
export function insertSteps(
  file: DiagramFile, source: string, at: number, count: number, columns?: readonly number[],
): Edit {
  const grid = gridOf(file);
  const changes: Change[] = [];
  if (count >= 1) {
    for (const lane of lanesOf(grid, columns)) {
      const slot = lane.slots.find(one => one.step === at + 1);
      if (!slot) continue;
      const start = lines(source, slot.span).start;
      changes.push({ span: { start, end: start }, text: '\n'.repeat(count) });
    }
  }
  if (changes.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  return splice(source, changes, dgm(count === 1 ? 'diagram.did.insertRow' : 'diagram.did.insertRows', { count }));
}

/**
 * Whether rows `from` to `from + count - 1` hold nothing in the lanes given
 * (every lane, by default). A group with no shapes left in it holds nothing:
 * nothing of it is seen but its frame, and taking the step out takes it too.
 */
export function stepsEmpty(file: DiagramFile, from: number, count: number, columns?: readonly number[]): boolean {
  const grid = file.grid;
  if (!grid) return false;
  return lanesOf(grid, columns).every(lane =>
    lane.slots.every(slot => slot.step <= from || slot.step > from + count || slot.entry === undefined
      || hollowGroup(file, slot.entry)));
}

/** A group at a step with no shapes in it: what taking all of them out of it used to leave. */
function hollowGroup(file: DiagramFile, id: string): boolean {
  const node = file.nodes.find(one => one.id === id);
  return node?.shape === 'group' && node.children.length === 0;
}

/**
 * Takes empty steps out: rows `from` to `from + count - 1`, each a blank line
 * in each lane — every lane, or the columns given. What is below comes up by
 * as many. Refused when any of those steps holds a shape.
 */
export function removeSteps(
  file: DiagramFile, source: string, from: number, count: number, columns?: readonly number[],
): Edit {
  const grid = gridOf(file);
  if (from < 0 || count < 1 || from >= grid.rows.length) throw new DiagramEditError(dgm('diagram.edit.noCell'));
  if (!stepsEmpty(file, from, count, columns)) throw new DiagramEditError(dgm('diagram.edit.rowNotEmpty'));
  const changes: Change[] = [];
  for (const lane of lanesOf(grid, columns)) {
    for (const slot of lane.slots) {
      if (slot.step > from && slot.step <= from + count) changes.push({ span: lines(source, slot.span), text: '' });
    }
  }
  if (changes.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  return splice(source, changes, dgm(count === 1 ? 'diagram.did.removeRow' : 'diagram.did.removeRows', { count }));
}

/**
 * An empty step in some lanes only: a blank line before row `row` of the lane
 * of each cell given, so what is there and below it in that lane goes one step
 * down and the other lanes stay as they are. A lane is given once; one with
 * nothing at or past that step is left as it is.
 */
export function insertStepIn(file: DiagramFile, source: string, cells: readonly CellAt[]): Edit {
  const grid = gridOf(file);
  const changes: Change[] = [];
  const seen = new Set<number>();
  for (const cell of cells) {
    if (seen.has(cell.column)) continue;
    seen.add(cell.column);
    const slot = grid.lanes[cell.column]?.slots.find(one => one.step === cell.row + 1);
    if (!slot) continue;
    const start = lines(source, slot.span).start;
    changes.push({ span: { start, end: start }, text: '\n' });
  }
  if (changes.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  return splice(source, changes, dgm('diagram.did.insertStep'));
}

/**
 * Empty steps taken out of some lanes only: the blank line at row `row` of
 * the lane of each cell given, so what is below it in that lane comes one step
 * up and the other lanes stay as they are. A step with an entry is refused.
 */
export function removeStepIn(file: DiagramFile, source: string, cells: readonly CellAt[]): Edit {
  const grid = gridOf(file);
  const changes: Change[] = [];
  const seen = new Set<number>();
  for (const cell of cells) {
    if (seen.has(cell.column)) continue;
    seen.add(cell.column);
    const slot = grid.lanes[cell.column]?.slots.find(one => one.step === cell.row + 1);
    if (!slot) continue;
    if (slot.entry !== undefined) throw new DiagramEditError(dgm('diagram.edit.stepNotEmpty'));
    changes.push({ span: lines(source, slot.span), text: '' });
  }
  if (changes.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  return splice(source, changes, dgm('diagram.did.removeStep'));
}

/** Whether a cell is a blank line of its lane: an empty step there, to be taken out. */
export function isBlankStep(file: DiagramFile, cell: CellAt): boolean {
  const slot = file.grid?.lanes[cell.column]?.slots.find(one => one.step === cell.row + 1);
  return slot !== undefined && slot.entry === undefined;
}

/** Whether there is a step at or below a cell in its lane, for a step to be inserted before. */
export function canInsertStepAt(file: DiagramFile, cell: CellAt): boolean {
  return file.grid?.lanes[cell.column]?.slots.some(one => one.step === cell.row + 1) === true;
}

/** A new lane after the last, empty. Answers with its id. */
export function addLane(file: DiagramFile, source: string, label: string): { edit: Edit; id: string } {
  const grid = gridOf(file);
  const taken = new Set(file.nodes.map(n => n.id));
  let number = grid.lanes.length + 1;
  while (taken.has(`lane${number}`)) number += 1;
  const id = `lane${number}`;
  const words = label.replace(/\{n\}/g, String(number)).replace(/"/g, '\\"');
  const last = grid.lanes[grid.lanes.length - 1];
  const at = last ? last.span.end : file.body!.insertAt;
  const indent = last ? indentAt(source, last.span.start) : file.body!.indent;
  return {
    id,
    edit: splice(source, [{ span: { start: at, end: at }, text: `\n\n${indent}lane ${id} "${words}" {\n${indent}}` }],
      dgm('diagram.did.addLane')),
  };
}

/**
 * What taking these shapes away does to the lanes, and which of them that
 * already takes care of: an entry taken away leaves a blank line, so the
 * steps after it stay where they are. A group at a step goes when what it
 * holds goes (with or without it named), or, named, when it holds one shape,
 * which then takes its place. A
 * lane goes whole — refused while it holds a shape that is staying.
 */
export function laneRemoval(
  file: DiagramFile, source: string, going: ReadonlySet<string>,
): { changes: Change[]; handled: Set<string> } {
  const handled = new Set<string>();
  const grid = file.grid;
  if (!grid) return { changes: [], handled };
  const changes: Change[] = [];
  const byId = new Map(file.nodes.map(n => [n.id, n]));
  for (const lane of grid.lanes) {
    if (going.has(lane.id)) {
      if (lane.entries.some(entry => !going.has(entry.id))) {
        throw new DiagramEditError(dgm('diagram.edit.laneNotEmpty', { id: lane.id }));
      }
      changes.push(whole(source, lane.span, ''));
      handled.add(lane.id);
      for (const entry of lane.entries) {
        handled.add(entry.id);
        for (const member of byId.get(entry.id)?.children ?? []) handled.add(member);
      }
      continue;
    }
    for (const entry of lane.entries) {
      const node = byId.get(entry.id);
      // A group whose shapes all go goes with them: left behind, it would be
      // an empty frame holding the step.
      const emptied = node?.shape === 'group' && node.children.length > 0
        && node.children.every(member => going.has(member));
      if (!going.has(entry.id) && !emptied) continue;
      handled.add(entry.id);
      if (node?.shape === 'group') {
        const staying = node.children.filter(member => !going.has(member));
        for (const member of node.children) handled.add(member);
        if (staying.length > 1) throw new DiagramEditError(dgm('diagram.edit.groupInStepStays', { id: entry.id }));
        if (staying.length === 1) {
          // The one shape left takes the group's place, at its step.
          const one = byId.get(staying[0]!)!;
          changes.push({ span: lines(source, entry.span), text: `${lane.indent}${sliceBytes(source, one.span.start, one.span.end)}\n` });
          continue;
        }
      }
      changes.push({ span: lines(source, entry.span), text: '\n' });
    }
  }
  return { changes, handled };
}

/** Whether a group is one of a swim's own: a lane, or shapes side by side at a step. */
export const isSwimGroup = (node: Node | undefined): boolean =>
  node?.lane === true || (node?.shape === 'group' && node.inCell === true);

/** The span of a step's group's first line: `group prep "出荷準備" {`. */
export function groupHead(source: string, node: Node): ByteSpan {
  const text = sliceBytes(source, node.span.start, node.span.end);
  const end = text.indexOf('\n');
  return { start: node.span.start, end: end < 0 ? node.span.end : node.span.start + new TextEncoder().encode(text.slice(0, end)).length };
}
