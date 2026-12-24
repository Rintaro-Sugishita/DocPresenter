// The engine that ships with the tool: a layered layout.
//
// Rank by longest path, order each rank by the average position of its
// neighbours, then space the ranks out along the flow. It is not TALA, but it
// is deterministic, which is what a diff needs: the same file has to give the
// same drawing on every machine and in every build, or a pin stops meaning
// anything and the picture in a review stops matching the one in the PDF.
//
// Everything here is worked out along the flow and across it, so one piece of
// code serves all four directions; a reversed flow is the same layout read
// from the far end.

import {
  registerLayoutEngine,
  type GraphEdge, type GraphLayout, type GraphToLayOut, type LayoutEngine,
} from './engine.js';
import type { Point } from './model.js';

export const LAYERED_ENGINE = 'layered';

export const layeredEngine: LayoutEngine = {
  name: LAYERED_ENGINE,
  arrange: layered,
};

registerLayoutEngine(layeredEngine);

function layered<E extends GraphEdge>(graph: GraphToLayOut<E>): GraphLayout<E> {
  const { ids, edges, size: sizeOf, axis, gap } = graph;
  const forward = forwardEdges(ids, edges);

  const rank = new Map<string, number>(ids.map(id => [id, 0]));
  for (let pass = 0; pass < ids.length; pass++) {
    let moved = false;
    for (const edge of forward) {
      const next = rank.get(edge.from)! + 1;
      if (rank.get(edge.to)! < next) { rank.set(edge.to, next); moved = true; }
    }
    if (!moved) break;
  }

  const ranks: string[][] = [];
  for (const id of ids) {
    const r = rank.get(id)!;
    (ranks[r] ??= []).push(id);
  }
  for (let i = 0; i < ranks.length; i++) ranks[i] ??= [];

  orderRanks(ranks, forward);

  // `along` is the way the flow runs, `side` the way a rank spreads.
  const along = (id: string): number => (axis.across ? sizeOf(id).width : sizeOf(id).height);
  const side = (id: string): number => (axis.across ? sizeOf(id).height : sizeOf(id).width);
  const centre = lineUp(ranks, forward, rank, side, gap.node);
  const flat = new Map<string, { along: number; side: number }>();
  let at = 0;
  for (const row of ranks) {
    const deepest = row.reduce((h, id) => Math.max(h, along(id)), 0);
    for (const id of row) {
      flat.set(id, {
        along: Math.round(at + (deepest - along(id)) / 2),
        side: Math.round(centre.get(id)! - side(id) / 2),
      });
    }
    at += deepest + gap.rank;
  }
  const length = Math.max(0, at - gap.rank);

  const positions = new Map<string, Point>();
  for (const [id, one] of flat) {
    const main = axis.reversed ? length - one.along - along(id) : one.along;
    positions.set(id, axis.across ? { x: main, y: one.side } : { x: one.side, y: main });
  }

  // The computed coordinates start at the origin so that a pinned coordinate,
  // which a human reads off the drawing, means the same thing in both layers.
  const all = [...positions.values()];
  const minX = Math.min(...all.map(p => p.x), 0);
  const minY = Math.min(...all.map(p => p.y), 0);
  let width = 0;
  let height = 0;
  for (const [id, p] of positions) {
    const moved = { x: p.x - minX, y: p.y - minY };
    positions.set(id, moved);
    width = Math.max(width, moved.x + sizeOf(id).width);
    height = Math.max(height, moved.y + sizeOf(id).height);
  }

  const back = new Set(edges.filter(edge => rank.get(edge.to)! < rank.get(edge.from)!));
  return { positions, width, height, back };
}

/**
 * The edges the ranking follows: all of them but the ones that would close a
 * cycle. A connection to a group stands for several edges here, one to each
 * shape it holds, and they go one way together — taking some of `g1 --> g2`
 * and some of `g2 --> g1` would interleave the two groups. So a connection is
 * taken whole or set aside whole: first the ones the walk below finds going
 * forward, then the rest, each only if none of its edges closes a cycle.
 */
function forwardEdges<E extends GraphEdge>(ids: readonly string[], edges: readonly E[]): E[] {
  const closing = backEdges(ids, edges);
  const whole = new Map<unknown, E[]>();
  for (const edge of edges) {
    const key = edge.together ?? edge;
    const list = whole.get(key);
    if (list) list.push(edge); else whole.set(key, [edge]);
  }
  const sets = [...whole.values()];
  const order = [
    ...sets.filter(list => !list.some(e => closing.has(e))),
    ...sets.filter(list => list.some(e => closing.has(e))),
  ];

  const next = new Map<string, string[]>();
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set([from]);
    const queue = [from];
    while (queue.length > 0) {
      const at = queue.shift()!;
      if (at === to) return true;
      for (const one of next.get(at) ?? []) if (!seen.has(one)) { seen.add(one); queue.push(one); }
    }
    return false;
  };
  const out: E[] = [];
  for (const list of order) {
    if (list.some(e => e.from === e.to || reaches(e.to, e.from))) continue;
    for (const e of list) {
      const after = next.get(e.from);
      if (after) after.push(e.to); else next.set(e.from, [e.to]);
      out.push(e);
    }
  }
  return out;
}

/** The edges that close a cycle; ranking through them would never terminate. */
function backEdges<E extends GraphEdge>(ids: readonly string[], edges: readonly E[]): Set<E> {
  const out = new Map<string, E[]>();
  for (const edge of edges) {
    const list = out.get(edge.from);
    if (list) list.push(edge); else out.set(edge.from, [edge]);
  }

  const found = new Set<E>();
  const visiting = new Set<string>();
  const done = new Set<string>();
  const walk = (id: string): void => {
    visiting.add(id);
    for (const edge of out.get(id) ?? []) {
      if (visiting.has(edge.to)) found.add(edge);
      else if (!done.has(edge.to)) walk(edge.to);
    }
    visiting.delete(id);
    done.add(id);
  };
  const targets = new Set(edges.map(e => e.to));
  for (const id of ids) if (!targets.has(id) && !done.has(id)) walk(id);
  for (const id of ids) if (!done.has(id)) walk(id);
  return found;
}

/** Barycenter sweeps: a node sits above the average of what it points at. */
function orderRanks(ranks: string[][], edges: readonly GraphEdge[]): void {
  const neighbours = (id: string, up: boolean): string[] =>
    edges.filter(e => (up ? e.to : e.from) === id).map(e => (up ? e.from : e.to));

  for (let sweep = 0; sweep < 4; sweep++) {
    const up = sweep % 2 === 0;
    const sequence = up ? ranks.map((_, i) => i) : ranks.map((_, i) => ranks.length - 1 - i);
    for (const r of sequence) {
      const fixed = up ? ranks[r - 1] : ranks[r + 1];
      if (!fixed) continue;
      const index = new Map(fixed.map((id, i) => [id, i]));
      const row = ranks[r]!;
      const original = new Map(row.map((id, i) => [id, i]));
      const key = (id: string): number => {
        const near = neighbours(id, up).map(n => index.get(n)).filter((i): i is number => i !== undefined);
        if (near.length === 0) return original.get(id)!;
        return near.reduce((x, y) => x + y, 0) / near.length;
      };
      row.sort((a, b) => key(a) - key(b));
    }
  }
}

/** How many times the ranks are gone down and up; it settles in fewer. */
const SWEEPS = 6;
/** How much more a link that is the only one at both its ends counts: nothing else asks it to turn. */
const ONLY_LINK = 8;

/**
 * Where the middle of each shape goes across the flow.
 *
 * Every rank spread round one centre line is where this starts, and what makes
 * a line turn for no reason: a shape beside another in its rank is pushed off
 * the line of the one shape it follows. So each rank is moved, a rank at a
 * time, down and then up, to stand in line with what its shapes are joined to,
 * in the order they have and never closer than the gap. Of the arrangements
 * gone through, the one with the fewest lines that have to turn is kept — the
 * first of them, so a drawing nothing improves stays as it was.
 */
function lineUp(
  ranks: readonly (readonly string[])[], edges: readonly GraphEdge[], rank: ReadonlyMap<string, number>,
  side: (id: string) => number, gap: number,
): Map<string, number> {
  const centre = new Map<string, number>();
  for (const row of ranks) {
    let across = -(row.reduce((sum, id) => sum + side(id), 0) + gap * Math.max(0, row.length - 1)) / 2;
    for (const id of row) {
      centre.set(id, across + side(id) / 2);
      across += side(id) + gap;
    }
  }

  const before = new Map<string, Set<string>>();
  const after = new Map<string, Set<string>>();
  const put = (into: Map<string, Set<string>>, id: string, other: string): void => {
    const set = into.get(id);
    if (set) set.add(other); else into.set(id, new Set([other]));
  };
  // A line past a rank goes round what is there wherever its ends are, so
  // only those to the next rank can be made straight by moving a shape.
  const next = edges.filter(edge => rank.get(edge.to)! - rank.get(edge.from)! === 1);
  for (const edge of next) { put(after, edge.from, edge.to); put(before, edge.to, edge.from); }

  const cost = (): readonly [number, number] => {
    let turns = 0;
    let off = 0;
    for (const [from, all] of after) {
      for (const to of all) {
        const by = Math.abs(centre.get(from)! - centre.get(to)!);
        if (by >= 1) turns++;
        off += by;
      }
    }
    return [turns, off];
  };

  let best = new Map(centre);
  let least = cost();
  for (let sweep = 0; sweep < SWEEPS * 2; sweep++) {
    const down = sweep % 2 === 0;
    const near = down ? before : after;
    const back = down ? after : before;
    for (const row of down ? ranks : [...ranks].reverse()) {
      const wanted = row.map(id => {
        const others = [...near.get(id) ?? []];
        // Nothing on that side: it stays, and gives way to those that have something.
        if (others.length === 0) return { at: centre.get(id)!, weight: 0.01 };
        const only = others.length === 1 && back.get(others[0]!)?.size === 1;
        return { at: median(others.map(one => centre.get(one)!)), weight: only ? ONLY_LINK : 1 };
      });
      const placed = apart(wanted, row.map(side), gap);
      row.forEach((id, i) => centre.set(id, placed[i]!));
    }
    const now = cost();
    if (now[0] < least[0] || (now[0] === least[0] && now[1] < least[1] - 1)) {
      best = new Map(centre);
      least = now;
    }
  }
  return best;
}

/** The middle one; of an even number, half way between the two in the middle. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

/**
 * The places nearest the wanted ones that keep a rank's order and its gaps.
 * Shapes that would run into each other are taken as one block, which goes to
 * the weighted middle of where its members want it.
 */
function apart(
  wanted: readonly { readonly at: number; readonly weight: number }[], sizes: readonly number[], gap: number,
): number[] {
  // How far each one is from the first when they stand as close as they may.
  const offset: number[] = [];
  sizes.forEach((size, i) => offset.push(i === 0 ? 0 : offset[i - 1]! + (sizes[i - 1]! + size) / 2 + gap));
  const blocks: { sum: number; weight: number; count: number }[] = [];
  wanted.forEach((one, i) => {
    blocks.push({ sum: (one.at - offset[i]!) * one.weight, weight: one.weight, count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1]!;
      const prior = blocks[blocks.length - 2]!;
      if (prior.sum / prior.weight <= last.sum / last.weight) break;
      blocks.splice(-2, 2, { sum: prior.sum + last.sum, weight: prior.weight + last.weight, count: prior.count + last.count });
    }
  });
  const out: number[] = [];
  for (const block of blocks) {
    for (let k = 0; k < block.count; k++) out.push(block.sum / block.weight + offset[out.length]!);
  }
  return out;
}
