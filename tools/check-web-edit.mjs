// Editing in the web viewer, in a browser: a folder on this computer, opened
// in the page, edited on the presenter's screen and saved back into it.
//
//   npx tsc --build && node tools/build-web-viewer.mjs && node tools/check-web-edit.mjs
//
// The folder dialog hands back a folder in the page's own storage (OPFS), a
// real directory handle the page may write to, filled with the sample. One
// document is stored with CRLF line ends, to see they are kept.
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

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : [relative('sample', join(dir, entry.name)).split('\\').join('/')]);
const CRLF = 'docs/auth-overview.md';
const files = Object.fromEntries(walk('sample').map(path => {
  let bytes = readFileSync(join('sample', path));
  if (path === CRLF) bytes = Buffer.from(bytes.toString('utf8').replace(/\r?\n/g, '\r\n'));
  return [path, bytes.toString('base64')];
}));

const browser = await chromium.launch({ executablePath: findChromium() });
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ja-JP' });
await context.addInitScript(() => {
  window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('repo');
  localStorage.setItem('docpresenter.web.preferences', JSON.stringify({ review: false }));
});
await context.route('https://**', route => route.fulfill({ status: 404, body: '' }));
const page = await context.newPage();
page.on('pageerror', e => { console.log('✗ ページエラー:', e.message); process.exitCode = 1; });
const idle = () => page.waitForFunction(() => document.querySelector('.dpw-status')?.dataset.kind !== 'busy', null, { timeout: 30000 });
/** A file of the folder as it is in storage now. */
const stored = path => page.evaluate(async path => {
  let folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('repo');
  const parts = path.split('/');
  try {
    for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
    return await (await (await folder.getFileHandle(parts.at(-1))).getFile()).text();
  } catch {
    return undefined;
  }
}, path);
/** Writes a file into the folder behind the page's back, as another editor would. */
const writeBehind = (path, text) => page.evaluate(async ([path, text]) => {
  let folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('repo');
  const parts = path.split('/');
  for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
  const writable = await (await folder.getFileHandle(parts.at(-1), { create: true })).createWritable();
  await writable.write(text);
  await writable.close();
}, [path, text]);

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
}, files);
await page.click('.dpw-local button:has-text("フォルダを選択")');
await page.waitForSelector('.dpw-folder .dpw-tree', { timeout: 30000 });
await page.click(`.dpw-folder a[title="${CRLF}"]`);
await page.waitForSelector('.dpw-doc section.dp-sheet', { timeout: 30000, state: 'attached' });
await idle();

// --- 編集を始める ------------------------------------------------------------------
check('フォルダの文書には「編集」がある', await page.isVisible('.dpw-bar .dpw-edit-start'));
await page.click('.dpw-bar .dpw-edit-start');
await page.waitForSelector('.dpw-editor .dp-editor-pane .dp-sheet', { timeout: 30000, state: 'attached' });
await idle();
check('押すと presenter と同じ編集画面になる', await page.isVisible('.dpw-editor .dp-tabbar'));
check('　横のファイル一覧はそのまま', await page.isVisible('.dpw-side .dpw-tree'));
{
  // The page itself does not scroll while editing: the sheet tabs stay at the foot of the window.
  const placed = await page.evaluate(() => {
    const bar = document.querySelector('.dpw-editor .dp-tabbar')?.getBoundingClientRect();
    return { bottom: bar?.bottom ?? Infinity, height: innerHeight, scrolls: document.scrollingElement.scrollHeight > innerHeight + 1 };
  });
  check('　シートのタブは画面の下端に収まり、ページ自体はスクロールしない', placed.bottom <= placed.height + 1 && !placed.scrolls, JSON.stringify(placed));
  // The screen takes the whole place beside the file list, the paper shown in it — not a column of its own.
  const widths = await page.evaluate(() => [document.querySelector('.dpw-doc'), document.querySelector('.dpw-editor .dp-tabbar')]
    .map(one => Math.round(one?.getBoundingClientRect().width ?? 0)));
  check('　編集画面とシートのタブは、ファイル一覧の横の幅いっぱいに広がる', widths[1] >= widths[0] - 1, JSON.stringify(widths));
  await page.click('.dpw-bar .dpw-width-toggle');
  check('　「全幅表示」で用紙の幅をやめる', await page.isVisible('.dpw-editor .dp-full-width'));
  await page.click('.dpw-bar .dpw-width-toggle');
  check('　もう一度押すと用紙の幅に戻る', !(await page.isVisible('.dpw-editor .dp-full-width')));
}
check('　はじめは「保存済み」で、保存は押せない', (await page.textContent('.dpw-edit-state')) === '変更はすべて保存済み'
  && await page.isDisabled('.dpw-bar .dpw-edit-save'));

// --- 書いて保存する -----------------------------------------------------------------
const paragraph = page.locator('.dpw-editor .dp-sheet:not([hidden]) .dp-prose p').first();
const words = (await paragraph.textContent()).trim();
await paragraph.click();
await page.waitForSelector('.dp-block-source', { timeout: 5000 });
await page.locator('.dp-block-source').evaluate(node => { node.focus(); node.setSelectionRange(node.value.length, node.value.length); });
await page.keyboard.type('（Web で追記）');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(200);
check('書くと「未保存の変更 1 ファイル」', (await page.textContent('.dpw-edit-state')) === '未保存の変更 1 ファイル');
check('　ファイルはまだ変わらない', !(await stored(CRLF)).includes('Web で追記'));
await page.keyboard.press('Control+s');
await page.waitForFunction(() => document.querySelector('.dpw-status')?.textContent?.includes('保存しました'), null, { timeout: 10000 });
let text = await stored(CRLF);
check('Ctrl+S でフォルダのファイルに書く', text.includes('（Web で追記）'));
check('　CRLF のファイルは CRLF のまま', !/[^\r]\n/.test(text) && text.includes('\r\n'));
check('　書いたのはその段落だけ', text.replace('（Web で追記）', '') === Buffer.from(files[CRLF], 'base64').toString('utf8'));
check('　保存すると「保存済み」に戻る', (await page.textContent('.dpw-edit-state')) === '変更はすべて保存済み');
check('　ほかのファイルには書かない', (await stored('docs/auth-design.md')) === Buffer.from(files['docs/auth-design.md'], 'base64').toString('utf8'));
void words;

// --- ほかで変わったファイルは上書きしない -----------------------------------------------------
const theirs = text.replace('（Web で追記）', '（VS Code で直した）');
await writeBehind(CRLF, theirs);
await paragraph.click();
await page.waitForSelector('.dp-block-source', { timeout: 5000 });
await page.locator('.dp-block-source').evaluate(node => { node.focus(); node.setSelectionRange(node.value.length, node.value.length); });
await page.keyboard.type('（二度目）');
await page.keyboard.press('Control+Enter');
await page.keyboard.press('Control+s');
await page.waitForFunction(() => document.querySelector('.dpw-status')?.dataset.kind === 'refused', null, { timeout: 10000 });
check('開いた後にほかで変わっていたら、保存を止めて言う', (await page.textContent('.dpw-status')).includes(CRLF));
check('　ほかでの変更はそのまま（何も書かない）', (await stored(CRLF)) === theirs);
check('　未保存の変更は残る', (await page.textContent('.dpw-edit-state')) === '未保存の変更 1 ファイル');
await page.click('.dpw-notes button:has-text("ほかでの変更を読み込む")');
await page.waitForTimeout(300);
check('「ほかでの変更を読み込む」で相手の版から続けられる', (await page.textContent('.dpw-editor .dp-sheet:not([hidden])')).includes('（VS Code で直した）')
  && (await page.textContent('.dpw-edit-state')) === '変更はすべて保存済み');

// --- 未保存のまま離れようとすると聞く ------------------------------------------------------
await paragraph.click();
await page.waitForSelector('.dp-block-source', { timeout: 5000 });
await page.keyboard.type('（離れる前）');
await page.keyboard.press('Control+Enter');
let asked = '';
page.once('dialog', dialog => { asked = dialog.message(); void dialog.dismiss(); });
await page.click('.dpw-side .dpw-tree-filter');
await page.fill('.dpw-side .dpw-tree-filter', 'order-slides.md');
await page.click('.dpw-side a[title="docs/order-slides.md"]');
await page.waitForTimeout(300);
check('未保存のまま別のファイルへ移ろうとすると確かめる', asked.includes('破棄'), asked);
check('　「キャンセル」なら編集画面のまま', await page.isVisible('.dpw-editor') && !page.url().includes('order-slides'));
page.once('dialog', dialog => void dialog.accept());
await page.click('.dpw-bar .dpw-edit-done');
await page.waitForSelector('.dpw-doc section.dp-sheet', { timeout: 30000, state: 'attached' });
await idle();
check('「編集を終える」で破棄すると、閲覧に戻る（ファイルは保存した版）', !(await page.isVisible('.dpw-editor'))
  && !(await page.textContent('.dpw-doc')).includes('（離れる前）') && (await stored(CRLF)) === theirs);

// --- 図を開いて編集する（表・図のファイルにも書く） ---------------------------------------------
await page.fill('.dpw-side .dpw-tree-filter', 'order-flow');
await page.click('.dpw-side a[title="docs/order-slides/order-flow.dgm"]');
await page.waitForSelector('.dpw-doc svg.dp-diagram', { timeout: 30000, state: 'attached' });
await idle();
await page.click('.dpw-bar .dpw-edit-start');
await page.waitForSelector('.dpw-editor svg.dp-diagram', { timeout: 30000, state: 'attached' });
check('図（.dgm）も編集画面で開ける', await page.isVisible('.dpw-editor svg.dp-diagram'));
const before = await stored('docs/order-slides/order-flow.dgm');
// The figure opens on the canvas; a shape's words are typed in there.
await page.locator('.dpw-editor .dp-figure').first().click();
await page.waitForSelector('.dpw-editor .dp-canvas-stage', { timeout: 10000 });
await page.locator('.dpw-editor .dp-canvas-stage [data-node]').first().dblclick();
await page.waitForSelector('.dp-canvas-text', { timeout: 5000 });
await page.fill('.dp-canvas-text', '受注（Web）');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(300);
check('　図形の文字を直すと未保存になる', (await page.textContent('.dpw-edit-state')) === '未保存の変更 1 ファイル');
await page.keyboard.press('Control+s');
await page.waitForFunction(() => document.querySelector('.dpw-status')?.textContent?.includes('保存しました'), null, { timeout: 10000 });
const after = await stored('docs/order-slides/order-flow.dgm');
check('　保存すると .dgm に書く', after !== before && after.includes('受注（Web）'));
check('　図を包む仮の文書は書かない', (await stored('docs/order-slides/.docpresenter-view-order-flow.dgm.md')) === undefined);

// --- リポジトリ（URL）では編集を出さない -------------------------------------------------------
await page.goto(`${BASE}/view.html?lang=ja&src=${encodeURIComponent('https://github.com/example/designs/blob/main/docs/a.md')}`);
await page.waitForSelector('.dpw-status:not([hidden])', { timeout: 30000 });
check('URL で開いたものに「編集」は（まだ）無い', !(await page.isVisible('.dpw-bar .dpw-edit-start')));

await browser.close();
server.close();
