// Coming back to a sheet shows the part it was left at.
//
// Usage: node tools/check-sheet-scroll.mjs [--chromium <path>]   (after node tools/build-editor-demo.mjs)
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

const browser = await chromium.launch({ executablePath: findChromium(option('--chromium')) });
const page = await browser.newPage({ viewport: { width: 1280, height: 400 } });
page.on('pageerror', e => { console.log('✗ ページエラー:', e.message); process.exitCode = 1; });
await page.goto('file:///' + process.cwd().split('\\').join('/') + '/out/editor.html?lang=ja');
await page.waitForTimeout(500);

const top = () => page.locator('.dp-editor-pane').evaluate(node => node.scrollTop);
const scroll = async y => {
  await page.locator('.dp-editor-pane').evaluate((node, to) => { node.scrollTop = to; }, y);
  await page.waitForTimeout(150);
};
const tab = async index => {
  await page.click(`.dp-tab[data-index="${index}"]`);
  await page.waitForTimeout(150);
};

// Two sheets longer than the window.
const long = [];
const count = await page.locator('.dp-tab').count();
for (let i = 1; i <= count && long.length < 2; i++) {
  await tab(i);
  const room = await page.locator('.dp-editor-pane').evaluate(node => node.scrollHeight - node.clientHeight);
  if (room > 200) long.push(i);
}
const [a, b] = long;
check('長いシートが 2 枚ある', b !== undefined, long.join(', '));

await tab(a);
await scroll(150);
await tab(b);
check('初めて開くシートは先頭から', await top() === 0, String(await top()));
await scroll(90);
await tab(a);
check('戻ったシートは、離れたときの位置', Math.abs(await top() - 150) < 2, String(await top()));
await tab(b);
check('　もう一方も、それぞれの位置', Math.abs(await top() - 90) < 2, String(await top()));
await tab(b);
check('表示中のタブを押すと先頭へ', await top() === 0, String(await top()));

await browser.close();
