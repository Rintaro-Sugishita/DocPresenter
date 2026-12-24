import { describe, expect, it } from 'vitest';
import { build, checkWorkspace, readGraph, readIndex, singleMarkdown, type Workspace } from '../src/index.js';

const workspace = (files: Record<string, string>): Workspace => ({
  list: () => Object.keys(files),
  read: path => files[path],
});

const requirements = '---\ndocument: RQ-001\ntitle: 要件定義書\noutput: [html]\n---\n\n# 要件定義書\n\n'
  + '## 概要\n\n本文\n\n## ログイン {#req-login}\n\nID でログインできること。\n\n'
  + '@import "rq/flow.dgm" {#fig-flow caption="流れ"}\n';
const design = '---\ndocument: SD-001\ntitle: 設計書\noutput: [html]\n---\n\n# 設計書\n\n'
  + '## 認証の設計 {#des-login}\n\n@RQ-001:req-login を実現する。流れは @RQ-001:fig-flow、自分の章は @SD-001:des-login。\n\n'
  + '## 図 {#sec-fig}\n\n@import "sd/flow.dgm" {#fig-flow caption="設計の流れ"}\n\n@fig-flow を見る。\n';
const files = (more: Record<string, string> = {}): Record<string, string> => ({
  'docs/rq.md': requirements,
  'docs/rq/flow.dgm': 'flow {\n  a --> b\n}\n',
  'docs/sd.md': design,
  'docs/sd/flow.dgm': 'flow {\n  c --> d\n}\n',
  ...more,
});

describe('インデックス', () => {
  it('文書ごとにラベルと番号を持ち、文書をまたぐ参照の行き先を持つ', () => {
    const index = readIndex(workspace(files()), 'ja');
    expect(index.format).toBe('docpresenter-index');
    expect(index.documents.map(one => [one.path, one.number, one.title])).toEqual([
      ['docs/rq.md', 'RQ-001', '要件定義書'],
      ['docs/sd.md', 'SD-001', '設計書'],
    ]);
    const login = index.documents[0]!.elements.find(one => one.label === 'req-login')!;
    expect(login).toMatchObject({ kind: 'requirement', number: '2', words: '2 節', caption: 'ログイン', file: 'docs/rq.md' });

    const across = index.references.find(one => one.label === 'req-login')!;
    expect(across).toMatchObject({ path: 'docs/sd.md', document: 'RQ-001', within: 'des-login', target: 'docs/rq.md' });
    // A trace: the design section refers to the requirement.
    const traces = index.references
      .filter(one => one.within?.startsWith('des-') && one.label.startsWith('req-'))
      .map(one => [one.within, one.label]);
    expect(traces).toEqual([['des-login', 'req-login']]);
  });

  it('レビューの指摘を持つ', () => {
    const review = 'round: 第 1 回\ncomments:\n  - id: 1\n    anchor:\n      file: docs/sd.md\n      start: 10\n      end: 20\n      quote: 設計\n'
      + '    context:\n      document: docs/sd.md\n    body: 直してください\n    status: open\n';
    const index = readIndex(workspace(files({ 'reviews/r1.review.yml': review })), 'ja');
    expect(index.reviews).toHaveLength(1);
    expect(index.reviews[0]).toMatchObject({ round: 'reviews/r1.review.yml', id: 1, body: '直してください', status: 'open' });
  });
});

describe('文書をまたぐ参照', () => {
  it('相手の文書の番号で読み、同じ名前の自分のラベルと取り違えない', async () => {
    const result = await build(workspace(files()), { only: ['docs/sd.md'], locale: 'ja', style: () => '' });
    expect(result.diagnostics.filter(one => one.severity === 'error')).toEqual([]);
    const html = result.artifacts.find(one => one.root === 'docs/sd.md')!.text!;
    expect(html).toContain('>要件定義書 2 節</span> を実現する');
    // `@RQ-001:fig-flow` is the requirements' figure 1, not this document's fig-flow.
    expect(html).toContain('data-ref="RQ-001:fig-flow"');
    expect(html).toContain('>要件定義書 図 1</span>');
    // Its own number names itself.
    expect(html).toContain('href="#des-login"');
    expect(html).not.toContain('@RQ-001');
  });

  it('相手の文書に無いラベルはエラーになる', () => {
    const broken = design.replace('@RQ-001:req-login', '@RQ-001:req-gone');
    const result = checkWorkspace(workspace(files({ 'docs/sd.md': broken })), { locale: 'ja' });
    const errors = result.diagnostics.filter(one => one.severity === 'error');
    expect(errors.map(one => [one.path, one.message])).toEqual([
      ['docs/sd.md', '参照先が見つかりません: @RQ-001:req-gone（要件定義書 にこのラベルはありません）'],
    ]);
  });

  it('どの文書にも無い文書番号は、書き出す文書ではエラーになる', () => {
    const broken = design.replace('@RQ-001:req-login', '@RQ-999:req-login');
    const result = checkWorkspace(workspace(files({ 'docs/sd.md': broken })), { locale: 'ja' });
    const errors = result.diagnostics.filter(one => one.severity === 'error');
    expect(errors.map(one => one.message)).toEqual(['文書番号 RQ-999 の文書が見つかりません']);
  });

  it('1 つの md に書き出すときも相手の文書の番号で読む', () => {
    const ws = workspace(files());
    const root = readGraph(ws).roots.find(one => one.path === 'docs/sd.md')!;
    const result = singleMarkdown(ws, root, { out: 'out/sd.md', theme: '', locale: 'ja' });
    expect(result.text).toContain('要件定義書 2 節 を実現する。流れは 要件定義書 図 1、自分の章は 1 節。');
  });
});

describe('1 つの文書だけを書き出すとき', () => {
  const broken = '---\ndocument: SD-002\ntitle: 誤り\noutput: [html]\n---\n\n# 誤り\n\n@XX-9:req-a を見る。\n';
  const severityOf = async (only: string): Promise<string | undefined> =>
    (await build(workspace(files({ 'docs/bad.md': broken })), { only: [only], locale: 'ja', style: () => '' }))
      .diagnostics.find(one => one.id === 'build.unknownDocument')?.severity;
  it('ほかの文書にある参照の誤りでは失敗しない', async () => {
    expect(await severityOf('docs/sd.md')).toBe('warning');
  });
  it('その文書にある誤りでは失敗する', async () => {
    expect(await severityOf('docs/bad.md')).toBe('error');
  });
});
