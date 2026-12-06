// The presenter's reading aids, in the VS Code shell's real screen: a task's
// box ticked with one press, the review list opened and shut, the words
// selected marked elsewhere, Ctrl+F, and the minutes mode.
//
// Usage: node tools/check-presenter.mjs [--chromium <path>]
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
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

const DOC = 'docs/a.md';
const doc = [
  '---', 'title: 設計', '---', '', '# 設計', '', '表紙の言葉', '',
  '## 進め方', '', '- [ ] 画面を描く', '- [x] 用語を決める', '- ふつうの項目', '',
  'ログイン画面とログイン処理。', '', '---', '', '## 二枚目', '', 'ここにもログインがある。', '',
].join('\n');
const MINUTES = 'docs/m.md';
const minutes = [
  '---', 'title: 定例', 'kind: minutes', '---', '', '# 定例', '',
  '## 決定事項', '', '- 〈決まったこと〉', '',
  '## 議事内容', '', '話したこと。', '',
  '## 宿題（アクションアイテム）', '', '| No. | 内容 | 担当 | 期限 |', '| ---- | ---- | ---- | ---- |', '| 1 |  |  |  |', '',
].join('\n');

mkdirSync('out', { recursive: true });
writeFileSync('out/vscode-presenter.html', `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<link rel="stylesheet" href="../packages/app-vscode/media/theme.css">
<style>${PAGE_STYLE}</style>
</head><body>
<div class="dp-export" role="toolbar">
  <span class="dp-modes"><button type="button" data-mode="edit" aria-pressed="true">編集</button><button type="button" data-mode="view" aria-pressed="false">閲覧</button></span>
  <label class="dp-marks"><input type="checkbox" checked> コメント</label>
  <button type="button" class="dp-panel-toggle" aria-pressed="true" hidden>指摘一覧</button>
  <span class="dp-minutes" hidden><span class="dp-minutes-badge">議事録</span>
    <button type="button" data-minutes="time">時刻</button><button type="button" data-minutes="decision">＋決定事項</button><button type="button" data-minutes="action">＋宿題</button></span>
  <span class="dp-bar-gap"></span>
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
await page.goto(pathToFileURL(resolve('out/vscode-presenter.html')).href);
await page.waitForTimeout(300);
const open = async (path, source) => {
  await page.evaluate(([path, source]) => {
    window.postMessage({ kind: 'open', path, source, files: {}, images: {}, commitKey: 'ctrl-enter', locale: 'ja' }, '*');
    window.postMessage({ kind: 'reviews', notes: [] }, '*');
  }, [path, source]);
  await page.waitForTimeout(600);
};
await open(DOC, doc);
await page.click('.dp-tab:has-text("進め方")');
await page.waitForTimeout(200);

// --- チェックボックス ------------------------------------------------------------
check('- [ ] は箱として描かれ、[ ] の文字は出ない',
  await page.locator('.dp-task-box').count() === 2 && !(await page.locator('.dp-sheet:not([hidden])').innerText()).includes('[ ]'));
await page.locator('.dp-task-box').first().click();
await page.waitForTimeout(300);
const changes = await page.evaluate(() => window.__sent.filter(m => m.kind === 'change'));
check('箱を 1 回押すと、その行の [ ] が [x] に書き換わる', changes.length === 1 && changes[0].text === '- [x] 画面を描く',
  JSON.stringify(changes));
check('　押しても段落は開かない', await page.locator('textarea.dp-block-source').count() === 0);
check('　描き直した箱は付いている', await page.locator('.dp-task-box').first().getAttribute('data-checked') === 'true');
await page.locator('.dp-task-box').nth(1).click();
await page.waitForTimeout(300);
check('付いている箱を押すと外れる', await page.locator('.dp-task-box').nth(1).getAttribute('data-checked') === 'false');

// --- 選択と同じ語 -----------------------------------------------------------------
await page.click('.dp-modes button[data-mode="view"]');
await page.waitForTimeout(300);
await page.evaluate(() => {
  const node = [...document.querySelectorAll('.dp-sheet:not([hidden]) .dp-prose p')].find(p => p.textContent.includes('ログイン画面'));
  const text = node.firstChild;
  const range = document.createRange();
  range.setStart(text, 0); range.setEnd(text, 4);
  getSelection().removeAllRanges(); getSelection().addRange(range);
});
await page.waitForTimeout(400);
const same = await page.evaluate(() => CSS.highlights.get('dp-same')?.size ?? 0);
check('選んだ語と同じ語に薄い印が付く（ほかのシートの分も）', same === 3, `${same} 箇所`);
await page.evaluate(() => getSelection().removeAllRanges());
await page.waitForTimeout(300);
check('　選択を外すと印も消える', await page.evaluate(() => CSS.highlights.get('dp-same')?.size ?? 0) === 0);

// --- 指摘一覧 -------------------------------------------------------------------
check('閲覧でコメント表示中は一覧が出て、開閉ボタンがある',
  await page.locator('.dp-review-panel').isVisible() && await page.locator('.dp-panel-toggle').isVisible());
await page.click('.dp-review-close');
check('　× で閉じられる', !(await page.locator('.dp-review-panel').isVisible()));
await page.click('.dp-panel-toggle');
check('　バーのボタンで開き直せる', await page.locator('.dp-review-panel').isVisible());
await page.click('.dp-marks input');
check('コメントの表示を切ると、一覧もボタンも出ない',
  !(await page.locator('.dp-review-panel').isVisible()) && !(await page.locator('.dp-panel-toggle').isVisible()));
await page.click('.dp-marks input');

// --- Ctrl+F ---------------------------------------------------------------------
await page.keyboard.press('Control+f');
await page.waitForTimeout(100);
check('Ctrl+F で検索欄が開く', await page.locator('.dp-find-input').isVisible());
await page.keyboard.type('ログイン');
await page.waitForTimeout(200);
await page.screenshot({ path: 'out/presenter-find.png', clip: { x: 0, y: 0, width: 1400, height: 420 } });
check('　一致の数が出て、全部に印が付く', (await page.locator('.dp-find-count').innerText()) === '1 / 3'
  && await page.evaluate(() => CSS.highlights.get('dp-find')?.size) === 3, await page.locator('.dp-find-count').innerText());
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
await page.waitForTimeout(200);
check('　Enter で次へ進み、ほかのシートの一致ならそのシートに切り替わる',
  (await page.locator('.dp-find-count').innerText()) === '3 / 3'
  && (await page.locator('.dp-sheet:not([hidden])').innerText()).includes('ここにもログインがある'));
await page.keyboard.press('Escape');
check('　Esc で閉じ、印も消える', await page.locator('.dp-find').count() === 0
  && await page.evaluate(() => CSS.highlights.get('dp-find')?.size ?? 0) === 0);
await page.click('.dp-modes button[data-mode="edit"]');
await page.waitForTimeout(200);

// --- 議事録モード ---------------------------------------------------------------
check('設計書には議事録のボタンが出ない', !(await page.locator('.dp-minutes').isVisible()));
await open(MINUTES, minutes);
check('kind: minutes の文書は議事録モードで開き、ボタンが出る', await page.locator('.dp-minutes button[data-minutes="decision"]').isVisible());
const tabs = await page.locator('.dp-tab').allInnerTexts();
check('　表紙のタブが無い', !tabs.some(tab => tab.includes('表紙')), tabs.join(' / '));
await page.evaluate(() => { window.__sent = []; });
await page.click('.dp-minutes button[data-minutes="decision"]');
await page.waitForTimeout(300);
const box = page.locator('textarea.dp-block-source');
check('＋決定事項で、ひな形の行が空けられ、そこから書き始められる',
  await box.count() === 1 && await box.evaluate(area => area.value.slice(0, area.selectionStart).endsWith('## 決定事項\n\n- ')),
  await box.count() === 1 ? await box.evaluate(area => JSON.stringify(area.value.slice(0, area.selectionStart))) : 'no box');
await page.keyboard.type('予算を承認');
await page.click('.dp-minutes button[data-minutes="time"]');
check('　時刻のボタンは、書いている位置に今の時刻を入れる',
  /予算を承認\d\d:\d\d $/.test(await box.evaluate(area => area.value.slice(0, area.selectionStart))));
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(300);
await page.click('.dp-minutes button[data-minutes="action"]');
await page.waitForTimeout(300);
check('＋宿題で、宿題の表の空いた行に入る',
  await page.locator('textarea.dp-block-source').evaluate(area => area.value.slice(0, area.selectionStart).endsWith('| 1 | ')));
await page.keyboard.type('資料');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(300);
await page.click('.dp-minutes button[data-minutes="action"]');
await page.waitForTimeout(300);
check('　次は番号を振った行を足す',
  await page.locator('textarea.dp-block-source').evaluate(area => area.value.slice(0, area.selectionStart).endsWith('| 1 | 資料 |  |  |\n| 2 | ')));
await page.keyboard.press('Escape');
await page.click('.dp-modes button[data-mode="view"]');
check('閲覧中は議事録の書き足しボタンを隠す', !(await page.locator('.dp-minutes button[data-minutes="decision"]').isVisible())
  && await page.locator('.dp-minutes-badge').isVisible());

await page.screenshot({ path: 'out/presenter.png' });
await browser.close();
