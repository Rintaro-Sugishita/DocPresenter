import { describe, expect, it } from 'vitest';
import { documentReferences, importLinks, importTarget, pathKind, registerImportLinks } from '../src/import-links.js';
import { pictureAt, registerImageHover } from '../src/image-hover.js';
import { give, hovers, linkers, Uri } from './fake-vscode.js';

const DOC = [
  '# 設計',
  '',
  '@import "auth/login.dgm" {#fig-login caption="ログイン"}',
  '@import "../shared/glossary.table"',
  '@import "/shared/system.dgm"',
  '@import "C:\\design\\other.dgm"',
  '',
  '```markdown',
  '@import "in-code.dgm"',
  '```',
  '',
].join('\n');

describe('@import をリンクにする', () => {
  it('行頭の @import の引用符の中だけを拾い、コードの中は拾わない', () => {
    const links = importLinks(DOC);
    expect(links.map(one => one.path)).toEqual([
      'auth/login.dgm', '../shared/glossary.table', '/shared/system.dgm', 'C:\\design\\other.dgm',
    ]);
    const first = links[0]!;
    expect(DOC.slice(first.start, first.end)).toBe('auth/login.dgm');
  });

  it('書き方で、どこを探すかが決まる', () => {
    expect(pathKind('a/b.dgm')).toBe('relative');
    expect(pathKind('../b.dgm')).toBe('relative');
    expect(pathKind('/shared/b.dgm')).toBe('workspace');
    expect(pathKind('C:\\x\\b.dgm')).toBe('machine');
    expect(pathKind('D:/x/b.dgm')).toBe('machine');
    expect(pathKind('https://example.com/a.png')).toBe('address');
  });

  it('相対は文書から、/ 始まりはワークスペースの最上位から、無ければこの機械の絶対パス', async () => {
    give({ 'shared/system.dgm': 'free {\n}\n' });
    const doc = Uri.file('/w/docs/design.md') as never;
    expect((await importTarget(doc, '../shared/glossary.table'))?.fsPath).toBe('/w/shared/glossary.table');
    expect((await importTarget(doc, 'auth/login.dgm'))?.fsPath).toBe('/w/docs/auth/login.dgm');
    expect((await importTarget(doc, '/shared/system.dgm'))?.fsPath).toBe('/w/shared/system.dgm');
    expect((await importTarget(doc, '/opt/elsewhere.dgm'))?.fsPath).toBe('/opt/elsewhere.dgm');
    expect((await importTarget(doc, 'C:\\design\\other.dgm'))?.fsPath).toBe('C:\\design\\other.dgm');
  });

  it('VS Code のリンクとして、引用符の中の範囲で出す（CRLF でも）', async () => {
    give({});
    registerImportLinks();
    const provider = linkers.at(-1)!.provider;
    const text = DOC.replace(/\n/g, '\r\n');
    const links = await provider.provideDocumentLinks({ uri: Uri.file('/w/docs/design.md'), getText: () => text });
    expect(links).toHaveLength(4);
    expect(links[0]!.range.start).toMatchObject({ line: 2, character: 9 });
    expect(links[0]!.range.end).toMatchObject({ line: 2, character: 9 + 'auth/login.dgm'.length });
    expect(links[1]!.target?.fsPath).toBe('/w/shared/glossary.table');
  });
});

describe('文書が名指すファイル', () => {
  it('@import とリンク・画像の行き先を拾い、Web やページ内やコードの中は拾わない', () => {
    const text = [
      '@import "assets/a.png"',
      '![図](img/b%20c.png "題") と [仕様](../spec.md#x) と [外](https://e.com/x.png)',
      '[ページ内](#top) [メール](mailto:a@b) `[code](no.png)` ![](<C:\\shots\\d.png>)',
      '```',
      '![](in-code.png)',
      '```',
    ].join('\n');
    const found = documentReferences(text);
    expect(found.map(one => [one.kind, one.path])).toEqual([
      ['import', 'assets/a.png'],
      ['link', 'img/b c.png'],
      ['link', '../spec.md'],
      ['link', 'C:\\shots\\d.png'],
    ]);
    const second = found[1]!;
    expect(text.slice(second.start, second.end)).toBe('img/b%20c.png');
  });
});

describe('画像の参照にポインタを置くと画像を出す', () => {
  it('画像のパスの上でだけ拾う', () => {
    const line = '見て ![図](shots/login.png) と [表](t.table)';
    const at = line.indexOf('login');
    expect(pictureAt(line, at)?.path).toBe('shots/login.png');
    expect(pictureAt(line, 0)).toBeUndefined();
    expect(pictureAt(line, line.indexOf('t.table'))).toBeUndefined();
    expect(pictureAt('@import "\\\\server\\share\\x.jpg"', 12)?.path).toBe('\\\\server\\share\\x.jpg');
    expect(pictureAt('![](https://e.com/x.png)', 8)).toBeUndefined();
  });

  it('ある画像だけを、その範囲に出す', async () => {
    give({ 'docs/shots/login.png': 'png' });
    registerImageHover();
    const provider = hovers[hovers.length - 1]!.provider;
    const line = '![図](shots/login.png)';
    const document = { uri: Uri.file('/w/docs/design.md'), lineAt: () => ({ text: line }) };
    const shown = await provider.provideHover(document as never, { line: 0, character: 8 });
    expect(shown?.contents.value).toContain('/w/docs/shots/login.png');
    const missing = await provider.provideHover(
      { ...document, lineAt: () => ({ text: '![](nothing.png)' }) } as never, { line: 0, character: 5 });
    expect(missing).toBeUndefined();
  });
});
