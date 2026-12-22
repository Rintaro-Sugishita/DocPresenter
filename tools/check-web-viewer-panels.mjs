// The web viewer's panels, in a browser: the files as a tree beside the
// document (filter, close, widen), a document a sheet at a time with tabs,
// light or dark by choice, and comments added by a reader who cannot edit —
// saved as a new review file, downloaded or written into a folder.
//
//   npx tsc --build && node tools/build-web-viewer.mjs && node tools/check-web-viewer-panels.mjs
//
// GitHub is answered from the sample folder, as in tools/check-web-viewer.mjs,
// with a repository settings file added that names tag candidates.
import { createServer } from 'node:http';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { chromium } from 'playwright-core';
import { findChromium } from './pdf-writer.mjs';

const check = (name, ok, detail = '') => {
  console.log(`${ok ? '○' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm' };
const server = createServer((request, response) => {
  const path = join('out/web', decodeURIComponent(new URL(request.url, 'http://x').pathname));
  try {
    const file = statSync(path).isDirectory() ? join(path, 'index.html') : path;
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    response.end(readFileSync(file));
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://localhost:${server.address().port}`;

const OWNER = 'example', REPO = 'designs', BRANCH = 'main', SHA = 'c0ffee'.padEnd(40, '0');
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : [relative('sample', join(dir, entry.name)).split('\\').join('/')]);
const EXTRA = { '.docpresenter/settings.yml': 'review:\n  tags: [誤記, 仕様, 質問]\n' };
const FILES = [...walk('sample'), ...Object.keys(EXTRA)];
const body = path => EXTRA[path] ?? readFileSync(join('sample', path));
const api = [];
const raw = [];

const browser = await chromium.launch({ executablePath: findChromium() });
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, locale: 'ja-JP' });
const cors = { 'access-control-allow-origin': '*' };
await context.route('https://api.github.com/**', route => {
  const url = new URL(route.request().url());
  api.push(url.pathname);
  const json = value => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value), headers: cors });
  const prefix = `/repos/${OWNER}/${REPO}`;
  if (url.pathname === `${prefix}/branches`) return json([{ name: BRANCH, commit: { sha: SHA } }]);
  if (url.pathname === `${prefix}/tags`) return json([]);
  if (url.pathname === `${prefix}/git/trees/${SHA}`) return json({ tree: FILES.map(path => ({ path, type: 'blob' })), truncated: false });
  return route.fulfill({ status: 404, body: '{}', headers: cors });
});
await context.route('https://raw.githubusercontent.com/**', route => {
  const url = new URL(route.request().url());
  const prefix = `/${OWNER}/${REPO}/${SHA}/`;
  const path = decodeURIComponent(url.pathname.slice(prefix.length));
  raw.push(path);
  if (!url.pathname.startsWith(prefix) || !FILES.includes(path)) return route.fulfill({ status: 404, body: '' });
  return route.fulfill({ status: 200, body: body(path), headers: cors });
});
await context.addInitScript(() => {
  window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('repo');
});

const page = await context.newPage();
page.on('pageerror', e => { console.log('✗ ページエラー:', e.message); process.exitCode = 1; });
const view = path => `${BASE}/view.html?lang=ja&src=${encodeURIComponent(`https://github.com/${OWNER}/${REPO}/blob/${BRANCH}/${path}`)}`;
const idle = () => page.waitForFunction(() => document.querySelector('.dpw-status')?.dataset.kind !== 'busy', null, { timeout: 30000 });
const visibleSheets = () => page.$$eval('.dpw-doc section.dp-sheet', nodes => nodes.filter(n => !n.hidden).map(n => n.dataset.sheet));

await page.goto(view('docs/auth-design.md'));
await page.waitForSelector('.dpw-doc .dp-figure', { timeout: 30000, state: 'attached' });
await idle();

// --- ファイルの木 -------------------------------------------------------------------
check('文書の横にファイル一覧（木）が出る', await page.isVisible('.dpw-side .dpw-tree'));
check('　開いている文書に印がつき、そのフォルダは開いている',
  (await page.getAttribute('.dpw-side .dpw-tree-current a', 'title')) === 'docs/auth-design.md'
  && (await page.getAttribute('.dpw-side .dpw-tree-folder[data-path="docs"]', 'aria-expanded')) === 'true');
check('　閉じたフォルダの中身は出さない',
  (await page.getAttribute('.dpw-side .dpw-tree-folder[data-path="shared"]', 'aria-expanded')) === 'false'
  && !(await page.isVisible('.dpw-side a[title="shared/expense-flow.dgm"]')));
await page.click('.dpw-side .dpw-tree-folder[data-path="shared"] > .dpw-tree-toggle');
check('　フォルダを押すと開く', await page.isVisible('.dpw-side a[title="shared/expense-flow.dgm"]'));
await page.click('.dpw-side .dpw-tree-folder[data-path="shared"] > .dpw-tree-toggle');
check('　もう一度押すと閉じる', !(await page.isVisible('.dpw-side a[title="shared/expense-flow.dgm"]')));

await page.fill('.dpw-side .dpw-tree-filter', 'ＬＯＧＩＮ');
const filtered = await page.$$eval('.dpw-side .dpw-tree-file a', nodes => nodes.map(n => n.getAttribute('title')));
check('ファイル名の部分一致で絞り込む（大文字小文字・全角半角を問わない）',
  filtered.length > 0 && filtered.every(path => /login/i.test(path.slice(path.lastIndexOf('/') + 1))), filtered.join(', '));
check('　絞り込み中は、残ったファイルのフォルダを開いて見せる', filtered.includes('docs/auth-design/login-flow.dgm'));
await page.fill('.dpw-side .dpw-tree-filter', 'zzz-no-such');
check('　一致しなければそう言う', (await page.textContent('.dpw-side .dpw-tree-list')).includes('一致するファイルがありません'));
await page.press('.dpw-side .dpw-tree-filter', 'Escape');
check('　Esc で絞り込みを消す', (await page.inputValue('.dpw-side .dpw-tree-filter')) === ''
  && !(await page.isVisible('.dpw-side a[title="shared/expense-flow.dgm"]')));

// --- 一覧からほかの文書へ（ページは読み直さない） ---------------------------------------------
const apiBefore = api.length;
await page.fill('.dpw-side .dpw-tree-filter', 'overview');
await page.click('.dpw-side a[title="docs/auth-overview.md"]');
await page.waitForFunction(() => document.querySelector('.dpw-side .dpw-tree-current a')?.title === 'docs/auth-overview.md', null, { timeout: 30000 });
await idle();
check('横の一覧から文書を開ける', decodeURIComponent(page.url()).includes('docs/auth-overview.md'));
check('　GitHub の API に尋ね直さない', api.length === apiBefore, `${api.length - apiBefore} 回`);
check('　一覧（絞り込み）はそのまま残る', (await page.inputValue('.dpw-side .dpw-tree-filter')) === 'overview');
await page.press('.dpw-side .dpw-tree-filter', 'Escape');
await page.goBack();
await page.waitForFunction(() => document.querySelector('.dpw-side .dpw-tree-current a')?.title === 'docs/auth-design.md', null, { timeout: 30000 });
await idle();
check('　ブラウザの「戻る」で前の文書へ（API には尋ねない）', api.length === apiBefore);

// --- 閉じる・幅を変える ----------------------------------------------------------------
const before = (await page.locator('.dpw-side').boundingBox()).width;
const grip = await page.locator('.dpw-side .dpw-resize').boundingBox();
await page.mouse.move(grip.x + grip.width / 2, grip.y + 200);
await page.mouse.down();
await page.mouse.move(grip.x + grip.width / 2 + 120, grip.y + 200, { steps: 6 });
await page.mouse.up();
const after = (await page.locator('.dpw-side').boundingBox()).width;
check('一覧の縁をドラッグして幅を変える', Math.abs(after - before - 120) < 6, `${before} → ${after}`);
const docX = (await page.locator('.dpw-doc').boundingBox()).x;
await page.click('.dpw-side .dpw-side-close');
check('× で一覧を閉じる', !(await page.isVisible('.dpw-side')));
check('　本文がその分左に寄る', (await page.locator('.dpw-doc').boundingBox()).x < docX - 50);
await page.reload();
await page.waitForSelector('.dpw-doc .dp-figure', { timeout: 30000, state: 'attached' });
await idle();
check('　閉じたことは次に開いたときも覚えている', !(await page.isVisible('.dpw-side')));
await page.click('.dpw-bar .dpw-side-toggle');
check('☰ でまた出す（幅も覚えている）', await page.isVisible('.dpw-side')
  && Math.abs((await page.locator('.dpw-side').boundingBox()).width - after) < 3);
await page.dblclick('.dpw-side .dpw-resize');
check('　縁のダブルクリックで元の幅', Math.abs((await page.locator('.dpw-side').boundingBox()).width - before) < 3);

// --- タブ ----------------------------------------------------------------------
const tabs = await page.$$eval('.dpw-tabs .dpw-tab', nodes => nodes.map(n => n.textContent));
check('シートが複数ある文書はタブで切り替えて出す', tabs.length === 8, tabs.join(' / '));
check('　出ているのは選んだシートだけ', JSON.stringify(await visibleSheets()) === '["1"]');
await page.click('.dpw-tabs .dpw-tab >> nth=2');
check('　タブを押すとそのシート', JSON.stringify(await visibleSheets()) === '["3"]'
  && (await page.getAttribute('.dpw-tabs .dpw-tab >> nth=2', 'aria-selected')) === 'true');
await page.keyboard.press('ArrowRight');
check('　→ で次のシート', JSON.stringify(await visibleSheets()) === '["4"]');
await page.click('.dpw-bar .dpw-sheets-toggle');
check('「通し表示」で全シートを続けて出す', !(await page.isVisible('.dpw-tabs')) && (await visibleSheets()).length === 8);
await page.click('.dpw-bar .dpw-sheets-toggle');
check('「タブ表示」に戻すと、前に見ていたシート', JSON.stringify(await visibleSheets()) === '["4"]');
await page.emulateMedia({ media: 'print' });
check('印刷では全シートを出す（タブは出さない）', await page.$$eval('.dpw-doc section.dp-sheet', nodes => nodes.every(n => getComputedStyle(n).display !== 'none'))
  && !(await page.isVisible('.dpw-tabs')));
await page.emulateMedia({ media: 'screen' });
await page.click('.dpw-tabs .dpw-tab >> nth=0');

// --- ライト／ダーク -----------------------------------------------------------------
await page.selectOption('.dpw-scheme select', 'dark');
check('配色を「ダーク」にできる', await page.evaluate(() => document.documentElement.classList.contains('dp-dark')));
const sideColour = await page.$eval('.dpw-side', node => getComputedStyle(node).backgroundColor);
check('　一覧も暗くなる', sideColour !== 'rgb(251, 251, 252)', sideColour);
await page.reload();
await page.waitForSelector('.dpw-doc .dp-figure', { timeout: 30000, state: 'attached' });
check('　次に開いたときも覚えている', await page.evaluate(() => document.documentElement.classList.contains('dp-dark')));
await page.selectOption('.dpw-scheme select', 'light');
check('「ライト」に戻せる', !(await page.evaluate(() => document.documentElement.classList.contains('dp-dark'))));
await idle();

// --- 指摘 ----------------------------------------------------------------------
await page.click('.dpw-bar .dpw-review-toggle');
await page.waitForSelector('.dpw-review .dpw-review-existing', { timeout: 30000 });
// The edge that widens the comments stays in reach however far their list is scrolled.
await page.addStyleTag({ content: '.dpw-review::after { content: ""; flex: none; height: 3000px; }' });
for (const [scroll, says] of [[0, '指摘一覧の縁をドラッグして幅を変える'], [1500, '　一覧を下へスクロールしていても変えられる']]) {
  await page.$eval('.dpw-review', (node, top) => { node.scrollTop = top; }, scroll);
  const was = await page.locator('.dpw-review').boundingBox();
  await page.mouse.move(was.x + 1, was.y + 200);
  await page.mouse.down();
  await page.mouse.move(was.x - 59, was.y + 200, { steps: 5 });
  await page.mouse.up();
  const now = await page.locator('.dpw-review').boundingBox();
  check(says, Math.abs(now.width - was.width - 60) < 4
    && await page.$eval('.dpw-review', node => node.scrollTop) === scroll, `${was.width} → ${now.width}`);
}
await page.$eval('.dpw-review', node => { node.scrollTop = 0; });
await page.dblclick('.dpw-resize-left');
const existing = await page.$$eval('.dpw-review .dpw-review-existing .dpw-review-entry', nodes => nodes.length);
check('「指摘」でリポジトリにある指摘を横に出す', existing === 4, `${existing} 件`);
check('　ページにも印をつける', await page.$$eval('.dpw-doc [data-review]', nodes => nodes.length) > 0);

// 本文の文字を選ぶ
const paragraph = page.locator('.dpw-doc section.dp-sheet:not([hidden]) .dp-prose p').first();
await paragraph.scrollIntoViewIfNeeded();
const words = await paragraph.evaluate(node => {
  const text = node.firstChild;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, Math.min(8, text.textContent.length));
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return range.toString();
});
const box = await paragraph.boundingBox();
await page.mouse.move(box.x + 5, box.y + 5);
await page.mouse.down();
await page.mouse.up();
// A click collapses the selection; select again after it, then let the page see the mouseup.
await paragraph.evaluate(node => {
  const range = document.createRange();
  range.setStart(node.firstChild, 0);
  range.setEnd(node.firstChild, Math.min(8, node.firstChild.textContent.length));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
});
await page.waitForSelector('.dpw-review-float:not([hidden])', { timeout: 5000 }).catch(() => undefined);
check('文字を選ぶと「＋ 指摘を追加」が出る', await page.isVisible('.dpw-review-float'));
await page.click('.dpw-review-float');
check('　押すと入力欄が出て、選んだ文字を示す', await page.isVisible('.dpw-review-form textarea')
  && (await page.textContent('.dpw-review-form .dpw-review-quote')).includes(words.trim().slice(0, 4)), words);
const tagButtons = await page.$$eval('.dpw-review-form .dpw-review-tag', nodes => nodes.map(n => n.textContent));
check('　タグの候補はリポジトリ設定から', tagButtons.join(',') === '誤記,仕様,質問', tagButtons.join(','));
await page.click('.dpw-review-form .dpw-review-tag:text-is("誤記")');
await page.fill('.dpw-review-form .dpw-review-tag-input', '至急');
await page.press('.dpw-review-form .dpw-review-tag-input', 'Enter');
await page.fill('.dpw-review-form textarea', '表記を統一してください');
await page.press('.dpw-review-form textarea', 'Control+Enter');
check('Ctrl+Enter で追加すると、未保存の指摘に並ぶ',
  (await page.textContent('.dpw-review .dpw-review-drafts')).includes('表記を統一してください')
  && (await page.textContent('.dpw-review .dpw-review-drafts h3')).includes('1'));
check('　タグもつく', (await page.$$eval('.dpw-review-drafts .dp-review-tag', nodes => nodes.map(n => n.textContent))).join(',') === '誤記,至急');
check('　ページの文字に印がつく', await page.$$eval('.dpw-doc mark.dp-review-mark', nodes => nodes.some(n => n.dataset.review?.includes('draft#1'))));

// 表のセルを右クリック
await page.click('.dpw-tabs .dpw-tab >> nth=1').catch(() => undefined);
let cell;
for (let i = 0; i < 6 && !cell; i++) {
  await page.click(`.dpw-tabs .dpw-tab >> nth=${i}`);
  const found = page.locator('.dpw-doc section.dp-sheet:not([hidden]) td[data-cell]').first();
  if (await found.count() > 0) cell = found;
}
if (!cell) {
  check('表のセルを右クリックして指摘を足す（この文書に表が無い）', false);
} else {
  await cell.scrollIntoViewIfNeeded();
  await cell.click({ button: 'right' });
  check('表のセルを右クリックすると「＋ 指摘を追加」', await page.isVisible('.dpw-review-float'));
  await page.click('.dpw-review-float');
  await page.fill('.dpw-review-form textarea', 'このセルの値を確認');
  await page.click('.dpw-review-form button[type=submit]');
  check('　セルへの指摘が足される', (await page.$$eval('.dpw-review-drafts .dpw-review-entry', nodes => nodes.length)) === 2);
}

await page.reload();
await page.waitForSelector('.dpw-review .dpw-review-drafts', { timeout: 30000 });
check('未保存の指摘はページを開き直しても残る（パネルも開いたまま）',
  (await page.$$eval('.dpw-review-drafts .dpw-review-entry', nodes => nodes.length)) === (cell ? 2 : 1));

// 編集・削除
await page.click('.dpw-review-drafts .dpw-review-entry >> nth=0 >> button:text-is("編集")');
await page.fill('.dpw-review-drafts textarea', '表記を統一してください（全体）');
await page.press('.dpw-review-drafts textarea', 'Control+Enter');
check('指摘を編集できる（Ctrl+Enter で確定）', (await page.textContent('.dpw-review-drafts')).includes('（全体）'));

// 保存（ダウンロード）
const [download] = await Promise.all([page.waitForEvent('download'), page.click('.dpw-review-drafts button:text-is("指摘ファイルをダウンロード")')]);
const name = download.suggestedFilename();
const text = readFileSync(await download.path(), 'utf8');
check('新しい指摘ファイルとしてダウンロードする', /^\d{4}-\d{2}-\d{2}-auth-design\.review\.yml$/.test(name), name);
check('　VS Code と同じ形で書く（コミット・文書・本文・タグ）', text.includes(`commit: ${SHA}`) && text.includes('document: docs/auth-design.md')
  && text.includes('表記を統一してください（全体）') && text.includes('tags:   ["誤記", "至急"]') && text.includes('via:        editor'), text.slice(0, 400));
check('　置き場所を案内する', (await page.textContent('.dpw-status')).includes('reviews/'));

// 読み直した指摘ファイルが、同じ場所を指す
const { parseReviewFile } = await import('../packages/markdown/dist/index.js');
const parsed = parseReviewFile(text, `reviews/${name}`);
const source = readFileSync('sample/docs/auth-design.md', 'utf8');
const first = parsed[0];
check('　錨のバイト範囲は選んだ文字', first && Buffer.from(source).subarray(first.start, first.end).toString() === first.quote
  && words.includes(first.quote.slice(0, 3)), first && JSON.stringify([first.quote, words]));

page.once('dialog', dialog => dialog.accept());
await page.click('.dpw-review-drafts button:text-is("下書きを消す")');
check('下書きを消せる', (await page.$$eval('.dpw-review-drafts .dpw-review-entry', nodes => nodes.length)) === 0);

// --- この PC のフォルダには直接書く ------------------------------------------------------
const folderFiles = Object.fromEntries(FILES.map(path => [path, Buffer.from(body(path)).toString('base64')]));
await page.goto(`${BASE}/view.html?lang=ja`);
await page.evaluate(async files => {
  const root = await navigator.storage.getDirectory();
  await root.removeEntry('repo', { recursive: true }).catch(() => undefined);
  const repo = await root.getDirectoryHandle('repo', { create: true });
  for (const [path, base64] of Object.entries(files)) {
    const parts = path.split('/');
    let folder = repo;
    for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
    const writable = await (await folder.getFileHandle(parts.at(-1), { create: true })).createWritable();
    await writable.write(Uint8Array.from(atob(base64), c => c.charCodeAt(0)));
    await writable.close();
  }
}, folderFiles);
await page.click('.dpw-local button:has-text("フォルダを選択")');
await page.waitForSelector('.dpw-folder .dpw-tree', { timeout: 30000 });
check('フォルダの一覧も木で出す（フォルダごとに開け閉めできる）', await page.isVisible('.dpw-folder .dpw-tree-folder[data-path="docs"] > .dpw-tree-toggle'));
check('　一覧のページでは横の一覧は出さない', !(await page.isVisible('.dpw-side')));
await page.click('.dpw-folder a[title="docs/order-slides.md"]');
await page.waitForSelector('.dpw-doc section.dp-sheet', { timeout: 30000, state: 'attached' });
await idle();
await page.waitForSelector('.dpw-review .dpw-review-drafts', { timeout: 30000 });
const target = page.locator('.dpw-doc section.dp-sheet:not([hidden]) .dp-prose p').first();
await target.evaluate(node => {
  const range = document.createRange();
  range.setStart(node.firstChild, 0);
  range.setEnd(node.firstChild, Math.min(6, node.firstChild.textContent.length));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
});
await page.waitForSelector('.dpw-review-float:not([hidden])', { timeout: 5000 });
await page.click('.dpw-review-float');
await page.fill('.dpw-review-form textarea', 'フォルダに書く指摘');
await page.press('.dpw-review-form textarea', 'Control+Enter');
check('フォルダなら「フォルダの reviews/ に保存」が出る', await page.isVisible('.dpw-review-drafts button:text-is("フォルダの reviews/ に保存")'));
await page.click('.dpw-review-drafts button:text-is("フォルダの reviews/ に保存")');
await page.waitForFunction(() => document.querySelector('.dpw-status')?.textContent?.includes('に保存しました'), null, { timeout: 10000 });
const written = await page.evaluate(async () => {
  const reviews = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('repo')).getDirectoryHandle('reviews');
  const names = [];
  for await (const [name] of reviews.entries()) names.push(name);
  const made = names.find(name => name.endsWith('-order-slides.review.yml'));
  return { names, text: made ? await (await (await reviews.getFileHandle(made)).getFile()).text() : '' };
});
check('　reviews/ に新しいファイルとして書く（既存のファイルはそのまま）', written.text.includes('フォルダに書く指摘')
  && written.names.includes('2026-10-12-auth-design.review.yml'), written.names.join(', '));
check('　Git の無いフォルダでは、コミットを書かない', !written.text.includes('commit:'));
check('　書いたら下書きは空になる', (await page.$$eval('.dpw-review-drafts .dpw-review-entry', nodes => nodes.length)) === 0);

// --- サーバー無しのサインイン（OAuth + PKCE） ---------------------------------------------
// A private GitLab project that opens only with the token the sign-in gives.
// The host's sign-in page agrees at once and sends the reader back with a code;
// its token endpoint gives the token only for the verifier that matches the challenge.
{
  const GITLAB = 'https://gitlab.example.test';
  const OAUTH_TOKEN = 'oauth-access-token';
  let challenge = '';
  const traded = [];
  const seen = [];
  await context.route(`${BASE}/viewer.config.json`, route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ signIn: [{ origin: GITLAB, type: 'gitlab', clientId: 'viewer-app' }] }),
  }));
  await context.route(`${GITLAB}/oauth/authorize**`, route => {
    const url = new URL(route.request().url());
    challenge = url.searchParams.get('code_challenge');
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.search = new URLSearchParams({ code: 'the-code', state: url.searchParams.get('state') }).toString();
    return route.fulfill({ status: 302, headers: { location: back.toString() } });
  });
  await context.route(`${GITLAB}/oauth/token`, async route => {
    const fields = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''));
    traded.push(fields);
    const { createHash } = await import('node:crypto');
    const ok = fields.code === 'the-code' && fields.client_id === 'viewer-app'
      && createHash('sha256').update(fields.code_verifier ?? '').digest('base64url') === challenge;
    return route.fulfill({
      status: ok ? 200 : 400, contentType: 'application/json', headers: cors,
      body: JSON.stringify(ok ? { access_token: OAUTH_TOKEN, refresh_token: 'r', expires_in: 7200, token_type: 'Bearer' } : { error: 'invalid_grant' }),
    });
  });
  await context.route(`${GITLAB}/api/v4/**`, route => {
    const url = new URL(route.request().url());
    seen.push(route.request().headers()['authorization'] ?? '');
    if (route.request().headers()['authorization'] !== `Bearer ${OAUTH_TOKEN}`) {
      return route.fulfill({ status: 404, body: '{"message":"404 Project Not Found"}', headers: cors });
    }
    const api = '/api/v4/projects/team%2Fsecret/repository';
    const pathname = url.pathname.replace('/api/v4/projects/team/secret/', '/api/v4/projects/team%2Fsecret/');
    const json = value => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value), headers: cors });
    if (pathname === `${api}/branches`) return json([{ name: 'main', commit: { id: SHA } }]);
    if (pathname === `${api}/tags`) return json([]);
    if (pathname === `${api}/tree`) {
      const at = Number(url.searchParams.get('page'));
      return json(FILES.slice((at - 1) * 100, at * 100).map(path => ({ path, type: 'blob' })));
    }
    const file = /\/repository\/files\/(.+)\/raw$/.exec(url.pathname);
    if (file && FILES.includes(decodeURIComponent(file[1]))) return route.fulfill({ status: 200, body: body(decodeURIComponent(file[1])), headers: cors });
    return route.fulfill({ status: 404, body: '{}', headers: cors });
  });
  const address = `${GITLAB}/team/secret/-/blob/main/docs/auth-design.md`;
  await page.goto(`${BASE}/view.html?lang=ja&src=${encodeURIComponent(address)}`);
  await page.waitForSelector('.dpw-form', { timeout: 30000 });
  await idle();
  check('非公開で開けないとき、設定があれば「サインイン」を出す', await page.isVisible('.dpw-form button.dpw-signin')
    && (await page.textContent('.dpw-form button.dpw-signin')).includes('サインイン') && await page.isVisible('#dpw-token'));
  await Promise.all([page.waitForURL(url => url.searchParams.get('src') === address && !url.searchParams.has('code'), { timeout: 30000 }),
    page.click('.dpw-form button.dpw-signin')]);
  await page.waitForSelector('.dpw-doc .dp-figure', { timeout: 30000, state: 'attached' });
  await idle();
  check('サインインして戻ると、トークンを貼らずに開ける', (await page.textContent('.dpw-doc')).includes('認証機能 設計書'));
  check('　コードとの交換は PKCE（検証子が合うときだけ通る）', traded.length === 1 && traded[0].grant_type === 'authorization_code' && !('client_secret' in traded[0]));
  check('　アドレスからコードは消え、開いていた URL に戻る', !page.url().includes('code=') && page.url().includes('src='));
  check('　トークンは Bearer で送る', seen.at(-1) === `Bearer ${OAUTH_TOKEN}`);
  check('　トークンはこのタブだけ（sessionStorage）、localStorage には無い', await page.evaluate(() =>
    sessionStorage.getItem('docpresenter.token:https://gitlab.example.test') === 'bearer:oauth-access-token'
    && !Object.keys(localStorage).some(key => localStorage.getItem(key).includes('oauth-access-token'))));
  check('　サインインしたことを言う', (await page.textContent('.dpw-status')).includes('サインインしました'));
  await page.goto(`${BASE}/view.html?lang=ja&src=${encodeURIComponent(address)}&code=x&state=forged`);
  await page.waitForSelector('.dpw-status:not([hidden])', { timeout: 30000 });
  await idle();
  check('始めていないサインインの応答は受け付けない', traded.length === 1);
  await context.unroute(`${BASE}/viewer.config.json`);
}

// --- 電話の幅 ---------------------------------------------------------------------
await page.setViewportSize({ width: 390, height: 800 });
await page.reload();
await page.waitForSelector('.dpw-form', { timeout: 30000 });
await page.goto(view('docs/auth-design.md'));
await page.waitForSelector('.dpw-doc .dp-figure', { timeout: 30000, state: 'attached' });
await idle();
check('電話の幅では一覧は閉じて始まる', !(await page.isVisible('.dpw-side')));
await page.click('.dpw-bar .dpw-side-toggle');
check('　☰ で文書の上に重ねて出す', await page.isVisible('.dpw-side')
  && await page.$eval('.dpw-side', node => getComputedStyle(node).position) === 'fixed');
await page.click('.dpw-side a[title="docs/auth-overview.md"]').catch(async () => {
  await page.fill('.dpw-side .dpw-tree-filter', 'overview');
  await page.click('.dpw-side a[title="docs/auth-overview.md"]');
});
await page.waitForFunction(() => document.querySelector('.dpw-side .dpw-tree-current a')?.title === 'docs/auth-overview.md', null, { timeout: 30000 });
check('　選ぶと一覧は閉じて文書を見せる', !(await page.isVisible('.dpw-side')));

await browser.close();
server.close();
