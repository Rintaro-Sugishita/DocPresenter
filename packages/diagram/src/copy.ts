// Copying shapes: Ctrl+C and Ctrl+V, and Ctrl held while dragging — in a
// free drawing by its pins, in a swim by its steps and lanes.
//
// A copy is the lines that make the shapes, written again under new names:
// the shape's own line, its pin moved by the offset, its look, the
// arrangement it holds and what that holds, the connections among the
// copied shapes, and a group whose members are all copied. Nothing outside
// the copy is touched, and a connection to a shape that was not copied is
// left behind — copying two boxes does not wire the copies to the rest.
//
// The lines are taken from the drawing they were copied from, which need not
// be the one they go into: the copy is held as a text and its reading, so a
// shape copied before an edit, or from another drawing, still pastes.

import { sliceBytes, type Edit } from '@docpresenter/base';
import { members } from './arrange.js';
import {
  DiagramEditError, formatPlacement, groupText, idWidth, splice, type Change,
} from './edits.js';
import type { Box } from './layout.js';
import { dgm } from './messages.js';
import type { DiagramFile } from './model.js';
import { cellFree, cellOf, placeAll, type CellAt, type Placed } from './swim-edits.js';

/** What was copied: the drawing it came from, and where its shapes were drawn there, in the file's own numbers. */
export interface Copied {
  readonly file: DiagramFile;
  readonly source: string;
  readonly ids: readonly string[];
  readonly places: ReadonlyMap<string, Box>;
}

/** What a shape's name may be made of, as the parser reads one. */
const ID_CHAR = 'A-Za-z0-9_\\u3040-\\u9fff';

/**
 * The copy written into `file`, moved by `offset`, as one edit — and the
 * names the copies of the shapes asked for were given, to pick them.
 */
export function duplicateNodes(
  file: DiagramFile, source: string, copied: Copied, offset: { readonly x: number; readonly y: number },
): { edit: Edit; ids: string[] } {
  if (!file.body) throw new DiagramEditError(dgm('diagram.edit.noBody'));
  const from = copied.file;
  const nodes = new Map(from.nodes.map(node => [node.id, node]));

  // Everything that goes with what was asked for: what a container holds,
  // what a group holds, and so on down.
  const all: string[] = [];
  const take = (id: string): void => {
    if (all.includes(id) || !nodes.has(id)) return;
    all.push(id);
    const container = from.containers.get(id);
    if (container) for (const one of members(container)) take(one);
    const node = nodes.get(id)!;
    if (node.shape === 'group') for (const one of node.children) take(one);
  };
  for (const id of copied.ids) take(id);
  if (all.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));

  // New names: the old one's stem, numbered past every name already taken.
  const renamed = newNames(file, all);
  const name = (id: string): string => renamed.get(id) ?? id;
  /** The line with its leading name changed: the rest is words, which are left alone. */
  const lead = (text: string, id: string): string => `${name(id)}${text.slice(id.length)}`;
  /** Every copied name standing as a word of its own in `text`. */
  const words = (text: string): string => text.replace(
    new RegExp(`(?<![${ID_CHAR}-])([${ID_CHAR}]+)(?![${ID_CHAR}-])`, 'gu'),
    (word: string) => name(word));

  const body: string[] = [];
  const layout: string[] = [];
  const style: string[] = [];
  const pinned = idWidth(file);
  const inside = new Set<string>();
  for (const container of from.containers.values()) {
    if (all.includes(container.id)) for (const one of members(container)) inside.add(one);
  }

  for (const id of all) {
    const node = nodes.get(id)!;
    const written = sliceBytes(copied.source, node.span.start, node.span.end);
    if (node.shape === 'group') {
      const indent = file.body.indent;
      const { close: _close, ...open } = node;
      // A block lane's copy is written on one line: the shapes it held are
      // copied as lines of their own, not inside it.
      body.push(groupText({ ...open, id: name(id) }, node.children.filter(one => all.includes(one)).map(name), indent));
    } else {
      body.push(lead(written, id));
    }

    // Where it goes: its own pin moved, or — for a shape some container not
    // copied arranged — a pin where it was drawn, moved. What a copied
    // container holds is placed by the copy of the container.
    const pin = from.layout.get(id);
    const box = copied.places.get(id);
    if (from.mode === 'free' && !inside.has(id)) {
      if (pin) {
        layout.push(formatPlacement(name(id), {
          x: pin.x + offset.x, y: pin.y + offset.y, width: pin.width, height: pin.height, z: pin.z,
        }, undefined, pinned));
      } else if (box) {
        layout.push(formatPlacement(name(id), {
          x: box.x + offset.x, y: box.y + offset.y, width: box.width, height: box.height,
        }, undefined, pinned));
      }
    }
    // A size written with no place goes with a copy a copied container holds.
    const sized = from.sizes?.get(id);
    if (sized && from.mode === 'free' && inside.has(id)) layout.push(`${name(id)} ${sized.width}x${sized.height}`);
    const container = from.containers.get(id);
    if (container) {
      // The block names the container, the page it shows and what it holds:
      // every one of those names changes. Its other words — `down`, `gap` —
      // are not names of anything copied, so they stay.
      layout.push(words(sliceBytes(copied.source, container.span.start, container.span.end)));
    }
    const look = from.styleSpans.get(id);
    if (look) style.push(lead(sliceBytes(copied.source, look.start, look.end), id));
  }

  for (const edge of from.edges) {
    if (!all.includes(edge.from) || !all.includes(edge.to)) continue;
    const text = sliceBytes(copied.source, edge.span.start, edge.span.end);
    const rest = text.slice(edge.from.length);
    // The far end is the first name after the connector.
    const to = rest.replace(new RegExp(`^(\\s*\\S*?[-.>~]\\s*)${escape(edge.to)}(?![${ID_CHAR}-])`, 'u'),
      (_: string, connector: string) => `${connector}${name(edge.to)}`);
    body.push(`${name(edge.from)}${to}`);
  }

  const changes: Change[] = [{
    span: { start: file.body.insertAt, end: file.body.insertAt },
    text: body.flatMap(line => line.split('\n')).map((line, i) => (i === 0 || !/^\s/.test(line)
      ? `\n${file.body!.indent}${line.trimStart()}` : `\n${line}`)).join(''),
  }];
  const tail: string[] = [];
  if (layout.length > 0) {
    const rows = layout.flatMap(line => line.split('\n'));
    if (file.layoutBlock) {
      changes.push({
        span: { start: file.layoutBlock.insertAt, end: file.layoutBlock.insertAt },
        // A block's inner lines keep the indent they were written with.
        text: rows.map(line => (/^\s/.test(line) ? `\n${line}` : `\n${file.layoutBlock!.indent}${line}`)).join(''),
      });
    } else {
      tail.push(`layout {\n${rows.map(line => `  ${line}`).join('\n')}\n}`);
    }
  }
  if (style.length > 0) {
    if (file.styleBlock) {
      changes.push({
        span: { start: file.styleBlock.insertAt, end: file.styleBlock.insertAt },
        text: style.map(line => `\n${file.styleBlock!.indent}${line}`).join(''),
      });
    } else {
      tail.push(`style {\n${style.map(line => `  ${line}`).join('\n')}\n}`);
    }
  }
  if (tail.length > 0) {
    const trimmed = source.replace(/\s+$/, '');
    const end = new TextEncoder().encode(trimmed).length;
    changes.push({
      span: { start: end, end: new TextEncoder().encode(source).length },
      text: `\n\n${tail.join('\n\n')}\n`,
    });
  }
  return {
    edit: splice(source, changes, dgm('diagram.did.copy')),
    ids: copied.ids.filter(id => renamed.has(id)).map(name),
  };
}

/** New names for `ids` in `file`: each one's stem, numbered past every name already taken. */
function newNames(file: DiagramFile, ids: readonly string[]): Map<string, string> {
  const taken = new Set(file.nodes.map(node => node.id));
  const renamed = new Map<string, string>();
  for (const id of ids) {
    const stem = id.replace(/\d+$/, '') || id;
    let n = 1;
    while (taken.has(`${stem}${n}`)) n++;
    taken.add(`${stem}${n}`);
    renamed.set(id, `${stem}${n}`);
  }
  return renamed;
}

/**
 * A copy in a swim (spec/dgm.md §3.6), where a shape's place is the step and
 * lane its line is written in, not a pin. Each shape, or a step's group with
 * what it holds, is written again under new names at a step `shift` away —
 * steps down and lanes across, as the copy was dragged. With no `shift` (a
 * paste) the copies go down their own lanes, to the first steps where every
 * one of them finds an empty one. The connections among the copied shapes
 * and their looks go with them; a lane is not copied.
 */
export function duplicateInSwim(
  file: DiagramFile, source: string, copied: Copied, shift?: { readonly row: number; readonly column: number },
): { edit: Edit; ids: string[] } {
  if (!file.grid || !file.body) throw new DiagramEditError(dgm('diagram.edit.notSwim'));
  const from = copied.file;
  const nodes = new Map(from.nodes.map(node => [node.id, node]));
  const stepGroupOf = (id: string): string | undefined =>
    from.nodes.find(node => node.shape === 'group' && node.lane !== true && node.children.includes(id))?.id;
  // What is written again: each shape asked for, or its step's group when
  // that is asked for too — and never a lane.
  const asked = copied.ids.filter(id => nodes.has(id) && nodes.get(id)!.lane !== true);
  const entries = [...new Set(asked.filter(id => {
    const group = stepGroupOf(id);
    return group === undefined || !asked.includes(group);
  }))];
  if (entries.length === 0) throw new DiagramEditError(dgm('diagram.edit.noChange'));
  const all = entries.flatMap(id => {
    const node = nodes.get(id)!;
    return node.shape === 'group' ? [id, ...node.children] : [id];
  });
  const renamed = newNames(file, all);
  const name = (id: string): string => renamed.get(id) ?? id;
  /** A line with its leading name changed, when it starts with one of `ids`; the rest is words. */
  const lead = (line: string, ids: readonly string[]): string => {
    const text = line.trimStart();
    const id = ids.find(one => text.startsWith(one) && !new RegExp(`^${escape(one)}[${ID_CHAR}-]`, 'u').test(text));
    return id === undefined ? line : `${line.slice(0, line.length - text.length)}${name(id)}${text.slice(id.length)}`;
  };

  const texts = entries.map(id => {
    const node = nodes.get(id)!;
    const written = sliceBytes(copied.source, node.span.start, node.span.end);
    if (node.shape !== 'group') return lead(written, [id]);
    const [head = '', ...rest] = written.split('\n');
    return [head.replace(/^(\s*group\s+)(\S+)/u, (_: string, word: string) => `${word}${name(id)}`),
      ...rest.map(line => lead(line, node.children))].join('\n');
  });
  const lanes = file.grid.lanes.length;
  const origins: CellAt[] = entries.map(id => cellOf(from, id) ?? { row: 0, column: 0 });
  let by = shift;
  if (!by) {
    let down = 1;
    while (!origins.every(at => cellFree(file, { row: at.row + down, column: Math.min(at.column, lanes - 1) }))) down++;
    by = { row: down, column: 0 };
  }
  const placed: Placed[] = entries.map((_, i) => ({
    at: { row: origins[i]!.row + by.row, column: shift ? origins[i]!.column + by.column : Math.min(origins[i]!.column, lanes - 1) },
    text: texts[i]!,
  }));
  const changes: Change[] = placeAll(file, source, placed, [...renamed.values()]);

  // The connections among the copied shapes, after the lanes with the others.
  const lines: string[] = [];
  for (const edge of from.edges) {
    if (!all.includes(edge.from) || !all.includes(edge.to)) continue;
    const text = sliceBytes(copied.source, edge.span.start, edge.span.end);
    const rest = text.slice(edge.from.length);
    const to = rest.replace(new RegExp(`^(\\s*\\S*?[-.>~]\\s*)${escape(edge.to)}(?![${ID_CHAR}-])`, 'u'),
      (_: string, connector: string) => `${connector}${name(edge.to)}`);
    lines.push(`${name(edge.from)}${to}`);
  }
  if (lines.length > 0) {
    changes.push({
      span: { start: file.body.insertAt, end: file.body.insertAt },
      text: lines.map(line => `\n${file.body!.indent}${line.trimStart()}`).join(''),
    });
  }
  const style: string[] = [];
  for (const id of all) {
    const look = from.styleSpans.get(id);
    if (look) style.push(`${name(id)}${sliceBytes(copied.source, look.start, look.end).slice(id.length)}`);
  }
  if (style.length > 0) {
    if (file.styleBlock) {
      changes.push({
        span: { start: file.styleBlock.insertAt, end: file.styleBlock.insertAt },
        text: style.map(line => `\n${file.styleBlock!.indent}${line}`).join(''),
      });
    } else {
      const trimmed = source.replace(/\s+$/, '');
      changes.push({
        span: { start: new TextEncoder().encode(trimmed).length, end: new TextEncoder().encode(source).length },
        text: `\n\nstyle {\n${style.map(line => `  ${line}`).join('\n')}\n}\n`,
      });
    }
  }
  return {
    edit: splice(source, changes, dgm('diagram.did.copy')),
    ids: entries.map(name),
  };
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
