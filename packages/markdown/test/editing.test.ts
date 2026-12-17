// Writing Markdown by hand: lists that carry on and move, and what to offer.

import { describe, expect, it } from 'vitest';
import { completionContext, enterInList, frontmatterContext, indentListItems, labelCandidates, toggleComment, wrapSelection, type TextChange } from '../src/index.js';

/** The text after a change, with `|` where the cursor lands. */
function applied(text: string, change: TextChange | undefined): string | undefined {
  if (!change) return undefined;
  const after = text.slice(0, change.start) + change.text + text.slice(change.end);
  return after.slice(0, change.select.start) + '|' + after.slice(change.select.end);
}

/** Runs `fn` with the cursor at `|`. */
function at(marked: string, fn: (text: string, start: number, end: number) => TextChange | undefined): string | undefined {
  const start = marked.indexOf('|');
  const text = marked.replace('|', '');
  return applied(text, fn(text, start, start));
}

describe('Enter で箇条書きを続ける', () => {
  const enter = (marked: string, eol?: string) => at(marked, (text, s, e) => enterInList(text, s, e, eol));

  it('同じ字下げと記号で次の項目を始める', () => {
    expect(enter('- 一つ目|')).toBe('- 一つ目\n- |');
    expect(enter('  * 子|')).toBe('  * 子\n  * |');
  });

  it('番号は次の番号にし、区切りの記号も揃える', () => {
    expect(enter('9. 九|')).toBe('9. 九\n10. |');
    expect(enter('1) 一|')).toBe('1) 一\n2) |');
  });

  it('タスクの箱は空にして引き継ぐ', () => {
    expect(enter('- [x] 済み|')).toBe('- [x] 済み\n- [ ] |');
  });

  it('カーソルの後ろの文字は次の項目に移る', () => {
    expect(enter('- 前|後')).toBe('- 前\n- |後');
  });

  it('空の項目で Enter すると箇条書きを終える', () => {
    expect(enter('- 一\n- |')).toBe('- 一\n|');
  });

  it('箇条書きでない行・記号の中・コードの中では何もしない', () => {
    expect(enter('ふつうの文|')).toBeUndefined();
    expect(enter('-| 項目')).toBeUndefined();
    expect(enter('```\n- コード|\n```')).toBeUndefined();
  });

  it('CRLF のファイルでは CRLF で改行する', () => {
    expect(enter('- 一|\r\n', '\r\n')).toBe('- 一\r\n- |\r\n');
  });
});

describe('Tab で項目を下げ・上げる', () => {
  const tab = (marked: string, outdent = false) => at(marked, (text, s, e) => indentListItems(text, s, e, outdent));

  it('上の項目の本文が始まる位置まで下げる', () => {
    expect(tab('- 親\n- |子')).toBe('- 親\n  - |子');
    expect(tab('1. 親\n2. |子')).toBe('1. 親\n   1. |子');
  });

  it('Shift+Tab で親の記号の位置まで上げ、番号は続きにする', () => {
    expect(tab('- 親\n  - |子', true)).toBe('- 親\n- |子');
    expect(tab('1. 親\n   1. |子', true)).toBe('1. 親\n2. |子');
  });

  it('下げる先が無い（最初の項目）・上げる先が無いときは何もしない', () => {
    expect(tab('- |一つ目')).toBeUndefined();
    expect(tab('- |一つ目', true)).toBeUndefined();
  });

  it('選んだ項目をまとめて動かす', () => {
    const text = '- a\n- b\n- c';
    const change = indentListItems(text, text.indexOf('b'), text.length, false)!;
    const after = text.slice(0, change.start) + change.text + text.slice(change.end);
    expect(after).toBe('- a\n  - b\n  - c');
    // The selection still covers the same words.
    expect(after.slice(change.select.start, change.select.end)).toBe('b\n  - c');
  });

  it('箇条書きでない行が混ざれば何もしない', () => {
    expect(tab('ふつう|')).toBeUndefined();
  });
});

describe('補完するもの', () => {
  const context = (marked: string) => completionContext(marked.replace('|', ''), marked.indexOf('|'));

  it('@ の後ろはラベル、@import "…" の中はパス', () => {
    expect(context('図は @fig-lo|')).toMatchObject({ kind: 'reference', typed: 'fig-lo' });
    expect(context('@import "../shared/gl|')).toMatchObject({ kind: 'import', typed: '../shared/gl' });
  });

  it('メールアドレス・コードの中では出さない', () => {
    expect(context('a@b|')).toBeUndefined();
    expect(context('`@fig|')).toBeUndefined();
    expect(context('```\n@fig|\n```')).toBeUndefined();
  });

  it('文書と取り込んだ文書のラベルを、ビルドと同じ番号で挙げる', () => {
    const files: Record<string, string> = {
      'part.md': '## 共有の節 {#sec-shared}\n',
    };
    const source = '# 本 {#sec-top}\n\n@import "a.dgm" {#fig-a caption="図 A"}\n\n@import "part.md"\n';
    const found = labelCandidates(source, path => files[path]);
    expect(found.map(one => [one.label, one.kind])).toEqual(expect.arrayContaining([
      ['sec-top', 'section'], ['fig-a', 'figure'], ['sec-shared', 'section'],
    ]));
    expect(found.find(one => one.label === 'fig-a')).toMatchObject({ number: '1', caption: '図 A' });
  });
});

describe('frontmatter の中の位置', () => {
  const at = (text: string) => frontmatterContext(text.replace('|', ''), text.indexOf('|'));
  it('行頭はキー、ほかの行のキーを present に持つ', () => {
    expect(at('---\ntitle: T\nve|\nauthor: A\n---\n')).toEqual({ kind: 'key', from: 13, to: 15, typed: 've', present: ['title', 'author'] });
    expect(at('---\nti|tle\n---\n')).toMatchObject({ kind: 'key', from: 4, to: 9 });
  });
  it('コロンのあとは値', () => {
    expect(at('---\npaper: A|\n---\n')).toEqual({ kind: 'value', key: 'paper', from: 11, typed: 'A' });
  });
  it('閉じた先や、字下げした行、値の書かれた行の頭では何もしない', () => {
    expect(at('---\ntitle: T\n---\n|')).toBeUndefined();
    expect(at('---\nlist:\n  |\n---\n')).toBeUndefined();
    expect(at('---\n|title: T\n---\n')).toBeUndefined();
    expect(at('# T\n|')).toBeUndefined();
  });
});

describe('wrapping a selection', () => {
  /** The text after a change, with the selection in [ ]. */
  const wrapped = (text: string, change: TextChange | undefined): string | undefined => {
    if (!change) return undefined;
    const after = text.slice(0, change.start) + change.text + text.slice(change.end);
    return `${after.slice(0, change.select.start)}[${after.slice(change.select.start, change.select.end)}]${after.slice(change.select.end)}`;
  };

  it('puts a quote or a bracket round what is selected, which stays selected', () => {
    expect(wrapped('a word here', wrapSelection('a word here', 2, 6, '`'))).toBe('a `[word]` here');
    expect(wrapped('a word here', wrapSelection('a word here', 2, 6, '('))).toBe('a ([word]) here');
    expect(wrapped('a word here', wrapSelection('a word here', 2, 6, '"'))).toBe('a "[word]" here');
    expect(wrapped('語を囲う', wrapSelection('語を囲う', 0, 1, '「'))).toBe('「[語]」を囲う');
  });

  it('leaves the key to type itself with nothing selected, or for a key that opens no pair', () => {
    expect(wrapSelection('a word', 2, 2, '(')).toBeUndefined();
    expect(wrapSelection('a word', 2, 6, 'x')).toBeUndefined();
    expect(wrapSelection('a word', 2, 6, ')')).toBeUndefined();
  });
});

describe('commenting lines out', () => {
  it('wraps the line the cursor is on, and takes the comment off again', () => {
    const text = 'one\ntwo\nthree';
    const once = toggleComment(text, 5, 5);
    const after = text.slice(0, once.start) + once.text + text.slice(once.end);
    expect(after).toBe('one\n<!-- two -->\nthree');
    expect(once.select).toEqual({ start: 10, end: 10 });
    const back = toggleComment(after, once.select.start, once.select.end);
    expect(after.slice(0, back.start) + back.text + after.slice(back.end)).toBe(text);
    expect(back.select).toEqual({ start: 5, end: 5 });
  });

  it('comments out part of a line on its own, and takes it off again', () => {
    const text = 'keep this out of it';
    const once = toggleComment(text, 5, 9);
    const after = text.slice(0, once.start) + once.text + text.slice(once.end);
    expect(after).toBe('keep <!-- this --> out of it');
    expect(after.slice(once.select.start, once.select.end)).toBe('this');
    const back = toggleComment(after, once.select.start, once.select.end);
    expect(after.slice(0, back.start) + back.text + after.slice(back.end)).toBe(text);
    expect(text.slice(back.select.start, back.select.end)).toBe('this');
    // The whole comment selected comes off too.
    const whole = toggleComment(after, 5, 18);
    expect(after.slice(0, whole.start) + whole.text + after.slice(whole.end)).toBe(text);
  });

  it('comments the whole line when the whole line is selected', () => {
    const text = 'one\ntwo\n';
    const change = toggleComment(text, 4, 7);
    expect(text.slice(0, change.start) + change.text + text.slice(change.end)).toBe('one\n<!-- two -->\n');
  });

  it('wraps every line the selection touches in one comment', () => {
    const text = 'one\ntwo\nthree\n';
    const change = toggleComment(text, 1, 6);
    expect(text.slice(0, change.start) + change.text + text.slice(change.end)).toBe('<!-- one\ntwo -->\nthree\n');
  });

  it('keeps the indentation outside the comment', () => {
    const text = '  - item';
    const change = toggleComment(text, 4, 4);
    expect(change.text).toBe('  <!-- - item -->');
    expect(toggleComment(change.text, 8, 8).text).toBe('  - item');
  });
});
