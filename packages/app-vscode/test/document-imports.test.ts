// Which documents the screen is handed when it opens: those taken in, not every `.md`.
import { describe, expect, it } from 'vitest';
import { importedDocuments, importedWorkbooks, inParallel } from '../src/document-imports.js';

const WORKSPACE: Record<string, string> = {
  'docs/design.md': '# 設計\n\n## 改版\n\n@import "design/revision.md"\n\n@import "../shared/terms.md"\n',
  'docs/design/revision.md': '| 版 | 日付 |\n|---|---|\n| 1 | 今日 |\n\n@import "notes.md"\n',
  'docs/design/notes.md': '注記\n',
  'shared/terms.md': '用語\n',
  'README.md': '# unrelated\n',
  'vendor/lib/README.md': '# unrelated too\n',
};

describe('importedDocuments', () => {
  it('reads the documents taken in, and theirs, and no other', async () => {
    const asked: string[] = [];
    const found = await importedDocuments('docs/design.md', WORKSPACE['docs/design.md']!, async path => {
      asked.push(path);
      return WORKSPACE[path];
    });
    expect([...found.keys()].sort()).toEqual(['docs/design/notes.md', 'docs/design/revision.md', 'shared/terms.md']);
    expect(asked).not.toContain('README.md');
    expect(asked).not.toContain('vendor/lib/README.md');
  });

  it('asks once for a document that is not there, and leaves it out', async () => {
    const asked: string[] = [];
    const found = await importedDocuments('a.md', '@import "gone.md"\n', async path => { asked.push(path); return undefined; });
    expect(found.size).toBe(0);
    expect(asked).toEqual(['gone.md']);
  });

  it('stops at a cycle', async () => {
    const files: Record<string, string> = { 'b.md': '@import "a.md"\n' };
    const found = await importedDocuments('a.md', '@import "b.md"\n', async path => files[path]);
    expect([...found.keys()]).toEqual(['b.md']);
  });

  it('reads nothing for a document that takes nothing in', async () => {
    const asked: string[] = [];
    await importedDocuments('README.md', '# Title\n\nSome text with a [link](other.md).\n', async path => { asked.push(path); return ''; });
    expect(asked).toEqual([]);
  });
});

describe('importedWorkbooks', () => {
  it('names the workbooks a sheet is taken from, in every document, and no other', () => {
    const books = importedWorkbooks(new Map([
      ['docs/design.md', '# 設計\n\n@import "data/見積.xlsx#内訳"\n\n@import "data/見積.xlsx#合計"\n\n@import "design/a.dgm"\n'],
      ['docs/design/revision.md', '@import "../../shared/master.xlsx"\n\n@import "https://example.com/x.xlsx"\n'],
    ]));
    expect([...books].sort()).toEqual(['docs/data/見積.xlsx', 'shared/master.xlsx']);
  });
});

describe('inParallel', () => {
  it('keeps the order and never runs more than the width at once', async () => {
    let running = 0;
    let most = 0;
    const out = await inParallel([5, 1, 4, 2, 3], 2, async n => {
      running++;
      most = Math.max(most, running);
      await new Promise(done => setTimeout(done, n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(most).toBe(2);
  });
});
