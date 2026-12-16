// Editing in the page: the files being edited (EditSession) and saving them
// into a folder (folderTarget), against a folder held in memory.
import { describe, expect, it } from 'vitest';
import { folderTarget, isWritableFolder, type WritableFolder } from '../src/editing/folder.js';
import { EditSession, withLineEnds } from '../src/editing/session.js';
import type { EditTarget } from '../src/editing/target.js';

/** A folder in memory, shaped as the browser's directory handle. */
function memoryFolder(files: Record<string, string>, name = 'repo'): { root: WritableFolder; files: Map<string, string | Uint8Array> } {
  const held = new Map<string, string | Uint8Array>(Object.entries(files));
  const folder = (prefix: string, folderName: string): WritableFolder => ({
    kind: 'directory', name: folderName,
    async getDirectoryHandle(child, options) {
      const path = `${prefix}${child}/`;
      if (!options?.create && ![...held.keys()].some(key => key.startsWith(path))) throw new Error('NotFoundError');
      return folder(path, child);
    },
    async getFileHandle(child, options) {
      const path = `${prefix}${child}`;
      if (!held.has(path) && !options?.create) throw new Error('NotFoundError');
      return {
        getFile: async () => new Blob([held.get(path) ?? '']),
        createWritable: async () => {
          let written: string | Uint8Array = '';
          return { write: async data => { written = data; }, close: async () => { held.set(path, written); } };
        },
      };
    },
    async removeEntry(child) { held.delete(`${prefix}${child}`); },
  });
  return { root: folder('', name), files: held };
}

describe('EditSession', () => {
  const target = (files: Record<string, string>): { session: EditSession; files: Map<string, string | Uint8Array> } => {
    const folder = memoryFolder(files);
    return { session: new EditSession(folderTarget(folder.root, () => 'denied')), files: folder.files };
  };

  it('has nothing to save until something changes', () => {
    const { session } = target({ 'a.md': 'x\n' });
    session.load('a.md', 'x\n');
    expect(session.dirty).toBe(false);
    session.set('a.md', 'x\n');
    expect(session.dirty).toBe(false);
    session.set('a.md', 'y\n');
    expect(session.changes()).toEqual([{ path: 'a.md', text: 'y\n', base: 'x\n' }]);
  });

  it('works in LF and gives a CRLF file its line ends back', () => {
    const { session } = target({});
    session.load('a.md', 'one\r\ntwo\r\n');
    expect(session.text('a.md')).toBe('one\ntwo\n');
    session.set('a.md', 'one\ntwo\nthree\n');
    expect(session.changes()[0]?.text).toBe('one\r\ntwo\r\nthree\r\n');
    expect(withLineEnds('a\nb', 'x\ny')).toBe('a\nb');
  });

  it('saves new, changed, moved and deleted files, and pictures, in one go', async () => {
    const { session, files } = target({ 'docs/a.md': 'old', 'docs/a/old.dgm': 'flow {}', 'docs/a/gone.table': 't' });
    for (const path of ['docs/a.md', 'docs/a/old.dgm', 'docs/a/gone.table']) session.load(path, files.get(path) as string);
    session.set('docs/a.md', 'new');
    session.set('docs/a/diagram-1.dgm', 'flow { a [A] }');
    session.move('docs/a/old.dgm', 'docs/a/renamed.dgm');
    session.remove('docs/a/gone.table');
    session.addPicture('docs/a/assets/p.png', new Uint8Array([1, 2, 3]));
    const result = await session.save({ message: 'm' });
    expect(result.kind).toBe('saved');
    expect(Object.fromEntries([...files].map(([path, value]) => [path, typeof value === 'string' ? value : [...value]]))).toEqual({
      'docs/a.md': 'new', 'docs/a/diagram-1.dgm': 'flow { a [A] }', 'docs/a/renamed.dgm': 'flow {}', 'docs/a/assets/p.png': [1, 2, 3],
    });
    expect(session.dirty).toBe(false);
  });

  it('saves nothing when a file changed elsewhere since it was read, and can start again from that', async () => {
    const { session, files } = target({ 'a.md': 'mine', 'b.md': 'b' });
    session.load('a.md', 'mine');
    session.load('b.md', 'b');
    session.set('a.md', 'mine, edited');
    session.set('b.md', 'b, edited');
    files.set('a.md', 'theirs');
    expect(await session.save({ message: 'm' })).toEqual({ kind: 'conflict', paths: ['a.md'] });
    expect(files.get('a.md')).toBe('theirs');
    expect(files.get('b.md')).toBe('b');
    expect(session.dirty).toBe(true);
    await session.reload('a.md');
    expect(session.text('a.md')).toBe('theirs');
    expect(await session.save({ message: 'm' })).toEqual({ kind: 'saved', paths: ['b.md'] });
  });

  it('does not write over a file made elsewhere under the same new name', async () => {
    const { session, files } = target({});
    session.set('new.md', 'mine');
    files.set('new.md', 'theirs');
    expect((await session.save({ message: 'm' })).kind).toBe('conflict');
  });

  it('hands a host the same set it hands a folder', async () => {
    const seen: unknown[] = [];
    const host: EditTarget = {
      kind: 'host', label: 'owner/repo @ main', prepare: async () => undefined, read: async () => undefined,
      save: async (changes, note) => { seen.push({ changes, note }); return { kind: 'saved', paths: changes.map(change => change.path), where: 'https://example.test/pull/1' }; },
    };
    const session = new EditSession(host);
    session.load('a.md', 'x');
    session.set('a.md', 'y');
    expect(await session.save({ message: 'Edit a.md' })).toEqual({ kind: 'saved', paths: ['a.md'], where: 'https://example.test/pull/1' });
    expect(seen).toEqual([{ changes: [{ path: 'a.md', text: 'y', base: 'x' }], note: { message: 'Edit a.md' } }]);
  });
});

describe('folderTarget', () => {
  it('asks for leave to write once, and says no when it is refused', async () => {
    const folder = memoryFolder({});
    let asked = 0;
    const handle = { ...folder.root, queryPermission: async () => 'prompt' as PermissionState, requestPermission: async () => { asked++; return 'denied' as PermissionState; } };
    await expect(folderTarget(handle, () => 'not allowed').prepare()).rejects.toThrow('not allowed');
    expect(asked).toBe(1);
  });

  it('refuses a path that leaves the folder', async () => {
    const folder = memoryFolder({});
    const target = folderTarget(folder.root, () => '');
    await expect(target.save([{ path: '../x.md', text: 'x', base: undefined }], { message: '' })).rejects.toThrow();
  });

  it('tells a folder handle it can write to', () => {
    expect(isWritableFolder(memoryFolder({}).root)).toBe(true);
    expect(isWritableFolder({ kind: 'directory' })).toBe(false);
  });
});
