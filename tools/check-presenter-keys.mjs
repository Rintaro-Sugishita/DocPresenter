// The presenter's writing aids, in the VS Code shell's real screen: the
// formatting bar beside the caret, quotes and brackets typed round a
// selection, Ctrl+/ commenting lines out and in, and a drawing's zoom typed
// in its reading (also legible on a dark screen).
//
// Usage: node tools/check-presenter-keys.mjs [--chromium <path>]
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
const long = Array.from({ length: 30 }, (_, i) => `${i + 1} 行目の文章。`).join('\n');
const doc = [
  '---', 'title: 設計', '---', '', '# 設計', '', '表紙', '',
  '## 本文', '', long, '', '@import "flow.dgm"', '',
].join('\n');
const flow = ['flow {', '  a [入力]', '  b [出力]', '  a -> b', '}', ''].join('\n');

mkdirSync('out', { recursive: true });
writeFileSync('out/vscode-presenter-keys.html', `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<link rel="stylesheet" href="../packages/app-vscode/media/theme.css">
<style>${PAGE_STYLE}</style>
</head><body>
<div class="dp-export" role="toolbar">
  <span class="dp-modes"><button type="button" data-mode="edit" aria-pressed="true">編集</button><button type="button" data-mode="view" aria-pressed="false">閲覧</button></span>
  <label class="dp-marks"><input type="checkbox" checked> コメント</label>
  <button type="button" class="dp-panel-toggle" aria-pressed="true" hidden>指摘一覧</button>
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
await page.goto(pathToFileURL(resolve('out/vscode-presenter-keys.html')).href);
await page.waitForTimeout(300);
await page.evaluate(([path, source, flow]) => {
  window.postMessage({ kind: 'open', path, source, files: { 'docs/flow.dgm': flow }, images: {}, commitKey: 'ctrl-enter', locale: 'ja' }, '*');
  window.postMessage({ kind: 'reviews', notes: [] }, '*');
}, [DOC, doc, flow]);
await page.waitForTimeout(800);
await page.click('.dp-tab:has-text("本文")');
await page.waitForTimeout(200);

// --- 書式バーはカーソルのそばに --------------------------------------------------
await page.locator('.dp-sheet:not([hidden]) p:has-text("25 行目")').click();
await page.waitForTimeout(200);
const box = page.locator('.dp-block-source');
check('段落が開く', await box.count() === 1);
const place = async at => {
  await box.evaluate((node, at) => { node.setSelectionRange(at, at); node.dispatchEvent(new Event('select')); }, at);
  await page.waitForTimeout(100);
  return page.evaluate(() => {
    const bar = document.querySelector('.dp-editing > .dp-format-bar').getBoundingClientRect();
    const range = getSelection().getRangeAt(0).getClientRects()[0] ?? getSelection().focusNode.parentElement.getBoundingClientRect();
    return { bar: bar.bottom, caret: range.top };
  });
};
const value = await box.evaluate(node => node.value);
const near = await place(value.indexOf('25 行目'));
check('書式バーはカーソルのすぐ上に出る', near.bar <= near.caret && near.caret - near.bar < 40, JSON.stringify(near));
const top = await place(value.indexOf('2 行目'));
check('　カーソルを動かすとついてくる', top.bar <= top.caret && top.caret - top.bar < 40 && top.bar < near.bar, JSON.stringify(top));
await page.screenshot({ path: 'out/presenter-caret-bar.png', clip: { x: 0, y: 0, width: 1400, height: 900 } });

// --- 選択を囲う ------------------------------------------------------------------
const select = async (from, to) => {
  await box.evaluate((node, [from, to]) => { node.focus(); node.setSelectionRange(from, to); }, [from, to]);
};
let at = value.indexOf('文章');
await select(at, at + 2);
await page.keyboard.press('`');
check('選んだ語の上で ` を打つと `…` で囲う', (await box.evaluate(node => node.value)).includes('`文章`'));
check('　選択は語の上に残る', await box.evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd)) === '文章');
await page.keyboard.press('(');
check('　続けて ( を打つと (…) でさらに囲う', (await box.evaluate(node => node.value)).includes('`(文章)`'));
at = (await box.evaluate(node => node.value)).indexOf('3 行目');
await select(at, at + 1);
await page.keyboard.press('"');
check('" でも囲う', (await box.evaluate(node => node.value)).includes('"3" 行目'));
await select(at, at);
await page.keyboard.press('(');
check('　選択が無ければ、ふつうに打たれる', (await box.evaluate(node => node.value)).includes('("3" 行目'));

// --- Ctrl+/ でコメント化と解除 ----------------------------------------------------
at = (await box.evaluate(node => node.value)).indexOf('5 行目');
await select(at, at);
await page.keyboard.press('Control+/');
check('Ctrl+/ でその行を <!-- --> で包む', (await box.evaluate(node => node.value)).includes('<!-- 5 行目の文章。 -->'));
await page.keyboard.press('Control+/');
check('　もう一度で外す', !(await box.evaluate(node => node.value)).includes('<!--')
  && (await box.evaluate(node => node.value)).includes('\n5 行目の文章。\n'));
const v2 = await box.evaluate(node => node.value);
await select(v2.indexOf('6 行目'), v2.indexOf('7 行目') + 2);
await page.keyboard.press('Control+/');
check('　選んだ複数行をまとめて包む', (await box.evaluate(node => node.value)).includes('<!-- 6 行目の文章。\n7 行目の文章。 -->'));
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

// --- 図の倍率を入れる ------------------------------------------------------------
const figure = page.locator('.dp-sheet:not([hidden]) .dp-figure').first();
await figure.hover();
const reading = figure.locator('.dp-zoom-value');
await reading.click();
await page.waitForTimeout(50);
await page.keyboard.type('150');
await page.keyboard.press('Enter');
await page.waitForTimeout(200);
check('倍率の欄に 150 と入れて Enter で 150% になる', await reading.inputValue() === '150%');
const svgWidth = await figure.evaluate(node => {
  const svg = node.querySelector('.dp-zoom-frame > svg');
  return { shown: parseFloat(svg.style.width), own: svg.viewBox.baseVal.width };
});
check('　図は元の大きさの 1.5 倍', Math.abs(svgWidth.shown - svgWidth.own * 1.5) < 2, JSON.stringify(svgWidth));
check('　ファイルへの書き込みは頼まない', await page.evaluate(() => window.__sent.filter(m => m.kind === 'change' || m.kind === 'edit').length === 0));
check('　図の編集は開かない', await page.locator('.dp-canvas').count() === 0);
await figure.locator('.dp-zoom-fit').click();
await page.waitForTimeout(100);
check('⤢ で元の表示（幅に合わせる）に戻る', await figure.evaluate(node => node.querySelector('.dp-zoom-frame > svg').style.width === ''));

// --- ダーク画面でも倍率が読める ----------------------------------------------------
await page.evaluate(() => document.body.classList.add('vscode-dark'));
await page.waitForTimeout(200);
await reading.evaluate(node => node.blur());
await reading.click();
await page.waitForTimeout(50);
await page.keyboard.type('200');
await page.keyboard.press('Enter');
await page.mouse.move(5, 5);
await page.waitForTimeout(200);
const colours = await figure.evaluate(node => {
  const input = node.querySelector('.dp-zoom-value');
  input.blur();
  return { dark: document.documentElement.classList.contains('dp-dark'), color: getComputedStyle(input).color, value: input.value };
});
const light = /rgb\((\d+), (\d+), (\d+)\)/.exec(colours.color)?.slice(1).map(Number) ?? [0, 0, 0];
check('ダーク画面でも、倍率の文字は明るい（バーの暗い地の上で読める）', colours.dark && colours.value === '200%' && light.every(c => c > 180), JSON.stringify(colours));
await figure.screenshot({ path: 'out/presenter-zoom-dark.png' });

await browser.close();
