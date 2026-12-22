// Two gestures on a drawing the layout engine places, with a real mouse: a
// click that slips a little must not pin the shape, while a clear drag does;
// and a line is drawn with the button and its two ends (ErCreator's steps).
//
// Usage: node tools/check-connect.mjs [--chromium <path>]
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { chromium } from 'playwright-core';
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
const ENTRY = 'virtual:connect';
const bundle = await rolldown({
  input: ENTRY,
  plugins: [{
    name: 'entry',
    resolveId: id => (id === ENTRY ? id : id === '@docpresenter/base' ? resolve('packages/base/dist/index.js')
      : id === '@docpresenter/diagram' ? resolve('packages/diagram/dist/index.js') : undefined),
    load: id => (id === ENTRY ? `
import { applyEdit, BASE_STYLE } from '@docpresenter/base';
import { createCanvas, DIAGRAM_STYLE, parseDiagram } from '@docpresenter/diagram';
const style = document.createElement('style');
style.textContent = [BASE_STYLE, DIAGRAM_STYLE].join('\\n');
document.head.append(style);
let picked = [], edge;
const draw = () => {
  const host = document.getElementById('canvas');
  host.replaceChildren();
  host.append(createCanvas({
    owner: document, file: parseDiagram(window.__source), source: window.__source, selected: picked, selectedEdge: edge, locale: 'ja',
    apply: (make, ids, line) => {
      try { window.__source = applyEdit(window.__source, make()); picked = ids; edge = line; } catch (error) { window.__error = String(error); }
      draw();
    },
    select: (ids, line) => { picked = ids; edge = line; },
    showSource: () => {}, close: () => { window.__closed = true; },
  }).element);
};
window.open_ = source => { window.__source = source; window.__error = undefined; window.__closed = false; picked = []; edge = undefined; draw(); };` : undefined),
  }],
});
await bundle.write({ file: 'out/connect.js', format: 'iife' });
writeFileSync('out/connect.html', '<!doctype html><html lang="ja"><meta charset="utf-8"><body><div id="canvas"></div><script src="connect.js"></script></body></html>');

const browser = await chromium.launch({ executablePath: findChromium(option('--chromium')) });
const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } });
page.on('pageerror', error => { console.log('✗ ページエラー:', error.message); process.exitCode = 1; });
await page.goto(pathToFileURL(resolve('out/connect.html')).href);

const FLOW = ['flow {', '  a [受付]', '  b [確認]', '  c [完了]', '', '  a --> b', '  a --> c', '}', '', 'layout {', '}', ''].join('\n');
const SWIM = ['swim 表 {', '  lane x "甲" {', '    a [受付]', '    b [確認]', '  }', '  lane y "乙" {', '', '    c [完了]', '  }', '', '  a --> b', '}', ''].join('\n');
const source = () => page.evaluate(() => window.__source);
const centre = async id => {
  const box = await page.locator(`.dp-canvas-stage [data-node="${id}"]`).first().boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const press = async (id, dx = 0, dy = 0, back = false) => {
  const at = await centre(id);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 6 });
  if (back) await page.mouse.move(at.x + 2, at.y + 1, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(60);
};
const click = async id => { const at = await centre(id); await page.mouse.click(at.x, at.y); await page.waitForTimeout(60); };
const button = page.locator('.dp-canvas-connect-button');
const on = () => page.locator('.dp-canvas-connecting').count().then(n => n === 1);

for (const [name, text] of [['flow', FLOW], ['swim', SWIM]]) {
  await page.evaluate(s => window.open_(s), text);
  // --- わずかなずれ ---------------------------------------------------------------
  await press('b', 6, 5);
  check(`${name}：クリックが数ピクセルずれても、固定配置にならない`, await source() === text);
  check('　図形は選ばれる', await page.locator('.dp-canvas-outline').count() === 1);
  await press('b', 60, 40, true);
  check(`${name}：動かしかけて元の場所へ戻したら、固定配置にならない`, await source() === text
    && await page.locator('.dp-canvas-stage [data-node][transform]').count() === 0);
  await press('b', 30, 24);
  check(`${name}：はっきりドラッグすれば、その位置に固定される`, /\bb\s+@/.test(await source()) || await source() !== text);
  if (name === 'flow') {
    const pinned = await source();
    await press('b', 6, 5);
    check('　固定済みの図形は、これまでどおり少しずつ動かせる', await source() !== pinned);
  }

  // --- 線を引く -------------------------------------------------------------------
  await page.evaluate(s => window.open_(s), text);
  await button.click();
  check(`${name}：［＋ 線］で、線の元を選ぶ状態になる`, await on() && (await page.textContent('.dp-canvas-connect-badge')).includes('線の元'));
  await press('b', 5, 4);
  check('　1 つ目を押すと橙の枠が付き、つなぎ先を尋ねる', await page.locator('.dp-canvas-connect-from').count() === 1
    && (await page.textContent('.dp-canvas-connect-badge')).includes('つなぎ先'));
  const to = await centre('c');
  await page.mouse.move(to.x, to.y);
  check('　線がポインタについてきて、つなぎ先に枠が付く', await page.locator('.dp-canvas-rubber').count() === 1
    && await page.locator('.dp-canvas-connect-to').count() === 1);
  await page.screenshot({ path: `out/connect-${name}.png` });
  await press('c', 5, 4);
  check('　2 つ目を押すと線が 1 行書かれ、ほかは変わらない', (await source()).replace('\n  b --> c', '') === text, (await source()).split('\n').find(l => l.includes('b -')));
  check('　引き終わるとふつうの操作に戻る', !(await on()));

  await page.evaluate(s => window.open_(s), text);
  const cancels = {
    '背景のクリック': async () => { const box = await page.locator('.dp-canvas-stage svg').boundingBox(); await page.mouse.click(box.x + 2, box.y + 2); },
    'Esc': () => page.keyboard.press('Escape'),
    'ボタンをもう一度': () => button.click(),
  };
  for (const [how, run] of Object.entries(cancels)) {
    await button.click();
    await click('b');
    await run();
    await page.waitForTimeout(60);
    check(`　${how}で取り消せる`, !(await on()) && await source() === text && !(await page.evaluate(() => window.__closed)));
  }
  await button.click();
  const twice = await centre('b');
  await page.mouse.dblclick(twice.x, twice.y);
  await page.waitForTimeout(100);
  check('　1 つ目をダブルクリックしても、自分への線や文字の編集にならない', await on() && await source() === text && await page.locator('.dp-canvas-text').count() === 0);
  await page.waitForTimeout(500);
  await click('b');
  check('　間を置いて同じ図形を押すと、自分への線になる', (await source()).includes('b --> b'));
}

// すでにある線は二重に書かない。メニューの「線を引く」は 1 つ目が選ばれた状態から始まる。
await page.evaluate(s => window.open_(s), FLOW);
await button.click(); await click('a'); await click('b');
check('すでにある線は二重に書かず、わけを言う', await source() === FLOW && await page.evaluate(() => !!window.__error) && !(await on()));
const at = await centre('c');
await page.mouse.click(at.x, at.y, { button: 'right' });
await page.click('.dp-menu button:text-is("線を引く")');
await click('b');
check('右クリックの「線を引く」からも、つなぎ先を押せば引ける', (await source()).includes('c --> b'));
await browser.close();
