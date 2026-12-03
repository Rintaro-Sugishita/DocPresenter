import { describe, expect, it } from 'vitest';
import { relatedFiles, type Workspace } from '../src/index.js';

const workspace = (files: Record<string, string>): Workspace => ({
  list: () => Object.keys(files),
  read: path => files[path],
});

describe('文書が要るファイル', () => {
  it('取り込み・リンク・図の部品と画像をたどり、外のものや無いものは含めない', () => {
    const ws = workspace({
      'docs/a.md': '# 題\n\n@import "ch/one.md"\n\n![絵](img/p%20q.png) [仕様](../spec/b.md) [外](https://e.com)\n\n```\n@import "code.dgm"\n```\n\n![](C:\\x.png) ![](missing.png)\n',
      'docs/ch/one.md': '@import "../fig/flow.dgm"\n\n@import "/shared/glossary.table"\n\n@import "../book.xlsx#内訳"\n',
      'docs/fig/flow.dgm': 'use "../parts/lib.dgm"\nflow {\n  a [A]\n}\nstyle {\n  a { icon: icons/router.png }\n}\n',
      'docs/parts/lib.dgm': 'parts {\n}\n',
      'docs/fig/icons/router.png': '',
      'docs/img/p q.png': '',
      'spec/b.md': '@import "never.dgm"\n',
      'spec/never.dgm': '',
      'shared/glossary.table': '',
      'docs/book.xlsx': '',
      'docs/code.dgm': '',
      'unrelated.md': '',
    });
    expect(relatedFiles(ws, 'docs/a.md')).toEqual([
      'docs/a.md', 'docs/ch/one.md', 'docs/fig/flow.dgm', 'docs/parts/lib.dgm', 'docs/fig/icons/router.png',
      'shared/glossary.table', 'docs/book.xlsx', 'docs/img/p q.png', 'spec/b.md',
    ]);
  });
});
