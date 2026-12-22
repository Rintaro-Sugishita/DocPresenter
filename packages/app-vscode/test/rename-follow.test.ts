// Files and folders moved in the Explorer: the paths that lead to them follow,
// and an open screen is given what moved.

import { describe, expect, it } from 'vitest';
import { noteOwnMove, registerRenameFollow } from '../src/rename-follow.js';
import { SheetEditorProvider } from '../src/sheet-editor.js';
import type { FromView, ToView } from '../src/protocol.js';
import { documentAt, give, held, moveInExplorer } from './fake-vscode.js';

const settle = (ms = 30): Promise<void> => new Promise(done => { setTimeout(done, ms); });

describe('エクスプローラーでの移動に、パスが追従する', () => {
  const start = (files: Record<string, string>): void => { give(files); registerRenameFollow(); };

  it('フォルダーを移すと、中のファイルを取り込む行がすべて書き換わる', async () => {
    start({
      'docs/a.md': '@import "../shared/x.dgm" {#fig-x}\n\n@import "../shared/deep/r.md"\n\n@import "a/y.dgm"\n\n![絵](../shared/p.png)\n\n@import "../shared/b.xlsx#内訳"\n',
      'shared/x.dgm': 'flow {\n}\n', 'shared/deep/r.md': '## 改訂\n', 'docs/a/y.dgm': 'use "../../shared/x.dgm"\nflow {\n}\n',
    });
    moveInExplorer('shared', 'common/parts');
    await settle();
    expect(held.get('docs/a.md')).toBe('@import "../common/parts/x.dgm" {#fig-x}\n\n@import "../common/parts/deep/r.md"\n\n@import "a/y.dgm"\n\n![絵](../common/parts/p.png)\n\n@import "../common/parts/b.xlsx#内訳"\n');
    expect(held.get('docs/a/y.dgm')).toBe('use "../../common/parts/x.dgm"\nflow {\n}\n');
  });

  it('文書や図そのものを移すと、中に書いたパスが書き換わる', async () => {
    start({
      'docs/a.md': '@import "a/y.dgm"\n\n@import "https://example.com/z.png"\n', 'docs/a/y.dgm': 'use "../../shared/x.dgm"\nitems "y-items.table"\n',
      'docs/b.md': '@import "a.md"\n', 'shared/x.dgm': '',
    });
    moveInExplorer('docs/a.md', 'docs/sub/a.md');
    await settle();
    expect(held.get('docs/sub/a.md')).toBe('@import "../a/y.dgm"\n\n@import "https://example.com/z.png"\n');
    expect(held.get('docs/b.md')).toBe('@import "sub/a.md"\n');
    moveInExplorer('docs/a/y.dgm', 'y.dgm');
    await settle();
    // 画面と同じ名前の項目一覧は、図と一緒に移るので触らない
    expect(held.get('y.dgm')).toBe('use "shared/x.dgm"\nitems "y-items.table"\n');
  });

  it('一緒に移った同士のパスは書き換えない', async () => {
    const files = { 'x/a.md': '@import "a/y.dgm"\n', 'x/a/y.dgm': '' };
    start(files);
    moveInExplorer('x', 'z');
    await settle();
    expect(held.get('z/a.md')).toBe('@import "a/y.dgm"\n');
  });

  it('編集画面が自分で移したときは、その文書を二重に書き換えない', async () => {
    start({ 'a.md': '@import "x.dgm"\n', 'b.md': '@import "x.dgm"\n', 'x.dgm': '' });
    noteOwnMove('x.dgm', 'y.dgm', 'a.md');
    moveInExplorer('x.dgm', 'y.dgm');
    await settle();
    expect(held.get('a.md')).toBe('@import "x.dgm"\n');
    expect(held.get('b.md')).toBe('@import "y.dgm"\n');
  });
});

describe('開いている画面に、移したフォルダーの中身が渡る', () => {
  it('無くなったフォルダーは手放し、来たフォルダーの中のファイルが渡る', async () => {
    give({ 'docs/a.md': '@import "../shared/x.dgm"\n\n@import "../shared/r.md"\n', 'shared/x.dgm': 'flow {\n}\n', 'shared/r.md': '## 改訂\n' });
    registerRenameFollow();
    const sent: ToView[] = [];
    let receive: ((message: FromView) => unknown) | undefined;
    const panel = {
      webview: {
        options: {}, html: '', cspSource: 'x', asWebviewUri: (uri: unknown) => uri,
        postMessage: (message: ToView) => { sent.push(message); return Promise.resolve(true); },
        onDidReceiveMessage: (listen: (message: FromView) => unknown) => { receive = listen; return { dispose: () => undefined }; },
      },
      onDidDispose: () => ({ dispose: () => undefined }),
    };
    await new SheetEditorProvider({ extensionUri: { toString: () => 'file:///ext' } } as never, undefined as never)
      .resolveCustomTextEditor(await documentAt('docs/a.md') as never, panel as never, {} as never);
    await receive?.({ kind: 'ready' });
    sent.length = 0;
    moveInExplorer('shared', 'common');
    await settle(350);
    expect(sent).toContainEqual({ kind: 'gone', path: 'shared' });
    const arrived = sent.find(one => one.kind === 'arrived');
    expect(arrived?.kind === 'arrived' && Object.keys(arrived.files).sort()).toEqual(['common/r.md', 'common/x.dgm']);
    expect(sent.some(one => one.kind === 'file' && one.path === 'docs/a.md' && one.text.includes('../common/x.dgm'))).toBe(true);
  });
});
