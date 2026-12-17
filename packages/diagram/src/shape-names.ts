// The shapes written by name (`@{ shape: doc, label: "…" }`) rather than with
// a bracket pair: the name dgm writes, and the shape Mermaid draws for it.
//
// Mermaid 11 names most of the flowchart set; the ones it lacks (the end of a
// loop, the off-page connector, sort, parallel mode, the gauge) are dgm's own
// names, and a Mermaid export draws them as the nearest shape it has.

import type { ShapeKind } from './model.js';

export interface ShapeName {
  /** The name dgm writes. */
  readonly name: string;
  /** Mermaid's name for it; absent where Mermaid has no such shape. */
  readonly mermaid?: string;
}

export const SHAPE_NAMES: Readonly<Partial<Record<ShapeKind, ShapeName>>> = {
  document: { name: 'doc', mermaid: 'doc' },
  documents: { name: 'docs', mermaid: 'docs' },
  gauge: { name: 'gauge' },
  'loop-start': { name: 'loop-start', mermaid: 'notch-pent' },
  // Mermaid has the loop limit one way up only.
  'loop-end': { name: 'loop-end', mermaid: 'notch-pent' },
  'manual-input': { name: 'manual-input', mermaid: 'sl-rect' },
  display: { name: 'display', mermaid: 'curv-trap' },
  'off-page': { name: 'off-page' },
  annotation: { name: 'comment', mermaid: 'brace' },
  parallel: { name: 'parallel' },
  delay: { name: 'delay', mermaid: 'delay' },
  collate: { name: 'collate', mermaid: 'hourglass' },
  extract: { name: 'extract', mermaid: 'tri' },
  merge: { name: 'merge', mermaid: 'flip-tri' },
  sort: { name: 'sort' },
};

/**
 * The names a reader takes for a shape: dgm's own and Mermaid's, with the
 * long forms Mermaid also reads. A flowchart copied from Mermaid reads as written.
 */
export const NAMED_SHAPES: Readonly<Record<string, ShapeKind>> = {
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
  // Mermaid's trapezoids: wide at the bottom ("priority action"), and wide at
  // the top, which is the flowchart's manual operation.
  'trap-b': 'trapezoid', trapezoid: 'trapezoid', 'trapezoid-bottom': 'trapezoid', priority: 'trapezoid',
  'trap-t': 'manual', 'inv-trapezoid': 'manual', 'trapezoid-top': 'manual', manual: 'manual',
  doc: 'document', document: 'document',
  docs: 'documents', documents: 'documents', 'st-doc': 'documents', 'stacked-document': 'documents',
  'loop-start': 'loop-start', 'notch-pent': 'loop-start', 'loop-limit': 'loop-start', 'notched-pentagon': 'loop-start',
  'loop-end': 'loop-end',
  'manual-input': 'manual-input', 'sl-rect': 'manual-input', 'sloped-rectangle': 'manual-input',
  display: 'display', 'curv-trap': 'display', 'curved-trapezoid': 'display',
  'off-page': 'off-page', 'off-page-connector': 'off-page',
  comment: 'annotation', annotation: 'annotation', brace: 'annotation', 'brace-l': 'annotation',
  parallel: 'parallel',
  delay: 'delay', 'half-rounded-rectangle': 'delay',
  collate: 'collate', hourglass: 'collate',
  extract: 'extract', tri: 'extract', triangle: 'extract',
  merge: 'merge', 'flip-tri': 'merge', 'flipped-triangle': 'merge',
  sort: 'sort',
  text: 'text',
  // dgm's own: Mermaid has no shape that is filled part of the way.
  gauge: 'gauge',
};

/** How a shape written by name opens and closes around its label; undefined for one with a bracket pair. */
export function namedPair(shape: ShapeKind): readonly [string, string] | undefined {
  const named = SHAPE_NAMES[shape];
  return named === undefined ? undefined : [`@{ shape: ${named.name}, label: "`, '" }'];
}
