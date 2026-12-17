// Where a comment on one cell of a table goes in the file, and which cell a
// range of the file is on.

import { describe, expect, it } from 'vitest';
import { sliceBytes } from '@docpresenter/base';
import { parse } from 'yaml';
import { reviewTagsFrom, tagPair, tagsOf, withTag } from '@docpresenter/markdown';
import { fieldRanges, proseCellAt, tableCellAt, tableCellSpan } from '../src/view/review-cells.js';

const TABLE = [
  '# 項目',
  '| 項目 | 必須 | 説明 |',
  '|------|:----:|------|',
  '| 氏名 |  ○   | 全角 |',
  '| 電話 |  ○   |      |',
  '',
].join('\n');

describe('cells of a table, in its file', () => {
  it('finds each field of a grid line without its padding, an empty one as its padding', () => {
    const line = '| a  |  ○ |   |';
    expect(fieldRanges(line).map(one => line.slice(one.start, one.end))).toEqual(['a', '○', '   ']);
    expect(fieldRanges('| a \\| b | c |').map(one => '| a \\| b | c |'.slice(one.start, one.end))).toEqual(['a \\| b', 'c']);
  });

  it('gives the bytes of a cell named as the page names it', () => {
    const second = tableCellSpan(TABLE, '1/1')!;
    expect(sliceBytes(TABLE, second.start, second.end)).toBe('○');
    // The second ○, not the first: the row is the one named.
    expect(second.start).toBeGreaterThan(TABLE.indexOf('電話'));
    const head = tableCellSpan(TABLE, 'h/2')!;
    expect(sliceBytes(TABLE, head.start, head.end)).toBe('説明');
    expect(tableCellSpan(TABLE, '9/0')).toBeUndefined();
  });

  it('names the cell a range is in, and none for a range across cells', () => {
    const span = tableCellSpan(TABLE, '1/1')!;
    expect(tableCellAt(TABLE, span.start, span.end)).toBe('1/1');
    const name = tableCellSpan(TABLE, '0/0')!;
    expect(tableCellAt(TABLE, name.start, span.end)).toBeUndefined();
  });

  it('finds a cell of a Markdown table in a block of the document', () => {
    const doc = `# 題\n\n本文\n\n${TABLE.split('\n').slice(1).join('\n')}`;
    const block = { start: Buffer.byteLength(doc.slice(0, doc.indexOf('|'))), end: Buffer.byteLength(doc) };
    const at = Buffer.byteLength(doc.slice(0, doc.lastIndexOf('○')));
    expect(proseCellAt(doc, block, at, at + 3)).toEqual({ table: 0, row: 2, column: 1 });
  });
});

describe('tags', () => {
  it('reads tags written as a list or as one line', () => {
    expect(tagsOf(['誤記', ' 仕様 ', '誤記', ''])).toEqual(['誤記', '仕様']);
    expect(tagsOf('誤記, 仕様、質問')).toEqual(['誤記', '仕様', '質問']);
    expect(tagsOf(undefined)).toEqual([]);
  });

  it('reads a key and its value as one tag, as a string or as the map YAML makes of it', () => {
    expect(tagsOf(parse('tags:\n  - 誤記\n  - 重要度: 高\n  - "担当：田中"\n').tags)).toEqual(['誤記', '重要度: 高', '担当: 田中']);
    expect(tagsOf(parse('tags: [誤記, "重要度: 高"]').tags)).toEqual(['誤記', '重要度: 高']);
    expect(tagPair('重要度: 高')).toEqual({ key: '重要度', value: '高' });
    expect(tagPair('誤記')).toBeUndefined();
  });

  it('keeps one value for a key', () => {
    expect(withTag(['誤記', '重要度: 低'], '重要度: 高')).toEqual(['誤記', '重要度: 高']);
    expect(withTag(['誤記'], '仕様')).toEqual(['誤記', '仕様']);
    expect(withTag(['誤記'], '誤記')).toEqual(['誤記']);
  });

  it('takes the tags a repository offers from its settings', () => {
    expect(reviewTagsFrom({ review: { tags: ['誤記', '仕様'] } })).toEqual(['誤記', '仕様']);
    expect(reviewTagsFrom({ cover: {} })).toEqual([]);
    expect(reviewTagsFrom(undefined)).toEqual([]);
  });
});
