import { describe, expect, it } from 'vitest';
import { droppedReferences, fileReferences, isWorkspacePath } from '../src/index.js';

describe('文書が名指すファイル', () => {
  it('@import とリンク・画像を拾い、コードの中や Web の行き先は拾わない', () => {
    const text = [
      '@import "diagrams/flow.dgm"',
      '![](img/a%20b.png) [仕様](./spec.md#top) [外](https://e.com/x.png) [内](#here)',
      '`![](code.png)`',
      '~~~',
      '@import "fenced.dgm"',
      '~~~',
    ].join('\n');
    expect(fileReferences(text).map(one => [one.kind, one.path])).toEqual([
      ['import', 'diagrams/flow.dgm'],
      ['link', 'img/a b.png'],
      ['link', './spec.md'],
    ]);
  });

  it('ワークスペースの外 (ドライブ・共有) は自分のファイルとしない', () => {
    expect(isWorkspacePath('assets/a.png')).toBe(true);
    expect(isWorkspacePath('/shared/a.png')).toBe(true);
    expect(isWorkspacePath('C:\\shots\\a.png')).toBe(false);
    expect(isWorkspacePath('\\\\server\\share\\a.png')).toBe(false);
  });
});

describe('消した文から名指されなくなったファイル', () => {
  it('残りでまだ名指すものと、ワークスペースの外は含めない', () => {
    const before = '@import "a.dgm"\n\n![](img/b.png)\n\n![](./img/c.png)\n\n![](D:\\x.png)';
    const after = '![](img/c.png)';
    expect(droppedReferences(before, after)).toEqual(['a.dgm', 'img/b.png']);
  });

  it('何も外れなければ空', () => {
    expect(droppedReferences('@import "a.dgm"', '前\n\n@import "a.dgm"')).toEqual([]);
  });
});
