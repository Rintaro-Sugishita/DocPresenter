// The grid editor. Each gesture has to land in the .table file as the right
// bytes; a grid that looks right but writes a ragged or wrong file is the
// failure this catches.
import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 880 } });
page.on('pageerror', e => { console.log('✗ ページエラー:', e.message); process.exitCode = 1; });
await page.goto('file://' + process.cwd() + '/out/editor.html?lang=ja');
await page.waitForTimeout(400);

const check = (name, ok, detail = '') => {
  console.log(`${ok ? '○' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};
// 用語集のシートを開き、表のグリッドを出す
const openGrid = async () => {
  await page.click('.dp-tab:has-text("用語")');
  await page.waitForTimeout(250);
  await page.click('.dp-sheet:not([hidden]) .dp-figure-body');
  await page.waitForTimeout(300);
};
const cell = (row, column) => `.dp-grid-table [data-row="${row}"][data-column="${column}"]`;
const status = () => page.textContent('#status');
/** 行・列の操作は右クリックのメニューに移った。 */
const viaMenu = async (label, at) => {
  await page.click(at, { button: 'right' });
  await page.waitForSelector('.dp-menu button');
  await page.click(`.dp-menu button:text("${label}")`);
  await page.waitForSelector('.dp-grid-table');
  await page.waitForTimeout(300);
};


await openGrid();
check('表をクリックするとグリッドが出る（ソースではない）',
  await page.isVisible('.dp-grid-table') && !(await page.isVisible('.dp-block-source')));
check('見出しも編集対象として並ぶ', (await page.textContent(cell(-1, 0))).trim() === '用語');

// 行の追加と削除
const rowsNow = () => page.$$eval('.dp-grid-table tbody tr', rs => rs.length);
const before = await rowsNow();
await viaMenu('行を下に追加', cell(0, 0));
check('行を足せる', (await rowsNow()) === before + 1, `${before} → ${await rowsNow()}`);
await viaMenu('行を削除', cell(0, 0));
check('行を消せる', (await rowsNow()) === before);

// 列の追加
const colsNow = () => page.$$eval('.dp-grid-table thead th', hs => hs.length);
const cols = await colsNow();
await viaMenu('列を右に追加', cell(0, 0));
check('列を足すと全行に入る', (await colsNow()) === cols + 1, `${cols} → ${await colsNow()}`);
await viaMenu('列を削除', cell(0, 1));
check('列を消せる', (await colsNow()) === cols);

// セル編集: 打ち始めると置き換わる
await page.click(cell(0, 1));
await page.waitForTimeout(120);
await page.keyboard.type('認可に使う短命の資格情報');
await page.keyboard.press('Enter');
await page.waitForTimeout(350);
check('打ち始めると中身が置き換わる',
  (await page.textContent(cell(0, 1))).includes('認可に使う短命'), await page.textContent(cell(0, 1)));
check('書き戻し先は .table のファイル',
  (await status()).includes('.table') && (await status()).includes('セルを編集'), await status());
check('Enter で下のセルへ進む',
  await page.getAttribute(cell(1, 1), 'class').then(c => c.includes('dp-grid-at')));

// 矢印で移動、F2 で編集
await page.keyboard.press('ArrowUp');
await page.waitForTimeout(200);
check('矢印で移動する',
  await page.getAttribute(cell(0, 1), 'class').then(c => c.includes('dp-grid-at')));

// 寄せ — 「対象」に従う。列を選べば区切り行に書かれ、列全体に効く。
await page.click(cell(0, 1));
await page.waitForTimeout(120);
await page.selectOption('.dp-grid-target', 'column');
await page.waitForTimeout(120);
await page.click('.dp-grid-bar button[title*="右寄せ"]');
await page.waitForSelector('.dp-grid-table');
await page.waitForTimeout(350);
check('列を対象にした寄せは列全体に効く',
  await page.getAttribute(cell(0, 1), 'class').then(c => c.includes('dp-align-right'))
  && await page.getAttribute(cell(1, 1), 'class').then(c => c.includes('dp-align-right')));

// 整形は明示したときだけ
await page.click('.dp-grid-bar button[title*="桁を揃える"]');
await page.waitForTimeout(350);
check('整形は独立した操作として出る', (await status()).includes('表を整形'), await status());

// ソースへの逃げ道
await page.click('.dp-grid-bar button[title*="ソースを直接"]');
await page.waitForTimeout(300);
const source = await page.$eval('.dp-block-source', el => el.value);
check('ソースにも切り替えられる', source.includes('|'));
// 桁は表示幅で揃う。和文は 2 桁なので JS の文字数では揃わない。
const width = text => [...text].reduce((w, c) =>
  w + (/[\u3000-\u9FFF\uFF00-\uFF60]/.test(c) ? 2 : 1), 0);
const gridRows = source.split('\n').filter(l => l.startsWith('|'));
check('整形した結果が桁の揃ったソースになっている',
  gridRows.every(l => width(l) === width(gridRows[0])),
  gridRows.map(width).join(' / '));
check('編集した値がファイルに入っている', source.includes('認可に使う短命の資格情報'));
check('グリッド以外の節は残っている', source.includes('style {') && source.includes('range {'));

await page.keyboard.press('Escape');
await page.waitForTimeout(200);
await openGrid();
await page.screenshot({ path: 'out/grid.png' });

// 狭い画面でも、表の編集のボタンは全部見えて押せる。エディタが長いタブバーに
// 押し広げられると、用紙ごと横にはみ出して端のボタンが画面の外に出る。
for (const width of [520, 360]) {
  const narrow = await browser.newPage({ viewport: { width, height: 800 } });
  await narrow.goto('file://' + process.cwd() + '/out/editor.html?lang=ja');
  await narrow.waitForTimeout(500);
  await narrow.click('.dp-tab:has-text("用語")');
  await narrow.waitForTimeout(250);
  const figure = narrow.locator('.dp-sheet:not([hidden]) .dp-figure').first();
  await figure.locator('.dp-figure-body').click();
  await narrow.waitForSelector('.dp-grid-table');
  await figure.hover({ position: { x: 5, y: 5 } });
  await narrow.waitForTimeout(200);
  const unseen = await narrow.evaluate(() => [...document.querySelectorAll(
    '.dp-sheet:not([hidden]) .dp-grid-bar :is(button, select), .dp-sheet:not([hidden]) .dp-figure:has(.dp-grid) .dp-figure-tools button, .dp-tabbar-toggle')]
    .filter(node => {
      const box = node.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return !(box.width > 0 && box.left >= 0 && box.right <= innerWidth && (hit === node || node.contains(hit)));
    }).map(node => (node.textContent || node.title).trim()));
  check(`幅 ${width}px でも表の編集のボタンが全部見えて押せる`, unseen.length === 0, unseen.join(' / '));
  await narrow.close();
}
await browser.close();
