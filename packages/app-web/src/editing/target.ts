// Where edits made in the page are saved.
//
// The editing screen does not know where its files go. It hands a set of
// changed files to an EditTarget, each change saying what the file held when
// it was read, and the target saves them as one: a folder on this computer
// writes the files (folder.ts); a Git host will make one commit — on a branch
// of its own and a pull request where the branch is protected — from the same
// set (design/web-viewer.md §11). Saying what each change was based on is what
// lets either catch a file somebody else changed in the meantime, instead of
// writing over it.

/** One file as the save would leave it. */
export interface FileChange {
  /** From the root of the place. */
  readonly path: string;
  /** The new text; with `bytes`, a picture instead; with neither, the file is deleted. */
  readonly text?: string;
  readonly bytes?: Uint8Array;
  /**
   * What the file held when it was read, exactly (line ends and all); undefined
   * for a file that was not there. The save stops if the file holds anything else now.
   */
  readonly base: string | undefined;
}

/** What a save is told beyond the files: a host writes it as the commit's message. */
export interface SaveNote {
  readonly message: string;
}

export type SaveResult =
  /** Everything was saved. `where` names what a host made (a commit, a pull request). */
  | { readonly kind: 'saved'; readonly paths: readonly string[]; readonly where?: string }
  /** Nothing was saved: these files changed elsewhere since they were read. */
  | { readonly kind: 'conflict'; readonly paths: readonly string[] };

export interface EditTarget {
  /** A folder on this computer, or a Git host. */
  readonly kind: 'folder' | 'host';
  /** What to call it on the screen: the folder's name, `owner/repo @ branch`. */
  readonly label: string;
  /**
   * Makes sure the page may write, asking the reader where the platform asks
   * (a folder's leave to write). Called from the reader's press, which a
   * browser requires for that question. Throws when the answer is no.
   */
  prepare(): Promise<void>;
  /** A file as it is in the target now. */
  read(path: string): Promise<string | undefined>;
  /** Saves every change, or none of them. */
  save(changes: readonly FileChange[], note: SaveNote): Promise<SaveResult>;
}

/** The files among `changes` whose content now is not what they were based on. */
export async function conflictsOf(
  changes: readonly FileChange[], read: (path: string) => Promise<string | undefined>,
): Promise<string[]> {
  const found: string[] = [];
  for (const change of changes) {
    const now = await read(change.path);
    if (now !== change.base) found.push(change.path);
  }
  return found;
}
