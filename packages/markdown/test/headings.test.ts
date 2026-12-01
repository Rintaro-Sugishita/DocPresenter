// Every heading an anchor, labelled or not, for a link to land on.

import { describe, expect, it } from 'vitest';
import { headingAttribute, headingsOf, pagesOf, parseDocument, setHeadingAttribute, renderDocument, resolveDocument, slugOf } from '../src/index.js';

const render = (source: string): string => {
  const document = parseDocument(source);
  return renderDocument(document, resolveDocument(document), { loader: { read: () => undefined } });
};

describe('見出しのアンカー', () => {
  it('ラベルの無い見出しにも、GitHub と同じ作り方の id が付く（同じ語は -1, -2）', () => {
    const html = render('# 概要\n\n## 背景と目的\n\n## Usage Guide\n\n## 背景と目的\n\n## 目的 {#sec-goal}\n');
    expect(html).toContain('<h2 id="背景と目的"');
    expect(html).toContain('<h2 id="usage-guide"');
    expect(html).toContain('<h2 id="背景と目的-1"');
    expect(html).toContain('<h2 id="sec-goal"');
    expect(slugOf('**API** の `GET` 一覧（v2）')).toBe('api-の-get-一覧v2');
    expect(headingsOf(parseDocument('# 題\n\n## 目的 {#sec-goal}\n')).map(one => one.id)).toEqual(['題', 'sec-goal']);
  });
});

describe('見出しで用紙の向きを変える', () => {
  const source = [
    '# 題', '', '前置き', '',
    '## 画面項目一覧 {#sec-items page="landscape"}', '', '横の本文', '',
    '### 細目', '', '細目の本文', '',
    '@import "a.table" {page="portrait"}', '',
    '## 次の節', '', '縦に戻る', '',
  ].join('\n');

  it('ラベルと属性を一緒に読み、見出しの文字には残さない', () => {
    const heading = parseDocument(source).blocks.find(one => one.kind === 'heading' && one.level === 2)!;
    expect(heading).toMatchObject({ text: '画面項目一覧', label: 'sec-items' });
    expect(heading.kind === 'heading' && heading.attributes.get('page')).toBe('landscape');
    // 属性だけでも、波括弧が属性でなければ見出しの文字のまま
    expect(parseDocument('## 一覧 {page=landscape}\n').blocks[0]).toMatchObject({ text: '一覧', label: undefined });
    expect(parseDocument('## 集合 {a, b}\n').blocks[0]).toMatchObject({ text: '集合 {a, b}' });
  });

  it('次の同じ高さの見出しまでを、その向きにする（下の見出しも含む・図表の指定が先）', () => {
    const document = parseDocument(source);
    const pages = pagesOf(document);
    const at = (text: string) => document.blocks.find(one => (one.kind === 'heading' || one.kind === 'prose') && one.text.includes(text))!;
    expect(pages.get(at('前置き'))).toBeUndefined();
    expect(pages.get(at('画面項目一覧'))).toBe('landscape');
    expect(pages.get(at('細目の本文'))).toBe('landscape');
    expect(pages.get(at('次の節'))).toBeUndefined();
    const html = render(source);
    expect(html).toMatch(/<h2 id="sec-items"[^>]*data-page="landscape"/);
    expect(html).toMatch(/<div class="dp-prose"[^>]*data-page="landscape"[^>]*>\s*<p>細目の本文/);
    expect(html).toMatch(/data-path="a.table" data-page="portrait"/);
    expect(html).not.toMatch(/data-page="[a-z]+"[^>]*>\s*<p>縦に戻る/);
  });
});

describe('見出しの属性を書き換える', () => {
  it('ラベルとほかの属性を残して、page だけを足す・変える・消す', () => {
    expect(setHeadingAttribute('## 一覧', 'page', 'landscape')).toBe('## 一覧 {page="landscape"}');
    expect(setHeadingAttribute('## 一覧 {#sec-list}', 'page', 'landscape')).toBe('## 一覧 {#sec-list page="landscape"}');
    expect(setHeadingAttribute('## 一覧 {#sec-list page="landscape"}', 'page', 'portrait')).toBe('## 一覧 {#sec-list page="portrait"}');
    expect(setHeadingAttribute('## 一覧 {#sec-list page="landscape"}', 'page', undefined)).toBe('## 一覧 {#sec-list}');
    expect(setHeadingAttribute('## 一覧 {page=landscape}', 'page', undefined)).toBe('## 一覧');
    expect(setHeadingAttribute('## 集合 {a, b}', 'page', 'landscape')).toBe('## 集合 {a, b} {page="landscape"}');
    expect(setHeadingAttribute('本文', 'page', 'landscape')).toBe('本文');
    expect(headingAttribute('## 一覧 {#sec-list page="landscape"}', 'page')).toBe('landscape');
    expect(headingAttribute('## 一覧 {#sec-list}', 'page')).toBeUndefined();
  });
});
