import { describe, expect, it } from 'vitest';
import { applyEdit, type Edit } from '@docpresenter/base';
import { runBuild } from '../src/build-command.js';
import { SheetEditorProvider } from '../src/sheet-editor.js';
import type { FromView, ToView } from '../src/protocol.js';
import { documentAt, give, held, moveCaret, picks, saved, shown, trashed, written } from './fake-vscode.js';

const DOC = [
  '# 認証機能 設計書',
  '',
  '最初の段落。',
  '',
  '@import "auth/login.dgm" #fig-login "ログイン画面"',
  '',
].join('\n');
const DGM = ['free {', '  a [あ]', '}', '', 'layout {', '  a @ (10, 20)', '}', ''].join('\n');

/** What the extension keeps for itself, across every editor a test opens. */
const kept = new Map<string, unknown>();

/** Opens the editor on a document and gives the test the two directions. */
async function open(
  files: Readonly<Record<string, string>> = { 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM },
  path = 'docs/design.md',
) {
  give(files);
  const sent: ToView[] = [];
  let receive: ((message: FromView) => unknown) | undefined;
  const panel = {
    webview: {
      options: {},
      html: '',
      cspSource: 'vscode-webview:',
      asWebviewUri: (uri: { toString(): string }) => uri,
      postMessage: (message: ToView) => { sent.push(message); return Promise.resolve(true); },
      onDidReceiveMessage: (listen: (message: FromView) => unknown) => {
        receive = listen;
        return { dispose: () => undefined };
      },
    },
    onDidDispose: () => ({ dispose: () => undefined }),
  };
  const document = await documentAt(path);
  const provider = new SheetEditorProvider(
    {
      extensionUri: { toString: () => 'file:///ext' },
      globalState: { get: (key: string) => kept.get(key), update: async (key: string, value: unknown) => { kept.set(key, value); } },
    } as never);
  await provider.resolveCustomTextEditor(document as never, panel as never, {} as never);
  return {
    sent, document,
    html: () => panel.webview.html,
    say: async (message: FromView) => { await receive?.(message); },
  };
}

describe('VS Code のカスタムエディタ', () => {
  it('開くと、文書と作業場のファイルが画面に渡る', async () => {
    const view = await open();
    await view.say({ kind: 'ready' });
    const opened = view.sent.find(one => one.kind === 'open');
    expect(opened?.kind).toBe('open');
    if (opened?.kind !== 'open') return;
    expect(opened.path).toBe('docs/design.md');
    expect(opened.source).toBe(DOC);
    // 図のファイルも一緒に渡る。読み込みは同期で聞かれるので、後から取りには行けない。
    expect(opened.files['docs/auth/login.dgm']).toBe(DGM);
    expect(opened.commitKey).toBe('ctrl-enter');
    expect(opened.locale).toBe('ja');
  });

  it('図のソースでカーソルが動くと、位置（LF 換算のバイト）が画面に伝わる', async () => {
    const view = await open({ 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM.replace(/\n/g, '\r\n') });
    await view.say({ kind: 'ready' });
    await moveCaret('docs/auth/login.dgm', 'free {\r\n  a [あ]'.length);
    expect(view.sent.at(-1)).toEqual({ kind: 'drawing-cursor', path: 'docs/auth/login.dgm', offset: 'free {\n  a ['.length + 3 + 1 });
    // 文書そのもののカーソルは伝えない。
    const count = view.sent.length;
    await moveCaret('docs/design.md', 3);
    expect(view.sent).toHaveLength(count);
  });

  it('最近使った色を覚えておき、次に開いたときに渡す', async () => {
    const view = await open();
    await view.say({ kind: 'recent-colours', colours: ['#112233'] });
    const next = await open();
    await next.say({ kind: 'ready' });
    expect(next.sent.find(one => one.kind === 'open')).toMatchObject({ recentColours: ['#112233'] });
  });

  it('作業場にチームのテーマがあれば画面に渡り、無ければ同梱のままと伝える', async () => {
    const team = await open({ 'docs/design.md': DOC, '.docpresenter/themes/default/theme.css': 'h1 { color: red }' });
    await team.say({ kind: 'ready' });
    expect(team.sent.find(one => one.kind === 'theme')).toEqual({ kind: 'theme', css: 'h1 { color: red }' });
    const plain = await open({ 'docs/design.md': DOC });
    await plain.say({ kind: 'ready' });
    expect(plain.sent.find(one => one.kind === 'theme')).toEqual({ kind: 'theme' });
  });

  // 画面はこの拡張のスクリプトだけを動かす。設計書の中身を読み込む画面が、
  // どこへでも繋げる画面であってはならない。
  it('画面は拡張のスクリプトしか動かさない（CSP）', async () => {
    const view = await open();
    const html = view.html();
    expect(html).toContain("default-src 'none'");
    expect(/script-src 'nonce-[A-Za-z0-9]{32}'/.test(html)).toBe(true);
    expect(html).not.toContain("script-src 'unsafe-inline'");
    expect(html).not.toContain('http://');
  });

  // 編集は「全文を書き戻す」ではなく「言われたバイト範囲を置き換える」。
  // ここが崩れると、1 文字直しただけで差分がファイル全体になる。
  it('文書の編集は、言われたバイト範囲だけを書き換える', async () => {
    const view = await open();
    await view.say({ kind: 'ready' });
    const at = DOC.indexOf('最初の段落。');
    const span = {
      start: new TextEncoder().encode(DOC.slice(0, at)).length,
      end: new TextEncoder().encode(DOC.slice(0, at + '最初の段落。'.length)).length,
    };
    await view.say({
      kind: 'change', span, description: '段落を書き換える', text: '直した段落。',
    });
    expect(view.document.getText()).toBe(DOC.replace('最初の段落。', '直した段落。'));
    // 文書そのものは VS Code の流儀に任せる——タブの点が見えているので。
    expect(saved).not.toContain('docs/design.md');
  });

  it('図のファイルの編集は、そのファイルに書かれ、保存まで済む', async () => {
    const view = await open();
    await view.say({ kind: 'ready' });
    const edit: Edit = {
      span: { start: DGM.indexOf('[あ]'), end: DGM.indexOf('[あ]') + 5 },
      text: '[い]', description: '文字を変更',
    };
    await view.say({
      kind: 'change', path: 'docs/auth/login.dgm',
      span: edit.span, description: edit.description, text: edit.text,
    });
    expect(held.get('docs/auth/login.dgm')).toBe(applyEdit(DGM, edit));
    // 開いていないファイルが「未保存」のまま残るのは、誰にも見えない状態である
    expect(saved).toContain('docs/auth/login.dgm');
  });

  it('新しい図のファイルは、作業場に書かれる', async () => {
    const view = await open();
    await view.say({ kind: 'ready' });
    await view.say({ kind: 'create', path: 'docs/design/diagram-1.dgm', text: 'free {\n}\n' });
    expect(new TextDecoder().decode(written.get('docs/design/diagram-1.dgm'))).toBe('free {\n}\n');
  });

  // 図のファイル名を変えると、ファイルが動き、ほかの文書の取り込み行もついてくる。
  // 開いている文書は画面が書き直す（続く change）ので、ここでは触らない。
  it('図のファイル名を変えると、ファイルが動き、ほかの文書の取り込み行も直る', async () => {
    const OTHER = '# 概要\n\n@import "auth/login.dgm" {#fig-login}\n\n@import "../shared/x.dgm"\n';
    const view = await open({ 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM, 'docs/overview.md': OTHER });
    await view.say({ kind: 'ready' });
    await view.say({ kind: 'move', from: 'docs/auth/login.dgm', to: 'docs/auth/login-flow.dgm' });
    expect(held.has('docs/auth/login.dgm')).toBe(false);
    expect(held.get('docs/auth/login-flow.dgm')).toBe(DGM);
    expect(held.get('docs/overview.md')).toBe(OTHER.replace('auth/login.dgm', 'auth/login-flow.dgm'));
    expect(saved).toContain('docs/overview.md');
    expect(held.get('docs/design.md')).toBe(DOC);
  });

  it('図のファイルを消すと、ごみ箱へ移る', async () => {
    const view = await open();
    await view.say({ kind: 'ready' });
    await view.say({ kind: 'delete', path: 'docs/auth/login.dgm' });
    expect(held.has('docs/auth/login.dgm')).toBe(false);
    expect(trashed).toEqual([{ path: 'docs/auth/login.dgm', useTrash: true }]);
  });

  it('ほかの文書や図が使っているファイルは消さずに残し、画面に返す', async () => {
    const OTHER = '# 概要\n\n@import "auth/login.dgm"\n';
    const view = await open({ 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM, 'docs/overview.md': OTHER });
    await view.say({ kind: 'ready' });
    await view.say({ kind: 'delete', path: 'docs/auth/login.dgm' });
    expect(held.get('docs/auth/login.dgm')).toBe(DGM);
    expect(trashed).toEqual([]);
    expect(shown.some(message => message.includes('docs/overview.md'))).toBe(true);
    expect(view.sent.some(one => one.kind === 'file' && one.path === 'docs/auth/login.dgm')).toBe(true);

    // 画面の項目一覧として名指している図も「使っている」
    const SCREEN = 'items "../auth/login.table"\n\nfree {\n  a [A]\n}\n';
    const again = await open({ 'docs/design.md': DOC, 'docs/auth/login.table': '| ID |\n|--|\n', 'docs/x/screen.dgm': SCREEN });
    await again.say({ kind: 'ready' });
    await again.say({ kind: 'delete', path: 'docs/auth/login.table' });
    expect(held.has('docs/auth/login.table')).toBe(true);
  });

  it('移す先にもうファイルがあれば、何も変えずに断る', async () => {
    const view = await open({ 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM, 'docs/auth/other.dgm': DGM });
    await view.say({ kind: 'ready' });
    await view.say({ kind: 'move', from: 'docs/auth/login.dgm', to: 'docs/auth/other.dgm' });
    expect(held.has('docs/auth/login.dgm')).toBe(true);
    expect(shown.some(message => message.includes('docs/auth/other.dgm'))).toBe(true);
  });

  // ほかの誰かが同じファイルを書き換えたら、画面は古いものを映していることになる。
  it('外から書き換えられたら、画面に知らせる', async () => {
    const view = await open();
    await view.say({ kind: 'ready' });
    const other = await documentAt('docs/auth/login.dgm');
    other.replace(
      { start: other.positionAt(0), end: other.positionAt(0) } as never, '# 外からの追記\n');
    const told = view.sent.filter(one => one.kind === 'file');
    expect(told.length).toBe(1);
    expect(told[0]?.kind === 'file' && told[0].path).toBe('docs/auth/login.dgm');
  });

  it('自分が書いた変更は、画面に送り返さない（下で勝手に描き直さない）', async () => {
    const view = await open();
    await view.say({ kind: 'ready' });
    await view.say({
      kind: 'change', path: 'docs/auth/login.dgm',
      span: { start: 0, end: 0 }, description: '図形を追加', text: '# 足した\n',
    });
    expect(view.sent.filter(one => one.kind === 'file').length).toBe(0);
  });
});

// 画面は LF で読んだ本文の上で範囲を測る（protocol.ts）。レビューの指摘が
// 「コミット＋バイト範囲」に付く以上、範囲が取り出した機械の改行で変わっては困る。
// CRLF のファイルに当てるのは器の仕事。
describe('CRLF で取り出したファイル', () => {
  const crlf = (text: string): string => text.replace(/\r?\n/g, '\r\n');
  const bytes = (text: string): number => new TextEncoder().encode(text).length;

  it('LF の上で測った範囲が、CRLF の文書のその場所に当たる', async () => {
    const view = await open({ 'docs/design.md': crlf(DOC), 'docs/auth/login.dgm': crlf(DGM) });
    await view.say({ kind: 'ready' });
    const at = DOC.indexOf('最初の段落。');
    await view.say({
      kind: 'change', description: '段落を書き換える', text: '直した段落。\n二行目。',
      span: { start: bytes(DOC.slice(0, at)), end: bytes(DOC.slice(0, at + '最初の段落。'.length)) },
    });
    expect(view.document.getText())
      .toBe(crlf(DOC.replace('最初の段落。', '直した段落。\n二行目。')));
  });

  it('図のファイルも、CRLF のまま書き換わる', async () => {
    const view = await open({ 'docs/design.md': crlf(DOC), 'docs/auth/login.dgm': crlf(DGM) });
    await view.say({ kind: 'ready' });
    const at = DGM.indexOf('a @ (10, 20)');
    const span = { start: bytes(DGM.slice(0, at)), end: bytes(DGM.slice(0, at + 'a @ (10, 20)'.length)) };
    await view.say({
      kind: 'change', path: 'docs/auth/login.dgm', description: '配置を変更',
      span, text: 'a @ (11, 20)',
    });
    expect(held.get('docs/auth/login.dgm')).toBe(crlf(DGM.replace('(10, 20)', '(11, 20)')));
    // 自分で書いた変更を「外からの書き換え」と取り違えない
    expect(view.sent.filter(one => one.kind === 'file').length).toBe(0);
  });

  it('LF のファイルには、LF のまま書く', async () => {
    const view = await open();
    await view.say({ kind: 'ready' });
    await view.say({
      kind: 'change', path: 'docs/auth/login.dgm', description: '図形を追加',
      span: { start: 0, end: 0 }, text: '# 足した\r\n',
    });
    expect(held.get('docs/auth/login.dgm')).toBe(`# 足した\n${DGM}`);
  });
});

describe('レビューの指摘', () => {
  const REVIEW = [
    'round: "第 1 回"', 'via: pdf', '', 'comments:',
    '  - id: 1',
    '    anchor:',
    '      file:   docs/design.md',
    '      start:  29', '      end:    47',
    '      quote:  "最初の段落。"',
    '    context:', '      document: docs/design.md',
    '    body:   "言い回しを直して"', '    status: open',
    '  - id: 2',
    '    anchor:', '      file: docs/other.md', '      start: 0', '      end: 3', '      quote: "x"',
    '    context:', '      document: docs/other.md',
    '    body: "ほかの文書への指摘"', '    status: open',
    '',
  ].join('\n');
  const reviewsSent = (sent: ToView[]) => sent.filter(one => one.kind === 'reviews').pop();

  it('開くと、この文書への指摘だけが画面に渡る', async () => {
    const view = await open({ 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM, 'reviews/r1.review.yml': REVIEW });
    await view.say({ kind: 'ready' });
    const told = reviewsSent(view.sent);
    expect(told?.kind === 'reviews' && told.notes.map(note => [note.key, note.body, note.quote])).toEqual([
      ['reviews/r1.review.yml#1', '言い回しを直して', '最初の段落。'],
    ]);
  });

  it('画面で付けた指摘は、選んだレビューファイルの後ろに足され、画面に渡り直す', async () => {
    const view = await open({ 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM, 'reviews/r1.review.yml': REVIEW });
    await view.say({ kind: 'ready' });
    picks.quick = <T>(items: readonly T[]) => [items.find(item => (item as { path?: string }).path === 'reviews/r1.review.yml')!];
    const quote = '最初の段落。';
    const start = new TextEncoder().encode(DOC.slice(0, DOC.indexOf(quote))).length;
    await view.say({
      kind: 'review-add', precision: 'text', body: 'ここは図の前に',
      anchor: { file: 'docs/design.md', start, end: start + new TextEncoder().encode(quote).length, quote },
    });
    const after = held.get('reviews/r1.review.yml')!;
    expect(after.startsWith(REVIEW)).toBe(true);
    expect(after).toContain('  - id: 3\n');
    expect(after).toContain('    body:   "ここは図の前に"');
    expect(after).toContain('      via:        editor');
    const told = reviewsSent(view.sent);
    expect(told?.kind === 'reviews' && told.notes.map(note => note.id)).toEqual([1, 3]);
  });

  it('画面で状態と回答を変えると、その指摘の行だけが書き換わり、画面に渡り直す', async () => {
    const view = await open({ 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM, 'reviews/r1.review.yml': REVIEW });
    await view.say({ kind: 'ready' });
    await view.say({ kind: 'review-update', round: 'reviews/r1.review.yml', id: 1, status: 'resolved' });
    await view.say({ kind: 'review-update', round: 'reviews/r1.review.yml', id: 1, reply: '直しました' });
    const after = held.get('reviews/r1.review.yml')!;
    expect(after).toBe(REVIEW.replace('    status: open\n  - id: 2', '    status: resolved\n    reply: "直しました"\n  - id: 2'));
    expect(saved).toContain('reviews/r1.review.yml');
    const told = reviewsSent(view.sent);
    expect(told?.kind === 'reviews' && told.notes[0]).toMatchObject({ status: 'resolved', reply: '直しました' });
  });

  it('指摘の文を直して保存すると body の行が書き換わり、画面に渡り直す', async () => {
    const view = await open({ 'docs/design.md': DOC, 'docs/auth/login.dgm': DGM, 'reviews/r1.review.yml': REVIEW });
    await view.say({ kind: 'ready' });
    const before = view.sent.length;
    await view.say({ kind: 'review-update', round: 'reviews/r1.review.yml', id: 1, body: '書き直した指摘\n2 行目' });
    expect(held.get('reviews/r1.review.yml')).toContain('body: "書き直した指摘\\n2 行目"');
    const told = reviewsSent(view.sent.slice(before));
    expect(told?.kind === 'reviews' && told.notes[0]).toMatchObject({ body: '書き直した指摘\n2 行目' });
  });
});

describe('ビルドのコマンド', () => {
  // ビルドはファイルを 1 つも開かない作りなので、CLI と同じものがそのまま動く。
  // 確かめたいのは「VS Code のファイルシステム越しでも同じ結果になる」ことである。
  it('作業場を読んで、成果物を作業場に書く', async () => {
    give({
      'docs/design.md': ['---', 'title: 試し', 'output: [html]', '---', '',
        '# 試し', '', '本文。', ''].join('\n'),
    });
    const output = { lines: [] as string[], clear() { this.lines.length = 0; }, show() {},
      appendLine(line: string) { this.lines.push(line); }, dispose() {} };
    await runBuild(output as never, ':root { --dp-text: #000 }');
    const made = [...written.keys()];
    expect(made).toContain('out/build/docs/design.html');
    expect(new TextDecoder().decode(written.get('out/build/docs/design.html'))).toContain('試し');
    expect(output.lines.join('\n')).toContain('出力ファイル 1 件');
  });

  it('PDF は書けないと、黙らずに言う', async () => {
    give({
      'docs/design.md': ['---', 'title: 試し', 'output: [html, pdf]', '---', '',
        '# 試し', ''].join('\n'),
    });
    const output = { lines: [] as string[], clear() { this.lines.length = 0; }, show() {},
      appendLine(line: string) { this.lines.push(line); }, dispose() {} };
    await runBuild(output as never, ':root { --dp-text: #000 }');
    // まとめてのビルドでは書けない。開いた文書の PDF ボタンで書けると言う。
    expect(output.lines.join('\n')).toContain('PDF は、文書を DocPresenter で開き、上部の［PDF］ボタンで書き出せます');
    // 書けないものを黙って落とさない。HTML は出る。
    expect([...written.keys()]).toContain('out/build/docs/design.html');
  });
});
