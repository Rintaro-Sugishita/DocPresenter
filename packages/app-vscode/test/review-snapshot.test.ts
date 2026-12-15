// 未コミットの変更の上で付けた指摘：その時点のファイルを git に入れておき
// （コミットはしない）、あとの編集をたどれるようにする。

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { locateAnchor, withContext } from '@docpresenter/base';
import { parseReviewFile } from '@docpresenter/markdown';
import { addNote } from '../src/review-host.js';
import { give, held, Uri } from './fake-vscode.js';

const bytes = (text: string): number => new TextEncoder().encode(text).length;
const at = (text: string, piece: string, quote = piece) => {
  const start = bytes(text.slice(0, text.indexOf(piece)));
  return { start, end: start + bytes(quote), quote };
};

describe('未コミットの変更に付けた指摘', () => {
  const work = mkdtempSync(join(tmpdir(), 'dp-snapshot-'));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const repo = join(work, 'repo');
  mkdirSync(join(repo, 'docs'), { recursive: true });
  const run = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  run('init', '-q');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'test');
  const committed = '# 設計\n\n管理者 は利用者を登録できる。\n\n管理者 は操作の記録を読める。\n';
  writeFileSync(join(repo, 'docs', 'a.md'), committed);
  run('add', '.');
  run('commit', '-q', '-m', 'first');
  const root = Uri.file(repo);
  const key = (path: string): string => Uri.joinPath(root, ...path.split('/')).path;

  it('その時点のファイルを git に入れ、アンカーに snapshot として書く。あとの編集はそれでたどれる', async () => {
    // 保存していない（コミットもしていない）編集の上で、2 つ目の「管理者」に指摘を付ける
    const edited = committed.replace('# 設計\n\n', '# 設計\n\n前書きを足した。\n\n');
    give({ [key('docs/a.md')]: edited });
    const anchor = withContext({ file: 'docs/a.md', ...at(edited, '管理者 は操作', '管理者') }, edited);
    const chosen = { file: 'reviews/r.review.yml' };
    expect(await addNote(root, 'docs/a.md', { anchor, precision: 'text', body: '記録とは何か' }, chosen)).toBeUndefined();

    const [comment] = parseReviewFile(held.get(key('reviews/r.review.yml'))!, 'reviews/r.review.yml');
    expect(comment!.uncommitted).toBe(true);
    expect(comment!.prefix).toBe(anchor.prefix);
    expect(comment!.snapshot).toMatch(/^[0-9a-f]{40,64}$/);
    // git の中に、指摘を付けたときのファイルがそのまま残っている
    const kept = run('cat-file', 'blob', comment!.snapshot!);
    expect(kept).toBe(edited);

    // さらに編集が進んでも、残したファイルから今の位置がたどれる
    const now = edited.replace('前書きを足した。', '前書きを足して、もう少し長くした。\n\n管理者 について');
    const found = locateAnchor(comment as never, now, kept);
    expect(found.start).toBe(at(now, '管理者 は操作').start);
  });

  it('コミットと同じファイルなら、未コミットとは書かず、そのコミットの中のファイルのオブジェクトを書く', async () => {
    give({ [key('docs/a.md')]: committed });
    const anchor = withContext({ file: 'docs/a.md', ...at(committed, '管理者 は利用者', '管理者') }, committed);
    const chosen = { file: 'reviews/s.review.yml' };
    expect(await addNote(root, 'docs/a.md', { anchor, precision: 'text', body: '登録の条件は' }, chosen)).toBeUndefined();
    const [comment] = parseReviewFile(held.get(key('reviews/s.review.yml'))!, 'reviews/s.review.yml');
    expect(comment!.uncommitted).toBe(false);
    expect(comment!.snapshot).toBe(run('rev-parse', 'HEAD:docs/a.md').trim());
  });

  it('コミットが amend で消えても、ファイルのオブジェクトから差分をたどる', async () => {
    give({ [key('docs/a.md')]: committed });
    const anchor = withContext({ file: 'docs/a.md', ...at(committed, '管理者 は操作', '管理者') }, committed);
    const chosen = { file: 'reviews/t.review.yml' };
    expect(await addNote(root, 'docs/a.md', { anchor, precision: 'text', body: '記録の保存期間は' }, chosen)).toBeUndefined();
    const [comment] = parseReviewFile(held.get(key('reviews/t.review.yml'))!, 'reviews/t.review.yml');

    // 文書は変えずに amend し、さらに編集してコミットする。元のコミットは
    // もう読めないものとして（gc 後や別の clone）、オブジェクトだけで追う
    run('commit', '-q', '--amend', '-m', 'first, amended');
    const now = committed.replace('# 設計\n\n', '# 設計\n\n管理者 の定義を先に書く。\n\n');
    writeFileSync(join(repo, 'docs', 'a.md'), now);
    run('commit', '-q', '-am', 'second');
    const kept = run('cat-file', 'blob', comment!.snapshot!);
    expect(kept).toBe(committed);
    const found = locateAnchor(comment as never, now, kept);
    expect(found.start).toBe(at(now, '管理者 は操作').start);
  });
});
