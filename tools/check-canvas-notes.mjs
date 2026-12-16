// Notes and gauges on the DocPresenter Diagram canvas, without VS Code: a
// note on a group from its menu, a note's balloon dragged a little and its
// place written relative to its shape, and the gauge (a box filled part of
// the way, from each side) drawn and offered among the shapes.
//
// Usage: node tools/check-canvas-notes.mjs [--chromium <path>]   (after npm run build:vscode)
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { findChromium } from './pdf-writer.mjs';

const at = process.argv.indexOf('--chromium');
const executablePath = at < 0 ? findChromium() : process.argv[at + 1];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '○' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

const media = resolve('packages/app-vscode-diagram/media');
mkdirSync('out', { recursive: true });
const pagePath = resolve('out/check-canvas-notes.html');
writeFileSync(pagePath, `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${pathToFileURL(`${media}/theme.css`)}"></head>
<body><div id="status"></div><div id="canvas"></div>
<script>window.sent = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.sent.push(m) });</script>
<script src="${pathToFileURL(`${media}/canvas.js`)}"></script></body></html>`);

const source = [
  'free {',
  '  api [認証 API]',
  '  db [(会員 DB)]',
  '  left@{ shape: gauge, label: "左から 60%" }',
  '  right@{ shape: gauge, label: "右から 30%" }',
  '  top@{ shape: gauge, label: "上から 50%" }',
  '  bottom@{ shape: gauge, label: "下から 80%" }',
  '  group back "バックエンド" { api; db }',
  '}',
  '',
  'layout {',
  '  api    @ (80, 100) 140x60',
  '  db     @ (80, 220) 140x60',
  '  left   @ (360, 60) 160x50',
  '  right  @ (360, 140) 160x50',
  '  top    @ (560, 60) 80x130',
  '  bottom @ (680, 60) 80x130',
  '}',
  '',
  'style {',
  '  api { note: "JWT を検証する" }',
  '  left { level: 60% }',
  '  right { level: 30%, level-from: right, level-fill: #e57373 }',
  '  top { level: 50%, level-from: top }',
  '  bottom { level: 80%, level-from: bottom }',
  '}',
  '',
].join('\n');

const browser = await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
page.on('pageerror', e => check('画面でエラーが起きない', false, e.message));
await page.goto(pathToFileURL(pagePath).href);
await page.waitForTimeout(300);
const edits = () => page.evaluate(() => window.sent.filter(one => one.kind === 'edit'));
const open = async text => {
  await page.evaluate(text => window.postMessage({ kind: 'open', source: text, libraries: {}, locale: 'ja' }, '*'), text);
  await page.waitForTimeout(400);
};
await open(source);

// --- ゲージ ------------------------------------------------------------------------
const level = id => page.locator(`[data-node="${id}"] .dp-gauge-level`).boundingBox();
const shape = id => page.locator(`[data-node="${id}"]`).first().boundingBox();
const near = (a, b) => Math.abs(a - b) < 3;
{
  const [l, lb] = [await level('left'), await shape('left')];
  check('ゲージは左から 60% 塗られる', near(l.x, lb.x + 1) && near(l.width / (lb.width - 2), 0.6), JSON.stringify([l, lb]));
  const [r, rb] = [await level('right'), await shape('right')];
  check('　右から 30%（指定の色で）', near(r.x + r.width, rb.x + rb.width - 1) && near(r.width / (rb.width - 2), 0.3)
    && await page.locator('[data-node="right"] .dp-gauge-level').evaluate(node => getComputedStyle(node).fill) === 'rgb(229, 115, 115)');
  const [t, tb] = [await level('top'), await shape('top')];
  check('　上から 50%', near(t.y, tb.y + 1) && near(t.height / (tb.height - 2), 0.5), JSON.stringify([t, tb]));
  const [b, bb] = [await level('bottom'), await shape('bottom')];
  check('　下から 80%', near(b.y + b.height, bb.y + bb.height - 1) && near(b.height / (bb.height - 2), 0.8), JSON.stringify([b, bb]));
  check('　文字は塗りの上に出る', await page.locator('[data-node="left"]').evaluate(node => {
    const kids = [...node.children];
    return kids.findIndex(one => one.classList.contains('dp-gauge-level')) < kids.findIndex(one => one.tagName === 'text' || one.querySelector?.('text'));
  }));
}
await page.locator('svg.dp-diagram').screenshot({ path: 'out/canvas-gauge.png' });

// --- 図形の一覧にゲージがある ---------------------------------------------------------
{
  const svg = await page.locator('svg.dp-diagram').boundingBox();
  await page.mouse.click(svg.x + svg.width - 10, svg.y + svg.height - 10, { button: 'right' });
  await page.waitForTimeout(200);
  const add = page.locator('.dp-menu button', { hasText: '図形を追加' });
  if (await add.count() > 0) { await add.first().hover(); await page.waitForTimeout(200); }
  const items = await page.locator('.dp-menu button').allInnerTexts();
  check('図形を足す一覧に「ゲージ（塗りつぶし率）」がある', items.some(text => text.includes('ゲージ（塗りつぶし率）')), items.join(' / '));
  await page.keyboard.press('Escape');
  await page.mouse.click(svg.x + svg.width - 10, svg.y + svg.height - 10);
  await page.waitForTimeout(100);
}

// --- グループの注釈 -------------------------------------------------------------------
const groupFrame = page.locator('[data-node="back"]').first();
const frame = await groupFrame.boundingBox();
await page.mouse.click(frame.x + 6, frame.y + frame.height - 6, { button: 'right' });
await page.waitForTimeout(200);
const add = page.locator('.dp-menu button', { hasText: '注釈を追加' });
check('グループの右クリックメニューに「注釈を追加」がある', await add.count() === 1,
  (await page.locator('.dp-menu button').allInnerTexts()).join(' / '));
if (await add.count() === 1) {
  await add.click();
  await page.waitForTimeout(100);
  await page.keyboard.type('別チームの管理');
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(300);
  const made = (await edits()).at(-1);
  check('　書くと、グループのスタイルに note が書かれる', made && /back \{ note: "別チームの管理" \}/.test(made.text), made && JSON.stringify(made.text));
}

// --- 注釈をドラッグ ---------------------------------------------------------------------
await open(source);
const balloon = page.locator('[data-annotation="api"]');
const before = await balloon.boundingBox();
const textAt = await page.locator('[data-annotation="api"] text').boundingBox();
const factor = await page.locator('svg.dp-diagram').evaluate(svg => svg.getBoundingClientRect().width / svg.viewBox.baseVal.width);
await page.mouse.move(before.x + 20, before.y + 10);
await page.mouse.down();
await page.mouse.move(before.x + 20 + 60 * factor, before.y + 10 + 40 * factor, { steps: 6 });
check('　ドラッグ中は吹き出しがついてくる', Math.abs((await balloon.boundingBox()).x - (before.x + 60 * factor)) < 4);
await page.mouse.up();
await page.waitForTimeout(300);
const moved = (await edits()).at(-1);
const written = /note-at: (-?\d+) (-?\d+)/.exec(moved?.text ?? '');
check('注釈をドラッグすると、図形の左上からの位置（note-at）が書かれる',
  !!written && moved.text.includes('api { note: "JWT を検証する", note-at: '), moved && JSON.stringify(moved.text));
check('　図形そのものは動かない（ピンの行は書き換えない）', moved && !moved.text.includes('@ ('));
const expected = written ? `${written[1]} ${written[2]}` : '0 0';

// 書かれた位置で描かれ、図形を動かすと一緒に動く。
const placed = source.replace('api { note: "JWT を検証する" }', `api { note: "JWT を検証する", note-at: ${expected} }`);
await open(placed);
const after = await page.locator('[data-annotation="api"]').boundingBox();
const textAfter = await page.locator('[data-annotation="api"] text').boundingBox();
check('　書かれた位置（ドラッグした先）に描かれる', Math.abs(textAfter.x - (textAt.x + 60 * factor)) < 3 && Math.abs(textAfter.y - (textAt.y + 40 * factor)) < 3,
  JSON.stringify([textAt, textAfter]));
await open(placed.replace('api    @ (80, 100)', 'api    @ (100, 130)'));
const follow = await page.locator('[data-annotation="api"]').boundingBox();
check('　図形を動かすと、注釈も同じだけ動く', Math.abs(follow.x - after.x - 20 * factor) < 4 && Math.abs(follow.y - after.y - 30 * factor) < 4,
  JSON.stringify([after, follow]));
await page.mouse.click(follow.x + follow.width / 2, follow.y + follow.height / 2, { button: 'right' });
await page.waitForTimeout(200);
check('　注釈のメニューに「元の位置に戻す」がある', await page.locator('.dp-menu button', { hasText: '注釈を元の位置に戻す' }).count() === 1,
  (await page.locator('.dp-menu button').allInnerTexts()).join(' / '));

await browser.close();
