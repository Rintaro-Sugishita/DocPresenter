// The aids for editing a drawing, in a real browser and on the extensions' own
// screens: equal gaps while dragging, what is fixed, the kind of a line, the
// colour window, the drawing copied as a picture, and the caret of a text
// editor shown on the page.
//
// Served from localhost, as the clipboard is only given to a secure page.
//
// Usage: node tools/check-editing-aids.mjs [--chromium <path>]   (after npm run build:vscode)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { findChromium } from './pdf-writer.mjs';

const at = process.argv.indexOf('--chromium');
const executablePath = at < 0 ? findChromium() : process.argv[at + 1];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '○' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};
mkdirSync('out/aids', { recursive: true });

const POLICY = "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self' 'unsafe-inline';";
const pageOf = (folder, script, body) => `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<link rel="stylesheet" href="/${folder}/theme.css"></head><body>${body}
<script>window.sent = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.sent.push(m), getState: () => window.kept, setState: s => { window.kept = s; } });</script>
<script src="/${folder}/${script}"></script></body></html>`;
const pages = {
  '/canvas.html': pageOf('app-vscode-diagram', 'canvas.js', '<div id="status"></div><div id="canvas"></div>'),
  '/sheet.html': pageOf('app-vscode', 'webview.js', '<div class="dp-main"><div id="editor"></div><aside class="dp-review-panel" hidden></aside></div>'),
};
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://x').pathname;
  const file = /^\/(app-vscode(?:-diagram)?)\/([\w.-]+)$/.exec(path);
  if (pages[path]) { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(pages[path]); return; }
  if (!file) { response.statusCode = 404; response.end(); return; }
  response.setHeader('content-type', file[2].endsWith('.css') ? 'text/css' : 'text/javascript');
  response.end(readFileSync(`packages/${file[1]}/media/${file[2]}`));
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const root = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath });
const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await context.newPage();
page.on('pageerror', e => check('画面でエラーが起きない', false, e.message));
page.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) check('コンソールにエラーが出ない', false, m.text()); });

const FREE = `free {
  a [受付]
  b [審査]
  c [登録]
  d [完了]
  a --> b
}

layout {
  a @ (40, 40) 120x50
  b @ (200, 40)
  c @ (420, 40) 120x50 lock
  d @ (40, 200)
}

style {
  a { fill: #ffeecc }
}
`;
const sent = kind => page.evaluate(one => window.sent.filter(m => m.kind === one), kind);
const node = id => page.locator(`.dp-canvas-stage [data-node="${id}"]`).first();
const rightClick = async target => { await target.click({ button: 'right' }); await page.waitForSelector('.dp-menu:not([hidden])'); };
const item = label => page.locator('.dp-menu button', { hasText: label }).first();
/** Opens a submenu, and the ones under it, by hovering. */
const into = async (...labels) => { for (const label of labels) { await item(label).hover(); await page.waitForTimeout(300); } };

await page.goto(`${root}/canvas.html`);
await page.waitForFunction(() => window.sent.length > 0);
await page.evaluate(source => window.postMessage({ kind: 'open', source, libraries: {}, itemTable: 'x-items.table', locale: 'ja', recentColours: ['#8844cc'] }, '*'), FREE);
await page.waitForSelector('svg.dp-diagram');

// --- 等間隔 ---
const factor = await page.$eval('.dp-canvas-stage svg', svg => svg.getBoundingClientRect().width / svg.viewBox.baseVal.width);
const b = await node('b').boundingBox();
const [bx, by] = [b.x + b.width / 2, b.y + b.height / 2];
await page.mouse.move(bx, by);
await page.mouse.down();
const inner = await page.evaluate(() => {
  const box = id => document.querySelector(`.dp-canvas-stage [data-node="${id}"] rect`).getBBox();
  const [one, two, three] = ['a', 'b', 'c'].map(box);
  return { now: two.x, want: one.x + one.width + (three.x - one.x - one.width - two.width) / 2 };
});
await page.mouse.move(bx + (inner.want - inner.now + 3) * factor, by, { steps: 10 });
await page.waitForTimeout(100);
check('左右の中央の近くで、等しい間隔が 2 か所示される', await page.locator('.dp-canvas-gap').count() === 2);
await page.screenshot({ path: 'out/aids/gap.png' });
await page.mouse.up();
await page.waitForTimeout(200);
const pin = (await sent('edit')).at(-1)?.text ?? '';
check('等間隔の位置で書かれる', pin.includes('@'), pin.trim());

// --- 固定の表示 ---
await page.click('.dp-canvas-fixed-button');
check('固定された図形に印が付き、件数が出る', await page.locator('.dp-canvas-fixed').count() === 4,
  await page.textContent('.dp-canvas-fixed-badge'));
await page.screenshot({ path: 'out/aids/fixed.png' });
await page.click('.dp-canvas-fixed-button');
check('もう一度押すと消える', await page.locator('.dp-canvas-fixed').count() === 0);

// --- 線の種類 ---
const line = await page.evaluate(() => {
  const [one, two] = ['a', 'b'].map(id => document.querySelector(`.dp-canvas-stage [data-node="${id}"]`).getBoundingClientRect());
  return { x: (one.right + two.left) / 2, y: (one.top + one.bottom + two.top + two.bottom) / 4 };
});
await page.mouse.click(line.x, line.y, { button: 'right' });
await into('線の種類');
await page.screenshot({ path: 'out/aids/line.png' });
await item('破線（矢印あり）').click();
await page.waitForTimeout(200);
check('線の種類は接続の記号だけを書き換える', (await sent('edit')).at(-1)?.text === '-.->');

// --- 色 ---
await rightClick(node('d'));
await into('色', '背景色', '最近使った色');
check('前回までに使った色が候補に出る', await item('#8844cc').isVisible());
await into('この図で使用中の色');
check('図で使用中の色が候補に出る', await item('#ffeecc').isVisible());
await item('その他の色').click();
await page.waitForSelector('.dp-colour');
const field = await page.locator('.dp-colour-field').boundingBox();
await page.mouse.click(field.x + field.width * 0.8, field.y + field.height * 0.2);
await page.fill('.dp-colour-hex', '#12ab9');
check('読めない HEX は確定できない', await page.getAttribute('.dp-colour-hex', 'aria-invalid') === 'true');
await page.fill('.dp-colour-hex', '#12ab90');
await page.screenshot({ path: 'out/aids/colour.png' });
await page.click('.dp-colour-done');
await page.waitForTimeout(200);
check('合成した色が書かれる', (await sent('edit')).at(-1)?.text.includes('#12ab90'), (await sent('edit')).at(-1)?.text.trim());
check('最近使った色として保存先へ伝わる', (await sent('recent-colours')).at(-1)?.colours[0] === '#12ab90');

// --- 画像としてコピー ---
const pasted = () => page.evaluate(async () => {
  const [one] = await navigator.clipboard.read();
  const blob = await one.getType('image/png');
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [bitmap.width, bitmap.height];
  const pen = canvas.getContext('2d');
  pen.drawImage(bitmap, 0, 0);
  const data = pen.getImageData(0, 0, canvas.width, canvas.height).data;
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 300) ink += 1;
  return { width: bitmap.width, height: bitmap.height, ink, corner: [...data.slice(0, 4)], url: canvas.toDataURL() };
});
const keep = (name, url) => writeFileSync(`out/aids/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
await page.evaluate(() => navigator.clipboard.writeText('none'));
await rightClick(node('a'));
await item('図を画像としてコピー').click();
await page.waitForTimeout(700);
const light = await pasted();
keep('copied', light.url);
check('図が PNG としてコピーされる（白い背景・2 倍）', light.ink > 200 && light.corner.join() === '255,255,255,255', `${light.width}x${light.height}`);
await page.evaluate(() => { document.documentElement.classList.add('dp-dark'); return navigator.clipboard.writeText('none'); });
await rightClick(node('a'));
await item('図を画像としてコピー').click();
await page.waitForTimeout(700);
const dark = await pasted();
check('暗い画面でも、コピーされる絵は同じ', dark.url === light.url);
await rightClick(node('d'));
await into('色', '背景色');
await item('その他の色').click();
await page.waitForSelector('.dp-colour');
await page.screenshot({ path: 'out/aids/colour-dark.png' });
await page.keyboard.press('Escape');
check('Esc で色の画面が閉じる', await page.locator('.dp-colour').count() === 0);

// --- Presenter: 図のソースのカーソルと、右クリックでのコピー ---
const DOC = '# 設計書\n\n本文。\n\n- 項目一\n- 項目二\n- 項目三\n\n@import "auth/login.dgm" {#fig-login}\n';
await page.goto(`${root}/sheet.html`);
await page.waitForFunction(() => window.sent.length > 0);
await page.evaluate(([source, dgm]) => window.postMessage({
  kind: 'open', path: 'docs/design.md', source, files: { 'docs/auth/login.dgm': dgm }, images: {}, commitKey: 'ctrl-enter', locale: 'ja',
}, '*'), [DOC, FREE]);
await page.waitForSelector('.dp-figure svg.dp-diagram');
const caret = text => page.evaluate(offset => window.postMessage({ kind: 'drawing-cursor', path: 'docs/auth/login.dgm', offset }, '*'),
  Buffer.byteLength(FREE.slice(0, FREE.indexOf(text) + 1)));
await caret('c [登録]');
await page.waitForTimeout(150);
const marked = await page.evaluate(() => {
  const mark = document.querySelector('rect.dp-source-picked')?.getBoundingClientRect();
  const shape = document.querySelector('.dp-figure [data-node="c"]')?.getBoundingClientRect();
  return mark && shape && Math.abs(mark.x + mark.width / 2 - shape.x - shape.width / 2) < 3;
});
check('図のソースのカーソル位置の図形が、文書の図で囲まれる', marked === true);
await page.screenshot({ path: 'out/aids/caret.png' });
await caret('a --> b');
await page.waitForTimeout(150);
check('線の行では線が示される', await page.locator('polyline.dp-source-picked').count() === 1);
await page.evaluate(() => navigator.clipboard.writeText('none'));
await rightClick(page.locator('.dp-figure [data-node="a"]').first());
await page.screenshot({ path: 'out/aids/presenter-menu.png' });
await item('図を画像としてコピー').click();
await page.waitForTimeout(700);
const fromPage = await pasted();
keep('copied-presenter', fromPage.url);
check('文書の図も右クリックから PNG でコピーできる', fromPage.ink > 200, `${fromPage.width}x${fromPage.height}`);
check('文書をクリックすると囲みは消える', await page.locator('.dp-source-picked').count() === 0);

await page.locator('.dp-figure [data-node="a"]').first().dblclick();
const opened = await page.waitForSelector('.dp-figure .dp-canvas', { timeout: 3000 }).catch(() => undefined);
if (!opened) check('図のキャンバスが開く', false);
else {
  await page.waitForTimeout(200);
  await caret('d [完了]');
  await page.waitForTimeout(150);
  check('キャンバスを操作している間は、カーソルを追わない', await page.inputValue('.dp-canvas-name') === 'a');
  // The keyboard is in the text editor beside: the page itself has no focus.
  await page.evaluate(() => { document.hasFocus = () => false; });
  await caret('d [完了]');
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'out/aids/canvas-caret.png' });
  check('キャンバスを開いているときは、その図形が選択される', await page.inputValue('.dp-canvas-name').catch(() => '') === 'd');
}
await browser.close();
server.close();
