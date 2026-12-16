// The files being edited in the page, and what has changed in them.
//
// The editing screen works on text with LF line ends (as the VS Code screen
// does: ranges are measured on LF). A file is kept twice: as it was read,
// exactly, which is what a save is checked against, and as it is now. Saving
// gives each changed file back its own line ends, so a file that was CRLF
// stays CRLF and its diff shows only what was edited.

import { toLf } from '@docpresenter/base';
import type { EditTarget, FileChange, SaveNote, SaveResult } from './target.js';

export class EditSession {
  /** Each file as it was read (or last saved); undefined for one that was not there. */
  private readonly base = new Map<string, string | undefined>();
  /** Each file as it is now, LF; undefined once deleted. Only files touched or read are here. */
  private readonly now = new Map<string, string | undefined>();
  /** Pictures brought in and not saved yet. */
  private readonly pictures = new Map<string, Uint8Array>();

  constructor(readonly target: EditTarget) {}

  /** Takes a file in as it was read. A file already taken in is kept as it is now. */
  load(path: string, raw: string | undefined): void {
    if (this.base.has(path)) return;
    this.base.set(path, raw);
    this.now.set(path, raw === undefined ? undefined : toLf(raw));
  }

  /** Whether a file has been taken in (read, made or deleted). */
  has(path: string): boolean {
    return this.now.has(path);
  }

  /** A file as it is now, LF. */
  text(path: string): string | undefined {
    return this.now.get(path);
  }

  /** Every path that holds a file now. */
  paths(): string[] {
    return [...this.now].filter(([, text]) => text !== undefined).map(([path]) => path);
  }

  /** Changes a file, or makes one. */
  set(path: string, text: string): void {
    if (!this.base.has(path)) this.base.set(path, undefined);
    this.now.set(path, toLf(text));
  }

  remove(path: string): void {
    if (!this.base.has(path)) this.base.set(path, undefined);
    this.now.set(path, undefined);
    this.pictures.delete(path);
  }

  /** A picture brought in, written with the next save. */
  addPicture(path: string, bytes: Uint8Array): void {
    if (!this.base.has(path)) this.base.set(path, undefined);
    this.pictures.set(path, bytes);
  }

  /** Moves a file (or a picture) to another path. */
  move(from: string, to: string): void {
    const picture = this.pictures.get(from);
    const text = this.now.get(from);
    this.remove(from);
    if (picture) this.addPicture(to, picture);
    else if (text !== undefined) this.set(to, text);
  }

  /** The files as a save would leave them, each with what it was based on. */
  changes(): FileChange[] {
    const changes: FileChange[] = [];
    for (const [path, bytes] of this.pictures) changes.push({ path, bytes, base: this.base.get(path) });
    for (const [path, text] of this.now) {
      if (this.pictures.has(path)) continue;
      const base = this.base.get(path);
      if (text === undefined) {
        if (base !== undefined) changes.push({ path, base });
        continue;
      }
      if (base !== undefined && toLf(base) === text) continue;
      changes.push({ path, text: withLineEnds(text, base), base });
    }
    return changes.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Whether anything is not saved. */
  get dirty(): boolean {
    return this.changes().length > 0;
  }

  /**
   * Saves every change through the target. On success what was saved becomes
   * what the next save is checked against; on a conflict nothing changes here.
   */
  async save(note: SaveNote): Promise<SaveResult> {
    const changes = this.changes();
    if (changes.length === 0) return { kind: 'saved', paths: [] };
    const result = await this.target.save(changes, note);
    if (result.kind === 'saved') {
      for (const change of changes) {
        if (change.bytes) { this.pictures.delete(change.path); this.base.set(change.path, ''); continue; }
        this.base.set(change.path, change.text);
      }
    }
    return result;
  }

  /**
   * Takes a file as it is in the target now, giving up what was changed in it
   * here: after a conflict, to start again from the other person's version.
   */
  async reload(path: string): Promise<void> {
    const raw = await this.target.read(path);
    this.base.set(path, raw);
    this.now.set(path, raw === undefined ? undefined : toLf(raw));
    this.pictures.delete(path);
  }
}

/** `text` (LF) with the line ends `base` had: CRLF when it used them, LF otherwise. */
export function withLineEnds(text: string, base: string | undefined): string {
  return base !== undefined && base.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text;
}
