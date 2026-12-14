// Where a review comment's words are: narrowed from what was marked, and
// followed into the file as it has been edited since.

import { describe, expect, it } from 'vitest';
import { byteLength, locateAnchor, narrowAnchor, withContext } from '../src/index.js';

const at = (text: string, piece: string) => {
  const start = byteLength(text.slice(0, text.indexOf(piece)));
  return { start, end: start + byteLength(piece), quote: piece };
};

describe('指摘の今の位置', () => {
  const before = '# 設計\n\nロックの解除は管理者による手動操作のみとする。\n';

  it('範囲がそのままなら same', () => {
    const { start, end } = at(before, '管理者');
    expect(locateAnchor(at(before, '管理者'), before)).toEqual({ start, end, state: 'same' });
  });

  it('上に行が足されても、同じ語を指す（moved）', () => {
    const now = '# 設計\n\n概要を一段落足した。\n\nロックの解除は管理者による手動操作のみとする。\n';
    expect(locateAnchor(at(before, '管理者'), now)).toEqual({ ...at(now, '管理者'), quote: undefined, state: 'moved' });
  });

  it('同じ語がいくつもあっても、指摘した版から差分をたどれば、そのものを指す', () => {
    const text = '管理者 A。\n\n管理者 B。\n';
    const second = at(text, '管理者 B');
    const anchor = { start: second.start, end: second.start + byteLength('管理者'), quote: '管理者' };
    const now = `前置きを長く書いた。\n\n${text}`;
    const found = locateAnchor(anchor, now, text);
    expect(found.state).toBe('moved');
    expect(found.start).toBe(at(now, '管理者 B').start);
  });

  it('指摘した版が無ければ、元の位置にいちばん近いものを指す', () => {
    const text = '管理者 A。\n\n管理者 B。\n';
    const second = at(text, '管理者 B');
    const anchor = { start: second.start, end: second.start + byteLength('管理者'), quote: '管理者' };
    expect(locateAnchor(anchor, `前。\n${text}`).start).toBe(at(`前。\n${text}`, '管理者 B').start);
  });

  it('範囲の行が書き換えられていれば、差分ではなく語で探す', () => {
    const anchor = at(before, '手動操作');
    const now = '# 設計\n\nロックの解除は、管理者による手動操作のみ。\n';
    expect(locateAnchor(anchor, now, before)).toMatchObject({ state: 'moved', start: at(now, '手動操作').start });
  });

  it('語が書き換えられたら、残っている部分を指して changed', () => {
    const quote = 'ロックの解除は管理者による手動操作のみとする';
    const now = '# 設計\n\nロックの解除は管理者による操作か、24 時間の経過による。\n';
    const found = locateAnchor(at(before, quote), now);
    expect(found.state).toBe('changed');
    expect(now.slice(0, 40)).toContain('ロックの解除');
  });

  it('何も残っていなければ lost。位置は元のまま', () => {
    const anchor = at(before, '手動操作のみ');
    expect(locateAnchor(anchor, '# 設計\n\n全面的に書き直した。\n')).toEqual({ start: anchor.start, end: anchor.end, state: 'lost' });
  });
});

describe('選んだ語のアンカー', () => {
  const files: Record<string, string> = {
    'docs/a.md': '本文の **管理者** による。\n\n@import "a/flow.dgm" {#fig-x}\n',
    'docs/a/flow.dgm': 'flow {\n  api [認証 API]\n}\n',
  };
  const read = (path: string) => files[path];

  it('段落の中の語は、その語だけ（書式の記号ごと）', () => {
    const block = { file: 'docs/a.md', ...at(files['docs/a.md']!, '本文の **管理者** による。') };
    expect(narrowAnchor(block, '管理者', read)).toMatchObject({
      anchor: { file: 'docs/a.md', ...at(files['docs/a.md']!, '管理者') }, precision: 'text',
    });
    // The words either side go with it, to tell copies of the word apart later.
    const { anchor } = narrowAnchor(block, '管理者', read);
    expect(anchor.prefix).toBe('本文の **');
    expect(anchor.suffix?.startsWith('** による。\n\n@import')).toBe(true);
    expect([...anchor.suffix!].length).toBe(32);
  });

  it('図の中の語は、図のファイルの中', () => {
    const block = { file: 'docs/a.md', ...at(files['docs/a.md']!, '@import "a/flow.dgm" {#fig-x}') };
    expect(narrowAnchor(block, '認証 API', read)).toMatchObject({
      anchor: { file: 'docs/a/flow.dgm', ...at(files['docs/a/flow.dgm']!, '認証 API') }, precision: 'text',
    });
  });

  it('見つからなければ段落の全体', () => {
    const block = { file: 'docs/a.md', ...at(files['docs/a.md']!, '本文の **管理者** による。') };
    expect(narrowAnchor(block, 'ほかの語', read).precision).toBe('block');
  });
});

describe('前後の文脈で、同じ語の取り違えを防ぐ', () => {
  // 未コミットの変更の上で付けた指摘は、元の版が手に入らない。範囲の位置は
  // その後の編集ぶんずれ、同じ語が何か所もあると近いほうを選んで取り違えていた。
  const text = '## 権限\n\n管理者 は利用者を登録できる。\n\n## 監査\n\n管理者 は操作の記録を読める。\n';

  it('範囲がずれた先に同じ語があっても、前後の語が合うほうに付く', () => {
    const anchor = withContext({ file: 'a.md', ...at(text, '管理者 は操作'), quote: '管理者' }, text);
    // 上に 1 行足され、元の範囲は 1 つ目の「管理者」の近くを指すようになった
    const now = `## 権限\n\n追記した段落の文。\n\n${text.slice('## 権限\n\n'.length)}`;
    const shifted = { ...anchor, start: at(now, '管理者 は利用者').start, end: at(now, '管理者 は利用者').start + byteLength('管理者') };
    const found = locateAnchor(shifted, now);
    expect(found.start).toBe(at(now, '管理者 は操作').start);
  });

  it('文脈が無ければ、今までどおり範囲と近さで選ぶ', () => {
    const anchor = { ...at(text, '管理者 は利用者'), quote: '管理者' };
    expect(locateAnchor({ ...anchor, end: anchor.start + byteLength('管理者') }, text).state).toBe('same');
  });

  it('前後を書き換えても、語が 1 つしか無ければそこに付く', () => {
    const anchor = withContext({ file: 'a.md', start: 0, end: byteLength('利用者'), quote: '利用者' }, '利用者 を登録する。');
    expect(locateAnchor(anchor, 'まず 利用者 の一覧を出す。')).toMatchObject({ start: byteLength('まず '), state: 'moved' });
  });
});
