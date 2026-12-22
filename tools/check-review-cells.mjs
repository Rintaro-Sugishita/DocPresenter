// Review comments on table cells, tags and the list beside the page, in the
// VS Code shell's real screen: words selected in a cell are anchored to that
// cell even when the same words are in other cells, a cell takes a comment
// from its menu, Ctrl+Enter adds a comment or saves an answer, a comment
// carries tags (offered from the repository's settings) and the list can be
// narrowed by one, and the list can be made wider by its edge.
//
// Usage: node tools/check-review-cells.mjs [--chromium <path>]
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { byteLength, sliceBytes, toLf } from '../packages/base/dist/index.js';
import { findChromium } from './pdf-writer.mjs';
import { PAGE_STYLE } from '../packages/app-vscode/dist/page-style.js';

const option = name => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '○' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

const files = {};
(function collect(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) { collect(path); continue; }
    if (/\.(dgm|table|ermlx|mmd|md)$/i.test(entry.name)) {
      files[relative('sample', path).split('\\').join('/')] = toLf(readFileSync(path, 'utf8'));
    }
  }
})('sample');
const DOC = 'docs/auth-design.md';
const TABLE = 'docs/auth-design/screen-items.table';
// A table written in the prose too, with the same word in two cells.
const doc = files[DOC].replace('### 画面項目 {#sec-screen-items}', [
  '### 画面項目 {#sec-screen-items}', '', '| 項目 | 必須 |', '| --- | --- |', '| 氏名 | ○ |', '| 電話 | ○ |', '',
].join('\n'));
const table = files[TABLE];
const lineOf = (text, piece) => text.split('\n').findIndex(line => line.includes(piece));

mkdirSync('out', { recursive: true });
writeFileSync('out/vscode-review-cells.html', `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<link rel="stylesheet" href="../packages/app-vscode/media/theme.css">
<style>${PAGE_STYLE}</style>
</head><body>
<div class="dp-export" role="toolbar">
  <span class="dp-modes"><button type="button" data-mode="edit" aria-pressed="true">編集</button><button type="button" data-mode="view" aria-pressed="false">閲覧（レビュー）</button></span>
  <label class="dp-marks"><input type="checkbox" checked> コメント</label>
  <button type="button" class="dp-panel-toggle" aria-pressed="true" hidden>指摘一覧</button>
  <span class="dp-export-status" role="status"></span>
</div>
<div class="dp-main"><div id="editor"></div><aside class="dp-review-panel" hidden></aside></div>
<script>
  window.__sent = []; window.__state = undefined;
  window.acquireVsCodeApi = () => ({ postMessage: m => window.__sent.push(m), getState: () => window.__state, setState: s => { window.__state = s; } });
</script>
<script src="../packages/app-vscode/media/webview.js"></script>
</body></html>
`);

const browser = await chromium.launch({ executablePath: findChromium(option('--chromium')) });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('pageerror', error => { console.log('✗ ページエラー:', error.message); process.exitCode = 1; });
await page.goto(pathToFileURL(resolve('out/vscode-review-cells.html')).href);
await page.waitForTimeout(300);
const send = async notes => {
  await page.evaluate(notes => window.postMessage({ kind: 'reviews', notes }, '*'), notes);
  await page.waitForTimeout(300);
};
await page.evaluate(([path, source, files]) => {
  window.postMessage({
    kind: 'open', path, source, files, images: {}, commitKey: 'ctrl-enter', locale: 'ja',
    settings: { review: { tags: ['誤記', '仕様', '質問'] } },
  }, '*');
}, [DOC, doc, files]);
await send([]);
await page.waitForTimeout(600);
await page.click('.dp-modes button[data-mode="view"]');
await page.click('.dp-tab:has-text("ログイン機能")');
await page.waitForTimeout(400);

/** Selects the words `piece` inside `cell` and lets the page settle. */
const selectIn = async (cell, piece) => {
  await cell.scrollIntoViewIfNeeded();
  await cell.evaluate((node, piece) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const at = text.data.indexOf(piece);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at); range.setEnd(text, at + piece.length);
      getSelection().removeAllRanges(); getSelection().addRange(range);
      return;
    }
  }, piece);
  await cell.dispatchEvent('mouseup');
  await page.waitForTimeout(150);
};
const lastAdd = () => page.evaluate(() => window.__sent.filter(m => m.kind === 'review-add').at(-1));

// --- .table のセル -----------------------------------------------------------------
const figure = page.locator('.dp-figure[data-path="auth-design/screen-items.table"]');
const pwRequired = figure.locator('td[data-cell="1/5"]');
await selectIn(pwRequired, '○');
check('表（.table）の、ほかのセルにもある語を選ぶと「指摘を追加」が出る', await page.locator('.dp-review-add').isVisible());
await page.click('.dp-review-add');
await page.locator('.dp-review-form textarea').fill('パスワードは任意にしたい');
check('指摘の入力欄に、リポジトリのタグ候補が並ぶ',
  (await page.locator('.dp-review-form .dp-review-tag-toggle').allInnerTexts()).join(',') === '誤記,仕様,質問');
await page.locator('.dp-review-form .dp-review-tag-toggle', { hasText: '仕様' }).click();
await page.locator('.dp-review-form .dp-review-tag-new').fill('要確認');
await page.locator('.dp-review-form .dp-review-tag-new').press('Enter');
check('　候補にないタグも Enter で足せ、フォームは閉じない', await page.locator('.dp-review-form').count() === 1
  && (await page.locator('.dp-review-form .dp-review-tag-toggle[aria-pressed="true"]').allInnerTexts()).join(',') === '仕様,要確認');
await page.locator('.dp-review-form textarea').press('Control+Enter');
await page.waitForTimeout(150);
const added = await lastAdd();
const pwLine = table.split('\n')[lineOf(table, 'pwBox')];
const lineStart = byteLength(table.split('\n').slice(0, lineOf(table, 'pwBox')).join('\n') + '\n');
check('Ctrl+Enter で指摘が追加され、フォームが閉じる', !!added && await page.locator('.dp-review-form').count() === 0);
check('　指摘はそのセル（パスワードの行の必須）の ○ に付く（位置不明にならない）',
  added?.anchor.file === TABLE && added?.precision === 'text' && added?.anchor.quote === '○'
  && added.anchor.start === lineStart + byteLength(pwLine.slice(0, pwLine.indexOf('○'))),
  JSON.stringify(added?.anchor));
check('　選んだタグが一緒に送られる', JSON.stringify(added?.tags) === '["仕様","要確認"]', JSON.stringify(added?.tags));

// 付いた指摘は、同じ語のある最初のセルではなく、そのセルに印が付く。
await send([{ key: 'r#1', round: 'r', id: 1, file: TABLE, ...added.anchor, body: 'パスワードは任意にしたい', status: 'open', replies: [], tags: ['仕様', '要確認'] }]);
check('付いた指摘の印は、そのセルに出る（同じ ○ のある 1 行目ではなく）',
  await figure.locator('td[data-cell="1/5"] [data-review~="r#1"], td[data-cell="1/5"][data-review~="r#1"]').count() === 1
  && await figure.locator('td[data-cell="0/5"] [data-review~="r#1"], td[data-cell="0/5"][data-review~="r#1"]').count() === 0);

// --- セルのメニューから ---------------------------------------------------------
await page.evaluate(() => getSelection().removeAllRanges());
const typeCell = figure.locator('td[data-cell="3/4"]');
await typeCell.click({ button: 'right' });
await page.waitForTimeout(150);
const menuItem = page.locator('.dp-menu button, .dp-menu [role="menuitem"]', { hasText: 'このセルに指摘を追加' });
check('セルを右クリックすると「このセルに指摘を追加」がある', await menuItem.count() === 1);
await menuItem.first().click();
await page.locator('.dp-review-form textarea').fill('型を見直す');
await page.locator('.dp-review-form textarea').press('Control+Enter');
await page.waitForTimeout(150);
const onCell = await lastAdd();
const submitLine = table.split('\n')[lineOf(table, '| submit')];
check('　セル全体（その行の型の欄）に付く', onCell?.anchor.file === TABLE && onCell?.anchor.quote === '—'
  && sliceBytes(table, onCell.anchor.start - byteLength(submitLine.slice(0, submitLine.indexOf('—'))), onCell.anchor.end).startsWith('| 操作'),
  JSON.stringify(onCell?.anchor));

// --- 本文に書いた表 ----------------------------------------------------------------
await page.click('.dp-tab:has-text("ログイン機能")');
const prose = page.locator('.dp-prose table').filter({ hasText: '電話' });
await selectIn(prose.locator('tr').nth(2).locator('td').nth(1), '○');
await page.click('.dp-review-add');
await page.locator('.dp-review-form textarea').fill('電話は任意');
await page.locator('.dp-review-form button[type="submit"]').click();
await page.waitForTimeout(150);
const onProse = await lastAdd();
const telLine = doc.split('\n')[lineOf(doc, '| 電話 |')];
const telStart = byteLength(doc.split('\n').slice(0, lineOf(doc, '| 電話 |')).join('\n') + '\n');
check('本文の表でも、選んだセル（電話の行）の ○ に付く', onProse?.anchor.file === DOC && onProse?.anchor.quote === '○'
  && onProse.anchor.start === telStart + byteLength(telLine.slice(0, telLine.indexOf('○'))), JSON.stringify(onProse?.anchor));
await send([
  { key: 'r#1', round: 'r', id: 1, file: TABLE, ...added.anchor, body: 'パスワードは任意にしたい', status: 'open', replies: [], tags: ['仕様', '要確認'] },
  { key: 'r#2', round: 'r', id: 2, file: DOC, ...onProse.anchor, body: '電話は任意', status: 'open', replies: [], tags: ['質問'] },
  { key: 'r#3', round: 'r', id: 3, file: TABLE, ...onCell.anchor, body: '型を見直す', status: 'open', replies: [] },
]);
check('　付いた指摘の印は電話の行に出る（氏名の行ではなく）',
  await prose.locator('tr').nth(2).locator('[data-review~="r#2"]').count() === 1
  && await prose.locator('tr').nth(1).locator('[data-review~="r#2"]').count() === 0);

// --- 一覧：タグ・絞り込み・回答の Ctrl+Enter・幅 ---------------------------------------
const panel = page.locator('.dp-review-panel');
check('一覧の指摘にタグが出る', (await panel.locator('.dp-review-entry[data-key="r#1"] .dp-review-tags').innerText()).includes('要確認'));
check('タグで絞り込むボタンが出る（使われているタグだけ）',
  (await panel.locator('.dp-review-filter button').allInnerTexts()).join(',') === 'すべて,仕様,質問,要確認',
  (await panel.locator('.dp-review-filter button').allInnerTexts()).join(','));
await panel.locator('.dp-review-filter button', { hasText: '質問' }).click();
check('　押すとそのタグの指摘だけになる', (await panel.locator('.dp-review-entry').count()) === 1
  && await panel.locator('.dp-review-entry[data-key="r#2"]').count() === 1);
await panel.locator('.dp-review-filter button', { hasText: 'すべて' }).click();
check('　「すべて」で戻る', (await panel.locator('.dp-review-entry').count()) === 3);
await panel.locator('.dp-review-entry[data-key="r#3"] .dp-review-tag-toggle', { hasText: '誤記' }).click();
await page.waitForTimeout(100);
const tagged = await page.evaluate(() => window.__sent.filter(m => m.kind === 'review-update').at(-1));
check('一覧でタグを押すと、その指摘のタグを書き換える頼みが出る', JSON.stringify(tagged) === '{"kind":"review-update","round":"r","id":3,"tags":["誤記"]}', JSON.stringify(tagged));
await panel.locator('.dp-review-entry[data-key="r#3"] .dp-review-answer button').click();
await panel.locator('.dp-review-entry[data-key="r#3"] textarea').fill('直します');
await panel.locator('.dp-review-entry[data-key="r#3"] textarea').press('Control+Enter');
await page.waitForTimeout(100);
const replied = await page.evaluate(() => window.__sent.filter(m => m.kind === 'review-update').at(-1));
check('回答の欄で Ctrl+Enter を押すと保存される', replied?.reply === '直します', JSON.stringify(replied));

const before = (await panel.boundingBox()).width;
const edge = await page.locator('.dp-review-resize').boundingBox();
await page.mouse.move(edge.x + 2, edge.y + 200);
await page.mouse.down();
await page.mouse.move(edge.x - 200, edge.y + 200, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(200);
const after = (await panel.boundingBox()).width;
check('一覧の左の縁をドラッグすると幅が変わる', after > before + 150, `${before} → ${after}`);
check('　幅は覚えておく', await page.evaluate(() => window.__state?.panelWidth) === Math.round(after), JSON.stringify(await page.evaluate(() => window.__state)));
await send([{ key: 'r#3', round: 'r', id: 3, file: TABLE, ...onCell.anchor, body: '型を見直す', status: 'open', replies: [] }]);
check('　描き直しても幅はそのまま', Math.abs((await panel.boundingBox()).width - after) < 2);
await send(Array.from({ length: 30 }, (_, i) => ({ key: `r#${i + 1}`, round: 'r', id: i + 1, file: TABLE, ...onCell.anchor, body: '長い一覧', status: 'open', replies: [] })));
await panel.evaluate(node => { node.scrollTop = 1500; });
const scrolled = await panel.boundingBox();
await page.mouse.move(scrolled.x + 2, scrolled.y + 200);
await page.mouse.down();
await page.mouse.move(scrolled.x + 102, scrolled.y + 200, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(200);
check('　一覧を下へスクロールしていても、縁をドラッグできる', Math.abs((await panel.boundingBox()).width - scrolled.width + 100) < 3
  && await panel.evaluate(node => node.scrollTop > 0), `${scrolled.width} → ${(await panel.boundingBox()).width}`);
await page.screenshot({ path: 'out/review-cells.png' });

await browser.close();
