// Reading back a document's own words: paragraphs retyped, added and taken
// away in PowerPoint, and a slide's title, written into the lines they came
// from — marks and references kept.

import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { build, writeBack, type Workspace } from '../src/index.js';

const DOC = [
  '---', 'title: T', 'output: [pptx]', '---', '',
  '# 概要', '',
  '## 目的 {#sec-goal}', '',
  'この文書は**認証**の流れを説明する。',
  '詳細は @sec-goal を見る。',
  '- 項目一',
  '- 項目二', '',
  '```js', 'const a = 1;', '```', '',
].join('\n');

const workspace = (doc: string): Workspace => {
  const files: Record<string, string> = { 'docs/a.md': doc, 'themes/default/theme.css': 'body { color: #000 }\n' };
  return { list: () => Object.keys(files), read: path => files[path], dataUrl: () => undefined };
};

async function deckOf(files: Workspace): Promise<Uint8Array> {
  return (await build(files)).artifacts.find(a => a.format === 'pptx')!.bytes!;
}

/** The deck with the slide holding `marker` rewritten by `change`. */
function edited(pptx: Uint8Array, marker: string, change: (xml: string) => string): Uint8Array {
  const parts = unzipSync(pptx);
  const name = Object.keys(parts).find(one =>
    /^ppt\/slides\/slide\d+\.xml$/.test(one) && strFromU8(parts[one]!).includes(marker))!;
  expect(name).toBeDefined();
  const xml = strFromU8(parts[name]!);
  const next = change(xml);
  expect(next).not.toBe(xml);
  parts[name] = strToU8(next);
  return zipSync(parts);
}

const replaced = (from: string, to: string) => (xml: string): string => xml.replace(`<a:t>${from}</a:t>`, `<a:t>${to}</a:t>`);

const back = (files: Workspace, deck: Uint8Array) => {
  const result = writeBack(deck, files);
  return { ...result, doc: result.files.find(file => file.path === 'docs/a.md') };
};

describe('本文の読み戻し', () => {
  it('触っていないデッキからは何も書き換えず、何も言わない', async () => {
    const files = workspace(DOC);
    const result = back(files, await deckOf(files));
    expect(result.doc).toBeUndefined();
    expect(result.diagnostics).toEqual([]);
  });

  it('直した段落の行だけが書き換わる', async () => {
    const files = workspace(DOC);
    const result = back(files, edited(await deckOf(files), '項目一', replaced('- 項目一', '- 項目いち')));
    expect(result.doc!.text).toBe(DOC.replace('- 項目一', '- 項目いち'));
    expect(result.doc!.changes).toEqual([expect.stringMatching(/枚目の本文 1 か所を更新$/)]);
    expect(result.diagnostics).toEqual([]);
  });

  it('太字のある行は、変わった語だけを直し、** は残す', async () => {
    const files = workspace(DOC);
    const result = back(files, edited(await deckOf(files), '認証', replaced('の流れを説明する。', 'の手順を説明する。')));
    expect(result.doc!.text).toBe(DOC.replace('**認証**の流れ', '**認証**の手順'));
    expect(result.diagnostics).toEqual([]);
  });

  it('参照のある行は、参照を番号で上書きせずに語だけを直す', async () => {
    const files = workspace(DOC);
    const result = back(files, edited(await deckOf(files), 'を見る。', xml => xml.replace(/(<a:t>詳細は [^<]*?)を見る。<\/a:t>/, '$1を参照する。</a:t>')));
    expect(result.doc!.text).toBe(DOC.replace('@sec-goal を見る。', '@sec-goal を参照する。'));
  });

  it('PowerPoint で足した段落は前の段落の次の行に、消した段落はその行ごと消える', async () => {
    const files = workspace(DOC);
    const added = back(files, edited(await deckOf(files), '項目二', xml =>
      xml.replace(/(<a:t>- 項目二<\/a:t><\/a:r><\/a:p>)/, '$1<a:p><a:r><a:rPr lang="ja-JP"/><a:t>- 項目三</a:t></a:r></a:p>')));
    expect(added.doc!.text).toBe(DOC.replace('- 項目二\n', '- 項目二\n- 項目三\n'));

    const removed = back(files, edited(await deckOf(files), '項目一', xml =>
      xml.replace(/<a:p>(?:(?!<a:p>)[\s\S])*?<a:t>- 項目一<\/a:t>[\s\S]*?<\/a:p>/, '')));
    expect(removed.doc!.text).toBe(DOC.replace('- 項目一\n', ''));
  });

  it('スライドの題名を直すと見出しの行が書き換わる（ラベルはそのまま）', async () => {
    const labelled = DOC.replace('# 概要', '# 概要 {#sec-top}');
    const files = workspace(labelled);
    const result = back(files, edited(await deckOf(files), '概要', replaced('概要', 'はじめに')));
    expect(result.doc!.text).toBe(labelled.replace('# 概要 {#sec-top}', '# はじめに {#sec-top}'));
  });

  it('コードの行は書いたとおりに直る', async () => {
    const files = workspace(DOC);
    const result = back(files, edited(await deckOf(files), 'const a', replaced('const a = 1;', 'const a = 2;')));
    expect(result.doc!.text).toBe(DOC.replace('const a = 1;', 'const a = 2;'));
  });

  it('デッキのあとで文書も変わっていたら、読み戻さずにそう言う', async () => {
    const files = workspace(DOC);
    const deck = edited(await deckOf(files), '項目一', replaced('- 項目一', '- 項目いち'));
    const moved = workspace(DOC.replace('- 項目二', '- 項目 2'));
    const result = back(moved, deck);
    expect(result.doc).toBeUndefined();
    expect(result.diagnostics.map(one => one.message)).toEqual([
      expect.stringContaining('デッキを作ったあとに文書のほうも書き換わっているため読み戻せません'),
    ]);
  });

  it('CRLF の文書は CRLF のまま、直した行だけが変わる', async () => {
    const crlf = DOC.replace(/\n/g, '\r\n');
    const files = workspace(crlf);
    const result = back(files, edited(await deckOf(files), '項目一', replaced('- 項目一', '- 項目いち')));
    expect(result.doc!.text).toBe(crlf.replace('- 項目一', '- 項目いち'));
  });
});
