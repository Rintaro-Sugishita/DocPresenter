// A picture pasted or dropped on a drawing, in a real browser and on the
// extensions' own screens: written to a file, put on the drawing in its own
// proportions, and as large as its box. The host is played by this script.
//
// Usage: node tools/check-canvas-pictures.mjs [--chromium <path>]   (after npm run build:vscode)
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
mkdirSync('out/pictures', { recursive: true });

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
}

layout {
  a @ (40, 40) 120x50
}
`;
const sent = kind => page.evaluate(one => window.sent.filter(m => m.kind === one), kind);
const last = async kind => (await sent(kind)).at(-1);
/** A picture put on the clipboard, as a screenshot tool puts one there. */
const copyImage = (width, height) => page.evaluate(async ([w, h]) => {
  const canvas = new OffscreenCanvas(w, h);
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#2a7'; pen.fillRect(0, 0, w, h);
  pen.fillStyle = '#fff'; pen.fillRect(w / 4, h / 4, w / 2, h / 2);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': await canvas.convertToBlob({ type: 'image/png' }) })]);
}, [width, height]);
const focus = id => page.locator(`.dp-canvas-stage [data-node="${id}"]`).first().click();
const imageBox = () => page.evaluate(() => {
  const all = [...document.querySelectorAll('.dp-canvas-stage image')];
  const one = all.at(-1);
  return { count: all.length, width: Number(one?.getAttribute('width')), height: Number(one?.getAttribute('height')), href: one?.getAttribute('href')?.slice(0, 15) };
});
/** What the extension answers a picture with. */
const answer = async (path = 'images/image.png') => {
  await page.waitForFunction(() => window.sent.some(m => m.kind === 'create-picture' && !m.done), null, { timeout: 4000 });
  return page.evaluate(path => {
    const asked = window.sent.find(m => m.kind === 'create-picture' && !m.done);
    asked.done = true;
    const url = `data:${asked.type};base64,${btoa(String.fromCharCode(...asked.bytes))}`;
    window.postMessage({ kind: 'picked', id: asked.id, path, url }, '*');
    return { name: asked.name, type: asked.type, size: asked.bytes.length };
  }, path);
};
const open = async source => {
  await page.goto(`${root}/canvas.html`);
  await page.waitForFunction(() => window.sent.length > 0);
  await page.evaluate(source => window.postMessage({ kind: 'open', source, libraries: {}, itemTable: 'x.table', locale: 'ja' }, '*'), source);
  await page.waitForSelector('svg.dp-diagram');
};

// --- 貼り付け ---
await open(FREE);
await copyImage(960, 540);
await focus('a');
await page.keyboard.press('Control+v');
const asked = await answer();
check('貼り付けた画像のファイル化を求める', asked.type === 'image/png' && asked.size > 100, JSON.stringify(asked));
await page.waitForSelector('.dp-canvas-stage image');
let box = await imageBox();
check('元の縦横比のまま、アイコンより大きく置かれる', box.width === 480 && box.height === 270, JSON.stringify(box));
check('.dgm には、パスと大きさが書かれる', /images\/image\.png/.test((await last('edit')).text) && /480x270/.test((await last('edit')).text));
await page.screenshot({ path: 'out/pictures/pasted.png' });

// --- 図形のコピーと貼り付け ---
await focus('a');
await page.keyboard.press('Control+c');
await page.waitForTimeout(100);
const before = await page.locator('.dp-canvas-stage [data-node]').count();
await page.keyboard.press('Control+v');
await page.waitForTimeout(700);
check('図形をコピーした後の貼り付けは、前にコピーした画像ではなく図形になる（1 つだけ）',
  await page.locator('.dp-canvas-stage [data-node]').count() === before + 1 && (await imageBox()).count === 1);

// --- 大きさの変更 ---
await page.locator('.dp-canvas-stage image').last().click();
const handle = await page.locator('.dp-canvas-handle[data-handle="se"]').last().boundingBox().catch(() => null);
if (handle) {
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 80, handle.y + 60, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const after = await imageBox();
  check('図形を大きくすると画像も大きくなる', after.width > 480 || after.height > 270, JSON.stringify(after));
}

// --- ドロップ ---
await open(FREE);
await page.evaluate(async () => {
  const canvas = new OffscreenCanvas(200, 100);
  canvas.getContext('2d').fillRect(0, 0, 200, 100);
  const data = new DataTransfer();
  data.items.add(new File([await canvas.convertToBlob()], '画面 1.png', { type: 'image/png' }));
  const stage = document.querySelector('.dp-canvas-stage');
  const at = stage.getBoundingClientRect();
  for (const kind of ['dragover', 'drop']) {
    stage.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data, clientX: at.left + 60, clientY: at.top + 30 }));
  }
});
await answer('images/画面-1.png');
await page.waitForSelector('.dp-canvas-stage image');
box = await imageBox();
check('ドロップした画像は、元の大きさで置かれる', box.width === 200 && box.height === 100, JSON.stringify(box));

// --- flow ---
await open('flow {\n  a [受付]\n}\n');
await copyImage(960, 540);
await focus('a');
await page.keyboard.press('Control+v');
await answer();
await page.waitForSelector('.dp-canvas-stage image');
box = await imageBox();
const text = (await last('edit')).text;
check('flow では座標を書かず、大きさだけを書く', box.width === 240 && /240x135/.test(text) && !text.includes('@'), text.trim());

// --- メニュー ---
await page.locator('.dp-canvas-bar button', { hasText: '追加' }).first().click();
check('「画像を追加…」がある', await page.locator('.dp-menu button', { hasText: '画像を追加' }).count() === 1);
await page.screenshot({ path: 'out/pictures/menu.png' });

// --- Presenter ---
await page.goto(`${root}/sheet.html`);
await page.waitForFunction(() => window.sent.length > 0);
await page.evaluate(dgm => window.postMessage({
  kind: 'open', path: 'docs/design.md', source: '# 設計書\n\n@import "auth/login.dgm" {#fig-login}\n', files: { 'docs/auth/login.dgm': dgm }, images: {}, commitKey: 'ctrl-enter', locale: 'ja',
}, '*'), FREE);
await page.waitForSelector('.dp-figure svg.dp-diagram');
await copyImage(960, 540);
await page.locator('.dp-figure [data-node="a"]').first().dblclick();
await page.waitForSelector('.dp-figure .dp-canvas');
if (await page.locator('textarea.dp-canvas-text').count() > 0) await page.keyboard.press('Escape');
await focus('a');
await page.keyboard.press('Control+v');
await page.waitForSelector('.dp-canvas-stage image', { timeout: 5000 }).catch(() => undefined);
box = await imageBox();
check('文書の中のキャンバスでも貼り付けられる', box.count === 1 && box.width === 480 && box.height === 270, JSON.stringify(box));
check('画像は図の隣の images に作られる', (await last('create'))?.path === 'docs/auth/images/image-1.png', (await last('create'))?.path);
check('文書には何も書かれない', (await sent('change')).every(m => m.path !== undefined), JSON.stringify((await sent('change')).map(m => m.path)));
await page.screenshot({ path: 'out/pictures/presenter.png' });
await browser.close();
server.close();
