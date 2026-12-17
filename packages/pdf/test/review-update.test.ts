// An engineer's two lines of a review file — the state and the answer — set
// from the screen, and nothing else in the file moved.

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { removeReviewEntry, updateReviewEntry } from '../src/index.js';

const REVIEW = [
  '# 指摘管理表',
  'round: "第 1 回"',
  'comments:',
  '  - id: 1',
  '    anchor:',
  '      file: docs/a.md',
  '    body:   "最小長を 12 文字に"',
  '    status: open',
  '    author: "発注者"',
  '',
  '  - id: 2',
  '    body: "枠の外に見える"',
  '    status: resolved',
  '    reply: |',
  '      intra グループに api を含めた。',
  '      枠の位置も直した。',
  '    replies:',
  '      - body: "確認しました"',
  '',
].join('\n');

/** The lines that differ between two texts. */
const changed = (before: string, after: string) => {
  const a = before.split('\n');
  const b = after.split('\n');
  return b.filter(line => !a.includes(line)).concat(a.filter(line => !b.includes(line)).map(line => `-${line}`));
};

describe('指摘の状態と回答', () => {
  it('指摘の文を直すと、body の行だけが変わる', () => {
    const after = updateReviewEntry(REVIEW, 1, { body: '最小長は 12 文字以上に' })!;
    expect(changed(REVIEW, after)).toEqual(['    body: "最小長は 12 文字以上に"', '-    body:   "最小長を 12 文字に"']);
    expect(parse(after).comments[0].body).toBe('最小長は 12 文字以上に');
    // 空の文は書かない。
    expect(updateReviewEntry(REVIEW, 1, { body: '  ' })).toBe(REVIEW);
  });

  it('状態を変えると、その 1 行だけが変わる', () => {
    const after = updateReviewEntry(REVIEW, 1, { status: 'question' })!;
    expect(changed(REVIEW, after)).toEqual(['    status: question', '-    status: open']);
    expect(parse(after).comments[0].status).toBe('question');
  });

  it('回答の無い指摘に回答を書くと、状態の下に足される', () => {
    const after = updateReviewEntry(REVIEW, 1, { status: 'resolved', reply: '12 文字に変えました。\n版 1.3 で反映。' })!;
    const yaml = parse(after);
    expect(yaml.comments[0]).toMatchObject({ status: 'resolved', reply: '12 文字に変えました。\n版 1.3 で反映。', author: '発注者' });
    const lines = after.split('\n');
    expect(lines[lines.indexOf('    status: resolved') + 1]).toMatch(/^ {4}reply: "/);
  });

  it('複数行の回答も、まるごと置き換わる。返信の一覧は残る', () => {
    const after = updateReviewEntry(REVIEW, 2, { reply: '枠を直しました' })!;
    const yaml = parse(after);
    expect(yaml.comments[1].reply).toBe('枠を直しました');
    expect(yaml.comments[1].replies).toEqual([{ body: '確認しました' }]);
    expect(after).not.toContain('intra グループに');
  });

  it('回答を空にすると、回答の行が消える', () => {
    const after = updateReviewEntry(REVIEW, 2, { reply: '' })!;
    expect(parse(after).comments[1].reply).toBeUndefined();
    expect(parse(after).comments[1].status).toBe('resolved');
  });

  it('無い番号には何もしない', () => {
    expect(updateReviewEntry(REVIEW, 9, { status: 'resolved' })).toBeUndefined();
  });
});

describe('指摘の削除', () => {
  it('その指摘の行だけが消え、ほかは動かない', () => {
    const after = removeReviewEntry(REVIEW, 1)!;
    expect(after.split('\n').slice(0, 4)).toEqual(['# 指摘管理表', 'round: "第 1 回"', 'comments:', '  - id: 2']);
    expect((parse(after) as { comments: { id: number }[] }).comments.map(one => one.id)).toEqual([2]);
  });
  it('最後の指摘は、後ろの空行ごと消える', () => {
    const after = removeReviewEntry(REVIEW, 2)!;
    expect(after.endsWith('    author: "発注者"\n')).toBe(true);
    expect((parse(after) as { comments: { id: number }[] }).comments.map(one => one.id)).toEqual([1]);
  });
  it('ない番号は undefined', () => {
    expect(removeReviewEntry(REVIEW, 9)).toBeUndefined();
  });
});

describe('指摘のタグ', () => {
  it('タグを付けると 1 行だけ足され、読み直すとタグになる', async () => {
    const after = updateReviewEntry(REVIEW, 1, { tags: ['誤記', '仕様'] })!;
    expect(changed(REVIEW, after)).toEqual(['    tags: ["誤記", "仕様"]']);
    const { parseReviewFile } = await import('@docpresenter/markdown');
    expect(parseReviewFile(after, 'r')[0]!.tags).toEqual(['誤記', '仕様']);
  });

  it('付け直すとその行だけが変わり、空にすると行ごと消える', () => {
    const once = updateReviewEntry(REVIEW, 1, { tags: ['誤記'] })!;
    const twice = updateReviewEntry(once, 1, { tags: ['質問'] })!;
    expect(changed(once, twice)).toEqual(['    tags: ["質問"]', '-    tags: ["誤記"]']);
    expect(updateReviewEntry(twice, 1, { tags: [] })).toBe(REVIEW);
  });
});
