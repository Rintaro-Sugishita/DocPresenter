// Which Enter ends what is being typed.
//
// Shared by the document editor and the diagram canvas: a label typed on a
// drawing is text like a paragraph, and the same setting says which Enter
// breaks its line and which one is done with it.

/** Which Enter commits the open block. Every other Enter inserts a newline. */
export type CommitKey = 'ctrl-enter' | 'enter' | 'shift-enter' | 'alt-enter';

export const COMMIT_KEYS: readonly CommitKey[] = [
  'ctrl-enter', 'enter', 'shift-enter', 'alt-enter',
];

export interface KeyPress {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

/** True when this key press is the configured commit. */
export function isCommit(event: KeyPress, key: CommitKey): boolean {
  if (event.key !== 'Enter') return false;
  const mod = event.ctrlKey || event.metaKey;
  switch (key) {
    // Cmd on macOS, Ctrl elsewhere — the same gesture under a different name.
    case 'ctrl-enter': return mod && !event.shiftKey && !event.altKey;
    case 'shift-enter': return event.shiftKey && !mod && !event.altKey;
    case 'alt-enter': return event.altKey && !mod && !event.shiftKey;
    case 'enter': return !mod && !event.shiftKey && !event.altKey;
  }
}

/** What a setting written by hand means: one of the four, else the default. */
export function readCommitKey(written: unknown): CommitKey {
  return COMMIT_KEYS.includes(written as CommitKey) ? written as CommitKey : 'ctrl-enter';
}
