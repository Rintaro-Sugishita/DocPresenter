// What an author has fixed by hand: which shapes have a place written for
// them, which a size, and which are locked. Everything else is worked out on
// every render, and moves when the drawing around it changes.

import type { DiagramFile } from './model.js';

export interface Fixed {
  readonly place: boolean;
  readonly size: boolean;
  readonly locked: boolean;
}

/** What is written for one shape in the layout section; undefined when nothing is. */
export function fixedOf(file: DiagramFile, id: string): Fixed | undefined {
  const pin = file.layout.get(id);
  const sized = file.sizes?.get(id);
  if (!pin && !sized) return undefined;
  return {
    place: pin !== undefined,
    size: sized !== undefined || pin?.width !== undefined || pin?.height !== undefined,
    locked: pin?.locked === true,
  };
}
