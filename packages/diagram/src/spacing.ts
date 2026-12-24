// Equal gaps: where a dragged shape stands as far from its neighbour as two
// others stand from each other, or half way between the two it is between.
//
// Worked out along one axis at a time, among the shapes in the same row (or
// column) as the one being moved, the way PowerPoint's smart guides are.

import type { Box } from './layout.js';

/** One gap that is equal to the others, along the axis it was asked for. */
export interface Gap { readonly from: number; readonly to: number }

export interface Spacing {
  /** Where the moved shape starts, for the gaps to be equal. */
  readonly start: number;
  /** Every gap that is then the same, the moved shape's own included. */
  readonly gaps: readonly Gap[];
}

/** Two gaps this close are one gap: a file holds whole numbers, and halves are rounded. */
const SAME = 1;

type Area = Pick<Box, 'x' | 'y' | 'width' | 'height'>;

/**
 * The nearest place within `reach` of where `moved` is that makes its gaps
 * equal, or undefined. A shape round the moved one (a frame) is not a
 * neighbour, and what a neighbour holds is part of that neighbour.
 */
export function equalSpacing(
  moved: Area, others: readonly Area[], axis: 'x' | 'y', reach: number,
): Spacing | undefined {
  const start = (box: Area): number => (axis === 'x' ? box.x : box.y);
  const size = (box: Area): number => (axis === 'x' ? box.width : box.height);
  const end = (box: Area): number => start(box) + size(box);
  const side = (box: Area): number => (axis === 'x' ? box.y : box.x);
  const depth = (box: Area): number => (axis === 'x' ? box.height : box.width);
  const holds = (outer: Area, inner: Area): boolean => outer.x <= inner.x && outer.y <= inner.y
    && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;

  const inRow = others.filter(box => size(box) > 0 && depth(box) > 0 && !holds(box, moved)
    && side(box) < side(moved) + depth(moved) && side(moved) < side(box) + depth(box));
  const row = inRow
    .filter((box, at) => !inRow.some((other, i) => i !== at && holds(other, box) && !(holds(box, other) && i > at)))
    .sort((a, b) => start(a) - start(b));

  const own = start(moved);
  const middle = own + size(moved) / 2;
  const before = row.filter(box => start(box) + size(box) / 2 < middle).sort((a, b) => end(b) - end(a))[0];
  const after = row.filter(box => start(box) + size(box) / 2 >= middle)[0];

  // The gaps there are already, between shapes next to each other.
  const between: Gap[] = [];
  for (let i = 0; i + 1 < row.length; i++) {
    const [a, b] = [row[i]!, row[i + 1]!];
    // The two the moved shape is between have no gap of their own: it is in it.
    if (a === before && b === after) continue;
    if (start(b) > end(a)) between.push({ from: end(a), to: start(b) });
  }

  const places: number[] = [];
  if (before && after) {
    const room = start(after) - end(before) - size(moved);
    if (room > 0) places.push(end(before) + room / 2);
  }
  for (const gap of between) {
    if (before) places.push(end(before) + (gap.to - gap.from));
    if (after) places.push(start(after) - (gap.to - gap.from) - size(moved));
  }
  const best = places
    .filter(at => Math.abs(at - own) <= reach)
    .sort((a, b) => Math.abs(a - own) - Math.abs(b - own))[0];
  if (best === undefined) return undefined;

  const mine: Gap[] = [
    ...(before && best > end(before) ? [{ from: end(before), to: best }] : []),
    ...(after && start(after) > best + size(moved) ? [{ from: best + size(moved), to: start(after) }] : []),
  ];
  const same = (a: Gap, b: Gap): boolean => Math.abs((a.to - a.from) - (b.to - b.from)) <= SAME;
  // What the place was chosen for: a gap of its own that another one matches.
  const matched = mine.find(gap => [...between, ...mine].some(other => other !== gap && same(other, gap)));
  if (!matched) return undefined;
  return { start: best, gaps: [...between, ...mine].filter(gap => same(gap, matched)) };
}
