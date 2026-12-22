import { describe, expect, it } from 'vitest';
import {
  expandDocument, parseDocument, renderDocument, resolveDocument, resolveInPlace,
} from '../src/index.js';

const FILES: Record<string, string> = {
  'a/revision.md': '## 改訂履歴 {#sec-revision}\n\n### 版 {#sec-version}\n\n@import "one.dgm" {#fig-one}\n\n@import "deep/more.md"\n',
  'a/deep/more.md': '## 補足 {#sec-more}\n',
  'a/plain.md': '見出しの無い文書。\n',
};
const read = (path: string): string | undefined => FILES[path];

const numbers = (source: string): (string | undefined)[] => {
  const doc = parseDocument(source);
  const resolved = resolveInPlace(doc, read);
  return doc.blocks.filter(block => block.kind !== 'separator')
    .map(block => resolved.elements.find(element => element.block === block)?.number);
};

describe('取り込みを展開しない画面の採番', () => {
  it('取り込んだ文書より後ろの番号が、展開した出力と同じになる', () => {
    const source = '# 題\n\n@import "a/revision.md"\n\n---\n\n## 概要 {#sec-a}\n\n@import "b.dgm" {#fig-b}\n';
    expect(numbers(source)).toEqual([undefined, undefined, '3', '2']);

    const doc = parseDocument(source);
    const built = resolveDocument(expandDocument(doc, 'document.md', read).document);
    const shown = resolveInPlace(doc, read);
    expect(shown.elements.map(one => [one.label, one.number])).toEqual(built.elements.map(one => [one.label, one.number]));
  });

  it('題名より前で取り込んでも、出力と同じ見出しを題名とみなす', () => {
    expect(numbers('@import "a/revision.md"\n\n# 題\n\n## 概要\n')).toEqual([undefined, '1', '1.1']);
  });

  it('読めない文書・見出しの無い文書・取り込みの連続でもずれない', () => {
    expect(numbers('# 題\n\n@import "gone.md"\n\n@import "a/plain.md"\n\n@import "a/revision.md"\n\n@import "https://example.com/x.md"\n\n## 概要\n'))
      .toEqual([undefined, undefined, undefined, undefined, undefined, '3']);
  });

  it('見出しを借りたシートの名前にも番号が付き、取り込んだ先のラベルも参照できる', () => {
    const doc = parseDocument('# 題\n\n@sec-more を見る。\n\n---\n\n## 概要\n\n---\n\n@import "a/revision.md"\n');
    const html = renderDocument(doc, resolveInPlace(doc, read), { loader: { read } });
    expect(html).toContain('data-number="2" data-title="2 改訂履歴"');
    expect(html).toMatch(/data-ref="sec-more"[^>]*>[^<]*3/);
  });
});
