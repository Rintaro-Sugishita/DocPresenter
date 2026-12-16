// Saving into a folder on this computer: the files are written where they are.
//
// The browser gives a page leave to write only to a folder the reader picked
// (the File System Access API), and asks them first. Before anything is
// written, every file is read again: one that somebody changed since it was
// opened — in VS Code, by a pull — stops the whole save, so nothing is half
// written and nothing of theirs is lost.

import { conflictsOf, type EditTarget, type FileChange, type SaveResult } from './target.js';

/** A folder handle, as far as saving uses it. */
export interface WritableFolder {
  readonly kind: 'directory';
  readonly name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<WritableFolder>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    getFile(): Promise<Blob>;
    createWritable(): Promise<{ write(data: string | Uint8Array): Promise<void>; close(): Promise<void> }>;
  }>;
  removeEntry(name: string): Promise<void>;
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
}

export function isWritableFolder(value: unknown): value is WritableFolder {
  const handle = value as Partial<WritableFolder> | null;
  return handle?.kind === 'directory' && typeof handle.getDirectoryHandle === 'function'
    && typeof handle.getFileHandle === 'function' && typeof handle.removeEntry === 'function';
}

/** The folder a path is in, made on the way when `create`; undefined when it is not there. */
async function folderOf(root: WritableFolder, path: string, create: boolean): Promise<{ folder: WritableFolder; name: string } | undefined> {
  const parts = path.split('/');
  const name = parts.pop()!;
  let folder = root;
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') throw new Error(`Not a path inside the folder: ${path}`);
    try {
      folder = await folder.getDirectoryHandle(part, { create });
    } catch (error) {
      if (create) throw error;
      return undefined;
    }
  }
  return { folder, name };
}

/** A folder on this computer, as a place to save edits. */
export function folderTarget(root: WritableFolder, denied: () => string): EditTarget {
  const read = async (path: string): Promise<string | undefined> => {
    try {
      const at = await folderOf(root, path, false);
      if (!at) return undefined;
      return await (await (await at.folder.getFileHandle(at.name)).getFile()).text();
    } catch {
      return undefined;
    }
  };
  const write = async (change: FileChange): Promise<void> => {
    if (change.text === undefined && change.bytes === undefined) {
      const at = await folderOf(root, change.path, false);
      if (at) await at.folder.removeEntry(at.name).catch(() => undefined);
      return;
    }
    const at = (await folderOf(root, change.path, true))!;
    const writable = await (await at.folder.getFileHandle(at.name, { create: true })).createWritable();
    await writable.write(change.bytes ?? change.text!);
    await writable.close();
  };
  return {
    kind: 'folder',
    label: root.name,
    async prepare() {
      if (!root.requestPermission) return;
      if (await root.queryPermission?.({ mode: 'readwrite' }) === 'granted') return;
      if (await root.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error(denied());
    },
    read,
    async save(changes): Promise<SaveResult> {
      // A picture is new bytes, compared by being there or not.
      const conflicts = await conflictsOf(changes.filter(change => change.bytes === undefined), read);
      if (conflicts.length > 0) return { kind: 'conflict', paths: conflicts };
      for (const change of changes) await write(change);
      return { kind: 'saved', paths: changes.map(change => change.path) };
    },
  };
}
