// The colours offered beside the ready ones: those this drawing uses already,
// and those the author chose last. The arithmetic of the picker is here too,
// apart from its screen.

import { sliceBytes } from '@docpresenter/base';
import type { DiagramFile } from './model.js';

/** How many of each are offered. */
const MOST = 12;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#ABC`, `abc` or `#aabbcc` as `#aabbcc`; undefined for anything else. */
export function normalColour(text: string): string | undefined {
  const written = text.trim().replace(/^(?!#)/, '#').toLowerCase();
  if (!HEX.test(written)) return undefined;
  return written.length === 7 ? written : `#${[...written.slice(1)].map(one => one + one).join('')}`;
}

/**
 * The colours written in the drawing's own text — its style rules and its
 * words — the most used first. A library's colours are not among them: they
 * are the library's.
 */
export function coloursIn(file: DiagramFile, source: string): string[] {
  const counts = new Map<string, number>();
  const count = (text: string, pattern: RegExp): void => {
    for (const found of text.matchAll(pattern)) {
      const colour = normalColour(found[1]!);
      if (colour) counts.set(colour, (counts.get(colour) ?? 0) + 1);
    }
  };
  for (const span of file.styleSpans.values()) {
    count(sliceBytes(source, span.start, span.end), /:\s*(#[0-9a-f]{6}|#[0-9a-f]{3})(?![0-9a-f])/gi);
  }
  count(source, /\{color=(#[0-9a-f]{6}|#[0-9a-f]{3})\}/gi);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, MOST).map(([colour]) => colour);
}

let recent: readonly string[] = [];
let keep: ((colours: readonly string[]) => void) | undefined;

/** The colours chosen last, the newest first. */
export function recentColours(): readonly string[] {
  return recent;
}

/**
 * The colours the host remembered from before, and how it is told of new ones.
 * Without a host to keep them they last as long as the page.
 */
export function useRecentColours(colours: readonly unknown[] | undefined, onChange?: (colours: readonly string[]) => void): void {
  recent = [...new Set((colours ?? [])
    .map(one => (typeof one === 'string' ? normalColour(one) : undefined))
    .filter(one => one !== undefined))].slice(0, MOST);
  if (onChange) keep = onChange;
}

/** Puts a colour just chosen at the front. */
export function rememberColour(colour: string): void {
  const one = normalColour(colour);
  if (!one || recent[0] === one) return;
  recent = [one, ...recent.filter(other => other !== one)].slice(0, MOST);
  keep?.(recent);
}

export interface Hsv {
  /** 0–360. */
  readonly h: number;
  /** 0–1. */
  readonly s: number;
  /** 0–1. */
  readonly v: number;
}

export function rgbOf(colour: string): [number, number, number] {
  const hex = normalColour(colour) ?? '#000000';
  return [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
}

export function hexOf(rgb: readonly number[]): string {
  return `#${rgb.map(one => Math.max(0, Math.min(255, Math.round(one || 0))).toString(16).padStart(2, '0')).join('')}`;
}

export function hsvOf(colour: string): Hsv {
  const [r, g, b] = rgbOf(colour).map(one => one / 255) as [number, number, number];
  const v = Math.max(r, g, b);
  const range = v - Math.min(r, g, b);
  const h = range === 0 ? 0
    : v === r ? ((g - b) / range + 6) % 6
      : v === g ? (b - r) / range + 2
        : (r - g) / range + 4;
  return { h: h * 60, s: v === 0 ? 0 : range / v, v };
}

export function colourOf({ h, s, v }: Hsv): string {
  const part = (n: number): number => {
    const k = (n + h / 60) % 6;
    return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return hexOf([part(5), part(3), part(1)]);
}
