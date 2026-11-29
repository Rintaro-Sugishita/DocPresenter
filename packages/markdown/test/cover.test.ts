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

  it('# から最初の ## の直前までが表紙の 1 ページ、## からが次のページ', () => {
    const html = render(SOURCE, [['文書番号', 'DD-0042']]);
    const sections = html.split('<section ').slice(1);
    expect(sections).toHaveLength(2);
    expect(sections[0]).toContain('dp-cover-sheet');
    expect(sections[0]).toContain('data-sheet="1"');
    expect(sections[0]).toContain('data-title="表紙"');
    expect(sections[0]).toContain('副題');
    expect(sections[0]).toContain('<dt>文書番号</dt><dd>DD-0042</dd>');
    expect(sections[0]).not.toContain('概要');
    expect(sections[1]).toContain('data-sheet="1"');
    expect(sections[1]).toContain('data-after-cover="true"');
    expect(sections[1]).toMatch(/data-title="[^"]*概要"/);
    expect(sections[1]).toContain('本文');
  });

  it('頼まれなければ、# で始まらなければ、そのまま', () => {
    expect(render(SOURCE)).not.toContain('dp-cover-sheet');
    expect(render(SOURCE).split('<section ')).toHaveLength(2);
    expect(render('## 概要\n\n本文', [])).not.toContain('dp-cover-sheet');
  });
});
