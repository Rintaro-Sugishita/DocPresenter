// The cover in a preview: apart from the first page, as it is printed.

import { describe, expect, it } from 'vitest';
import { coverFieldsFrom, coverRows, parseDocument, renderDocument, resolveDocument } from '../src/index.js';

const SOURCE = [
  '---', 'document: DD-0042', 'version: 1.3', 'reviewer: 佐藤', '---', '',
  '# 設計書', '', '副題', '', '## 概要', '', '本文',
].join('\n');

const render = (source: string, coverPage?: readonly (readonly [string, string])[]): string => {
  const doc = parseDocument(source);
  return renderDocument(doc, resolveDocument(doc, 'ja'), {
    loader: { read: () => undefined, url: () => undefined }, ...(coverPage ? { coverPage } : {}),
  });
};

describe('表紙のプレビュー', () => {
  it('表紙の欄はリポジトリの設定で選び、名前を付けられる', () => {
    const raw = parseDocument(SOURCE).frontmatter.raw;
    expect(coverRows(raw, coverFieldsFrom(undefined), 'ja')).toEqual([['文書番号', 'DD-0042'], ['版', '1.3']]);
    const fields = coverFieldsFrom({ cover: { fields: ['version', { reviewer: '承認' }] } });
    expect(coverRows(raw, fields, 'ja')).toEqual([['版', '1.3'], ['承認', '佐藤']]);
    expect(coverRows(raw, coverFieldsFrom({ cover: { fields: [] } }), 'ja')).toEqual([]);
  });

  it('最初の ## の前で表紙を区切り、欄を並べる', () => {
    const html = render(SOURCE, [['文書番号', 'DD-0042']]);
    const end = html.indexOf('dp-cover-end');
    expect(end).toBeGreaterThan(html.indexOf('副題'));
    expect(end).toBeLessThan(html.indexOf('概要'));
    expect(html).toContain('<dt>文書番号</dt><dd>DD-0042</dd>');
  });

  it('頼まれなければ、# で始まらなければ、そのまま', () => {
    expect(render(SOURCE)).not.toContain('dp-cover-end');
    expect(render('## 概要\n\n本文', [])).not.toContain('dp-cover-end');
  });
});
