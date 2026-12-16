// A gauge: a rectangle filled part of the way, from one side.
//
// How far is written in the shape's style — `cpu { level: 60%, level-from: bottom }` —
// so the figure changes as one line of the style, and the semantics say only
// that the shape is a gauge. The filled part is drawn over the shape's ground
// and under its words, inside its outline.

/** The side a gauge fills from. */
export type LevelSide = 'left' | 'right' | 'top' | 'bottom';

export const LEVEL_SIDES: readonly LevelSide[] = ['left', 'right', 'top', 'bottom'];

/** The colour the filled part takes when the style names none. */
export const LEVEL_FILL = '#9cc3ea';

/**
 * How full a gauge is, from 0 to 1: `level: 60%`, `level: 60` or `level: 0.6`
 * (a number up to 1 is a fraction). Kept inside 0–1; undefined when not written
 * or not a number, and the gauge is then empty.
 */
export function levelOf(style: ReadonlyMap<string, string> | undefined): number | undefined {
  const value = style?.get('level')?.trim();
  const found = value === undefined ? undefined : /^(\d+(?:\.\d+)?)\s*(%)?$/.exec(value);
  if (!found) return undefined;
  const number = Number(found[1]);
  const fraction = found[2] === '%' || number > 1 ? number / 100 : number;
  return Math.min(1, Math.max(0, fraction));
}

/** The side a gauge fills from: `level-from: left` (the default), `right`, `top` or `bottom`. */
export function levelSideOf(style: ReadonlyMap<string, string> | undefined): LevelSide {
  const value = style?.get('level-from')?.trim().toLowerCase();
  return LEVEL_SIDES.find(side => side === value) ?? 'left';
}

/**
 * The colour of the filled part: `level-fill: #e57373`, or the gauge's own —
 * as a CSS variable with the light colour behind it, so a dark screen can
 * give it a dimmer one (base/view/dark.ts) and a page or a PDF gets this.
 */
export function levelFillOf(style: ReadonlyMap<string, string> | undefined): string {
  const value = style?.get('level-fill')?.trim();
  return value !== undefined && /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(value) ? value : `var(--dp-gauge-fill, ${LEVEL_FILL})`;
}

/** The part of a box a level fills, from the side given. */
export function levelBox(
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  level: number, side: LevelSide,
): { x: number; y: number; width: number; height: number } {
  const { x, y, width, height } = box;
  switch (side) {
    case 'left': return { x, y, width: width * level, height };
    case 'right': return { x: x + width * (1 - level), y, width: width * level, height };
    case 'top': return { x, y, width, height: height * level };
    case 'bottom': return { x, y: y + height * (1 - level), width, height: height * level };
  }
}
