// The screen after a folder was moved, the export's message on the toolbar,
// and the copy button of a code block in a page written as HTML.
//
// Usage: node tools/check-moves-export.mjs [--chromium <path>]   (after node tools/build-vscode.mjs)
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { prepare, renderPage } from '../packages/build/dist/index.js';
import { parseDocument } from '../packages/markdown/dist/index.js';
import { PAGE_STYLE } from '../packages/app-vscode/dist/page-style.js';
import { findChromium } from './pdf-writer.mjs';

const option = name => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '○' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

mkdirSync('out', { recursive: true });
writeFileSync('out/vscode-moves.html', `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<link rel="stylesheet" href="../packages/app-vscode/media/theme.css"><style>${PAGE_STYLE}</style></head><body>
<div class="dp-export" role="toolbar"><span class="dp-bar-gap"></span><span class="dp-export-label">書き出し</span>
<button type="button" data-format="html">HTML</button><button type="button" data-format="pdf">PDF</button>
<button type="button" data-format="pptx">PPTX</button><button type="button" class="dp-export-changes">変更点つきで書き出す</button>
<span class="dp-export-status" role="status"></span></div>
<div class="dp-main"><div id="editor"></div><aside class="dp-review-panel" hidden></aside></div>
<script>window.__sent = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.__sent.push(m), getState: () => window.__state, setState: s => { window.__state = s; } });</script>
<script src="../packages/app-vscode/media/webview.js"></script></body></html>`);

const browser = await chromium.launch({ executablePath: findChromium(option('--chromium')) });
const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
page.on('pageerror', error => { console.log('✗ ページエラー:', error.message); process.exitCode = 1; });
await page.goto(pathToFileURL(resolve('out/vscode-moves.html')).href);
const post = async (message, wait = 300) => {
  await page.evaluate(one => window.postMessage(one, '*'), message);
  await page.waitForTimeout(wait);
};
const missing = () => page.locator('.dp-missing').count();
const FLOW = 'flow {\n  a [あ]\n}\n';
const SOURCE = '# 題\n\n@import "../shared/x.dgm"\n\n@import "../shared/r.md"\n';
await post({ kind: 'open', path: 'docs/a.md', source: SOURCE, files: { 'shared/x.dgm': FLOW, 'shared/r.md': '## 改訂\n' }, images: {}, commitKey: 'ctrl-enter', locale: 'ja' }, 600);
check('開いたとき、取り込みは読めている', await missing() === 0);
await post({ kind: 'gone', path: 'shared' });
check('フォルダーが無くなると、無いと出る', await missing() === 2, String(await missing()));
await post({ kind: 'file', path: 'docs/a.md', text: SOURCE.replaceAll('../shared', '../common') });
await post({ kind: 'arrived', files: { 'common/x.dgm': FLOW, 'common/r.md': '## 改訂\n' }, images: {}, workbooks: {} });
check('移った先のファイルが届くと、開き直さずに読める', await missing() === 0, String(await missing()));

const height = () => page.locator('.dp-export').evaluate(node => node.offsetHeight);
const before = await height();
const message = `${'とても長いフォルダー名/'.repeat(12)}設計書.html に書き出しました`;
await post({ kind: 'export-state', busy: false, message }, 100);
const shown = page.locator('.dp-export-status');
check('長いメッセージでも、メニューの高さは変わらない', await height() === before, `${before} → ${await height()}`);
check('　全文はマウスを重ねると読める', await shown.getAttribute('title') === message);
await page.waitForTimeout(6300);
check('しばらくすると消える', await shown.textContent() === '');
await post({ kind: 'export-state', busy: true, message: '書き出しています…' }, 6500);
check('書き出し中の表示は消えない', await shown.textContent() !== '');

const CODE = '# 題\n\n## 節\n\n```js\nlet a = "<b>";\n\nlet c = 2;\n```\n\n```\n言語なし\n```\n';
const workspace = { list: () => ['a.md'], read: path => (path === 'a.md' ? CODE : undefined), dataUrl: () => undefined };
const prepared = prepare(workspace, { path: 'a.md', document: parseDocument(CODE), formats: [] });
writeFileSync('out/code-copy.html', renderPage({
  workspace, document: prepared.document, resolved: prepared.resolved, root: 'a.md', screenControls: true,
  style: readFileSync('themes/default/theme.css', 'utf8'),
}));
await page.goto(pathToFileURL(resolve('out/code-copy.html')).href);
const buttons = page.locator('.dp-code-copy');
check('HTML のコードブロックすべてにコピーボタンが付く', await buttons.count() === 2, String(await buttons.count()));
await page.evaluate(() => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copied = text; } } });
});
await buttons.first().click();
check('　コードがそのままコピーされる', await page.evaluate(() => window.__copied) === 'let a = "<b>";\n\nlet c = 2;');
check('　コピーしたことが分かる', (await buttons.first().textContent()) === 'コピーしました');
await page.evaluate(() => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  document.addEventListener('copy', () => { window.__older = document.activeElement.value; });
});
await buttons.nth(1).click();
check('　クリップボードの API が無くてもコピーできる', await page.evaluate(() => window.__older) === '言語なし');
await page.screenshot({ path: 'out/code-copy.png' });
await page.emulateMedia({ media: 'print' });
check('　印刷には出ない', !await buttons.first().isVisible() && !await page.locator('.dp-code-head-made').isVisible());
await browser.close();
