// A note: words about a shape or a group, in a balloon beside it — not a shape of its own.
//
// Written in the shape's style rule, `api { note: "JWT を検証する" }`, so the
// drawing's own lines do not change when a note is added, and nothing in the
// semantics has to know about it. The value is quoted: a note is a sentence,
// with commas and braces in it, where every other value of a style is a word.

import type { DiagramFile } from './model.js';

/**
 * The declarations inside a style rule's braces, split at the commas and
 * semicolons that are not inside a quoted value.
 */
export function splitDeclarations(inside: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < inside.length; i++) {
    const char = inside[i]!;
    if (quoted && char === '\\' && i + 1 < inside.length) { current += char + inside[++i]!; continue; }
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === ',' || char === ';')) { parts.push(current); current = ''; continue; }
    current += char;
  }
  parts.push(current);
  return parts;
}

/**
 * A style rule's line: the id, and what is between its braces. Braces inside
 * a quoted value belong to the value.
 */
export const STYLE_RULE_LINE = /^([A-Za-z0-9_぀-鿿]+)\s*\{((?:[^}"]|"(?:[^"\\]|\\.)*")*)\}\s*$/;

/** The words of a shape's note, if it has one: the quoted value read back. */
export function noteOf(style: ReadonlyMap<string, string> | undefined): string | undefined {
  const value = style?.get('note');
  if (value === undefined) return undefined;
  const quoted = /^"((?:[^"\\]|\\.)*)"$/.exec(value);
  const text = quoted ? quoted[1]!.replace(/\\(["\\])/g, '$1') : value;
  return text.trim() === '' ? undefined : text;
}

/**
 * Where a note's balloon was put by hand: its top-left corner from its shape's
 * top-left corner, in drawing units (`note-at: 40 -60`). Kept relative to the
 * shape, so the balloon goes with the shape when the shape moves. Undefined
 * when it was not moved, and it goes where a renderer puts a note.
 */
export function noteOffset(style: ReadonlyMap<string, string> | undefined): { x: number; y: number } | undefined {
  const value = style?.get('note-at');
  const found = value === undefined ? undefined : /^(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/.exec(value.trim());
  return found ? { x: Number(found[1]), y: Number(found[2]) } : undefined;
}

/** A balloon's place as `note-at` writes it. */
export function noteOffsetValue(at: { x: number; y: number }): string {
  return `${Math.round(at.x)} ${Math.round(at.y)}`;
}

/** A note's words as the style rule writes them: quoted, a quote as `\"`. */
export function noteValue(text: string): string {
  return `"${text.replace(/\\(?!n)/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Whether any shape of the drawing has a note. */
export function hasNotes(file: DiagramFile): boolean {
  return [...file.style.values()].some(style => noteOf(style) !== undefined);
}

/**
 * The drawing without its notes: what is printed or put on a slide when the
 * notes are not wanted there. Only the style changes; the boxes it lays out
 * to are the same but for the room the balloons took.
 */
export function withoutNotes(file: DiagramFile): DiagramFile {
  if (!hasNotes(file)) return file;
  const style = new Map([...file.style].map(([id, rule]) => {
    if (!rule.has('note')) return [id, rule] as const;
    const rest = new Map(rule);
    rest.delete('note');
    rest.delete('note-at');
    return [id, rest] as const;
  }));
  return { ...file, style };
}
