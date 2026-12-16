// The files of a place as a tree, and the filter on their names.
import { describe, expect, it } from 'vitest';
import { countTree, fileTree, filterTree, foldersOf, type TreeFolder } from '../src/tree.js';

const PATHS = [
  'README.md', 'docs/b.md', 'docs/a.md', 'docs/login/flow.dgm', 'docs/login/screen.dgm', 'docs/login/notes.txt',
  'shared/parts.dgm', 'node_modules/x/README.md', '.docpresenter/settings.yml', 'images/logo.png', 'CLAUDE.md',
];

/** The tree as indented lines, to compare at a glance. */
function lines(tree: TreeFolder, depth = 0): string[] {
  const pad = '  '.repeat(depth);
  return [
    ...tree.folders.flatMap(folder => [`${pad}${folder.name}/`, ...lines(folder, depth + 1)]),
    ...tree.files.map(path => `${pad}${path.slice(path.lastIndexOf('/') + 1)}`),
  ];
}

describe('fileTree', () => {
  it('puts the documents and drawings in their folders, folders first, each sorted', () => {
    expect(lines(fileTree(PATHS))).toEqual([
      'docs/', '  login/', '    flow.dgm', '    screen.dgm', '  a.md', '  b.md',
      'shared/', '  parts.dgm',
      'README.md',
    ]);
  });

  it('leaves out folders with nothing to view, and what tools keep', () => {
    const names = lines(fileTree(PATHS)).join(' ');
    expect(names).not.toContain('images');
    expect(names).not.toContain('node_modules');
    expect(names).not.toContain('CLAUDE');
  });

  it('starts at a folder when given one, with paths still from the root', () => {
    const tree = fileTree(PATHS, 'docs');
    expect(lines(tree)).toEqual(['login/', '  flow.dgm', '  screen.dgm', 'a.md', 'b.md']);
    expect(tree.folders[0]?.path).toBe('docs/login');
    expect(tree.files).toEqual(['docs/a.md', 'docs/b.md']);
  });

  it('counts documents and drawings', () => {
    expect(countTree(fileTree(PATHS))).toEqual({ documents: 3, drawings: 3 });
  });
});

describe('filterTree', () => {
  it('keeps the files whose name holds the words, and the folders leading to them', () => {
    expect(lines(filterTree(fileTree(PATHS), 'scr'))).toEqual(['docs/', '  login/', '    screen.dgm']);
  });

  it('ignores case and full width', () => {
    expect(lines(filterTree(fileTree(PATHS), 'ＦＬＯＷ'))).toEqual(['docs/', '  login/', '    flow.dgm']);
  });

  it('wants every word', () => {
    expect(lines(filterTree(fileTree(PATHS), 'a md'))).toEqual(['docs/', '  a.md', 'README.md']);
  });

  it('keeps the whole of a folder whose name matches', () => {
    expect(lines(filterTree(fileTree(PATHS), 'login'))).toEqual(['docs/', '  login/', '    flow.dgm', '    screen.dgm']);
  });

  it('matches the name, not the folders above it', () => {
    expect(lines(filterTree(fileTree(PATHS), 'docs'))).toEqual(['docs/', '  login/', '    flow.dgm', '    screen.dgm', '  a.md', '  b.md']);
    expect(lines(filterTree(fileTree(PATHS), 'shared/'))).toEqual([]);
  });

  it('gives the tree back for an empty filter', () => {
    const tree = fileTree(PATHS);
    expect(filterTree(tree, '  ')).toBe(tree);
  });
});

describe('foldersOf', () => {
  it('lists the folders that hold a path, outermost first', () => {
    expect(foldersOf('a/b/c.md')).toEqual(['a', 'a/b']);
    expect(foldersOf('c.md')).toEqual([]);
  });
});
