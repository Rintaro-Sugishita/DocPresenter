// Adding, renaming and deleting shapes. These are edits to the semantics
// layer — the layer a person would otherwise type — so what matters is that
// the line written is the line they would have written, and that deleting one
// shape does not leave the file pointing at something that is gone.
import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', e => { console.log('✗ ページエラー:', e.message); process.exitCode = 1; });
await page.goto('file://' + process.cwd() + '/out/editor.html?lang=ja');
await page.waitForTimeout(400);

const check = (name, ok, detail = '') => {
  console.log(`${ok ? '○' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};
const status = () => page.textContent('#status');
const node = id => `.dp-canvas-stage [data-node="${id}"]`;

let openFigure;
const reopen = async () => {
  const where = openFigure === undefined
    ? '.dp-sheet:not([hidden]) .dp-figure-body'
    : `.dp-sheet:not([hidden]) .dp-figure[data-path$="${openFigure}"] .dp-figure-body`;
  await page.locator(where).first().click();
  await page.waitForTimeout(300);
};
// 図はファイル名で指す。番号で指すと、標本に 1 枚足しただけで全部ずれる。
const openSheet = async (index, figure = undefined) => {
  await page.click(`.dp-tab[data-index="${index}"]`);
  await page.waitForTimeout(250);
  openFigure = figure;
  await reopen();
};
const source = async () => {
  await page.click('.dp-sheet:not([hidden]) .dp-canvas-bar button:text("ソース")');
  await page.waitForSelector('.dp-block-source');
  const text = await page.$eval('.dp-block-source', el => el.value);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  await reopen();
  return text;
};
const item = label => `.dp-menu button:text-is("${label}")`;

// --- 追加（自動配置の図。ピンは書かれない）--------------------------------
await openSheet(4);
const shapes = () => page.$$eval('.dp-canvas-stage [data-node]', ns => ns.length);
const before = await shapes();
await page.click('.dp-sheet:not([hidden]) .dp-canvas-bar button:text("＋ 図形")');
await page.waitForSelector('.dp-menu button');
check('図形の見本が並ぶ', (await page.$$('.dp-menu button')).length === 13,
  String((await page.$$('.dp-menu button')).length));
await page.click(item('ひし形'));
await page.waitForTimeout(400);
check('図形が増える', (await shapes()) === before + 1, `${before} → ${await shapes()}`);
check('1 回の操作としてソースに書かれる',
  (await status()).includes('図形を追加') && (await status()).includes('.dgm'), await status());
check('足した図形がそのまま選ばれている',
  (await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where')).startsWith('branch1'),
  await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where'));

const added = await source();
check('意味のセクションに 1 行だけ足される', added.includes('  branch1 {図形}'),
  added.split('\n').find(l => l.includes('branch1')));
check('自動配置の図にピンは書かれない', !added.includes('branch1 @'),
  added.slice(added.indexOf('layout {')).split('\n').slice(0, 3).join(' / '));

// --- 文字を変える --------------------------------------------------------
await page.dblclick(node('branch1'));
await page.waitForSelector('.dp-canvas-text');
await page.fill('.dp-canvas-text', '判定する');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(400);
check('ダブルクリックで文字を書き換えられる',
  (await page.textContent(node('branch1'))).includes('判定する'),
  await page.textContent(node('branch1')));
const named = await source();
check('書き換わるのは同じ 1 行', named.includes('  branch1 {判定する}'),
  named.split('\n').find(l => l.includes('branch1')));

// Enter は改行。ファイルには \n と書かれ、開き直すと行に戻る
await page.dblclick(node('branch1'));
await page.waitForSelector('.dp-canvas-text');
await page.fill('.dp-canvas-text', '判定');
await page.keyboard.press('End');
await page.keyboard.press('Enter');
await page.keyboard.type('する');
check('Enter では確定せず改行する', await page.isVisible('.dp-canvas-text'));
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(400);
check('改行は \\n と書かれる', (await source()).includes('  branch1 {判定\\nする}'),
  (await source()).split('\n').find(l => l.includes('branch1')));
await page.dblclick(node('branch1'));
await page.waitForSelector('.dp-canvas-text');
check('開き直すと改行に戻る', (await page.inputValue('.dp-canvas-text')) === '判定\nする',
  JSON.stringify(await page.inputValue('.dp-canvas-text')));
await page.fill('.dp-canvas-text', '判定する');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(400);

// 書式バーは表のセルと同じものが、図形の上に浮いて出る
await page.dblclick(node('branch1'));
await page.waitForSelector('.dp-canvas-text');
await page.waitForTimeout(150);
check('文字を編集すると書式バーが浮く', await page.isVisible('.dp-canvas-format'));
const barAt = await page.locator('.dp-canvas-format').boundingBox();
const textAt = await page.locator('.dp-canvas-text').boundingBox();
// 上に出す。図形が描画の上端に寄っていて上に場所が無ければ、下に出す。
check('バーは編集中の図形のそば',
  Math.abs(barAt.y + barAt.height - textAt.y) < 12 || Math.abs(barAt.y - (textAt.y + textAt.height)) < 12,
  `バー ${Math.round(barAt.y)}〜${Math.round(barAt.y + barAt.height)} / 文字 ${Math.round(textAt.y)}〜${Math.round(textAt.y + textAt.height)}`);

await page.fill('.dp-canvas-text', '判定する');
await page.$eval('.dp-canvas-text', el => el.setSelectionRange(0, 2));
await page.dispatchEvent('.dp-canvas-text', 'select');
await page.waitForTimeout(150);
await page.click('.dp-canvas-format .dp-format-bold');
await page.waitForTimeout(150);
check('選んだところに太字が付く', (await page.inputValue('.dp-canvas-text')) === '**判定**する',
  await page.inputValue('.dp-canvas-text'));
check('付いている書式は点灯する',
  await page.getAttribute('.dp-canvas-format .dp-format-bold', 'aria-pressed') === 'true');
await page.click('.dp-canvas-format .dp-format-swatch[title*="赤"]');
await page.waitForTimeout(150);
check('色も同じバーから付く',
  (await page.inputValue('.dp-canvas-text')).includes('{color=#ff0000}'),
  await page.inputValue('.dp-canvas-text'));
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
check('閉じるとバーも消える', !(await page.isVisible('.dp-canvas-format')));
check('Escape なので文字は元のまま',
  (await page.textContent(node('branch1'))).includes('判定する'),
  await page.textContent(node('branch1')));

// 図形の文字は本文と同じ md 記法が効く
await page.dblclick(node('branch1'));
await page.waitForSelector('.dp-canvas-text');
await page.fill('.dp-canvas-text', '**必須** か [任意]{color=#1f7a1f}');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(400);
check('図形の文字にも md 記法が効く',
  (await page.innerHTML(node('branch1'))).includes('font-weight="600"')
  && (await page.innerHTML(node('branch1'))).includes('fill="#1f7a1f"'));
check('印そのものは出ない',
  !(await page.textContent(node('branch1'))).includes('**'),
  await page.textContent(node('branch1')));
await page.dblclick(node('branch1'));
await page.waitForSelector('.dp-canvas-text');
check('開けばもとの記法が出る',
  (await page.inputValue('.dp-canvas-text')).includes('**必須**'),
  await page.inputValue('.dp-canvas-text'));
await page.fill('.dp-canvas-text', '判定する');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(400);

// --- 線を引く ------------------------------------------------------------
await page.click(node('branch1'), { button: 'right' });
await page.waitForSelector('.dp-menu button');
await page.click(item('線を引く'));
await page.waitForTimeout(200);
check('引き先を選ぶ状態になる',
  (await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-connect-badge')).includes('つなぎ先'),
  await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-connect-badge'));
await page.click(node('revoked'));
await page.waitForTimeout(400);
const linked = await source();
check('線が 1 行として書かれる', linked.includes('  branch1 --> revoked'),
  linked.split('\n').find(l => l.includes('branch1 -->')));
check('線が描かれる', (await page.$$('.dp-canvas-stage [data-edge="branch1->revoked"]')).length > 0);

// --- 種類を変える --------------------------------------------------------
await page.click(node('branch1'), { button: 'right' });
await page.waitForSelector('.dp-menu button');
await page.click(item('図形の種類を変える'));
await page.click(item('楕円'));
await page.waitForTimeout(400);
const reshaped = await source();
check('種類は同じ行の括弧を書き換える', reshaped.includes('  branch1 ((判定する))'),
  reshaped.split('\n').find(l => l.includes('branch1 (')));
check('描画も楕円になる', (await page.$$(node('branch1') + ' ellipse')).length === 1);

// --- 削除（線も一緒に消える。消える前に言う）------------------------------
await page.click(node('branch1'), { button: 'right' });
await page.waitForSelector('.dp-menu button');
const labels = await page.$$eval('.dp-menu button', ns => ns.map(n => n.textContent));
check('消える線の数を先に言う', labels.some(l => l === '削除（線 1 本も消える）'),
  labels.filter(l => l.startsWith('削除')).join(' / '));
await page.click(item('削除（線 1 本も消える）'));
await page.waitForTimeout(400);
check('図形が消える', (await shapes()) === before, `${before} → ${await shapes()}`);
const removed = await source();
check('線の行も消える', !removed.includes('branch1'), removed.split('\n').filter(l => l.includes('branch1')).join(' / '));
check('もとからあった行は無傷', removed.includes('  active  [有効]')
  && removed.includes('  active  --> expired  "24 時間経過"'));

// --- 自由配置の図では、置いた場所にピンが書かれる --------------------------
await openSheet(3, 'login-screen.dgm');
await page.click('.dp-sheet:not([hidden]) .dp-canvas-bar button:text("＋ 図形")');
await page.waitForSelector('.dp-menu button');
await page.click(item('四角'));
await page.waitForTimeout(400);
const free = await source();
check('自由配置では図形とピンが一度に入る',
  free.includes('  box1 [図形]') && /box1 +@ \(\d+, \d+\)/.test(free),
  free.split('\n').filter(l => l.includes('box1')).join(' / '));
check('置き場所は図の外（既にある図形の上に重ねない）',
  Number(/box1 +@ \(\d+, (\d+)\)/.exec(free)[1]) > 300,
  /box1 +@ \(\d+, (\d+)\)/.exec(free)[0]);

// 消せば元に戻る
await page.click(node('box1'), { button: 'right' });
await page.waitForSelector('.dp-menu button');
await page.click(item('削除'));
await page.waitForTimeout(400);
const back = await source();
check('削除すれば図形の行もピンの行も消える', !back.includes('box1'),
  back.split('\n').filter(l => l.includes('box1')).join(' / '));
check('ほかのピンは 1 文字も動かない', back.includes('  frame @ ( 40,  20) 380x392'),
  back.split('\n').find(l => l.includes('frame @')));

await page.screenshot({ path: 'out/canvas-shapes.png' });


// --- 線を選ぶ・消す・つなぎ替える -----------------------------------------
await openSheet(4);
// 線は「近さ」で拾う。描かれている線の中ほどを押す。
const pressLine = async (from, to) => {
  const at = await page.$eval('.dp-canvas-stage svg', (svg, key) => {
    // 流れ図の線は角を丸めた path、自由配置の線は polyline。どちらも線の長さの真ん中を取る。
    const line = svg.querySelector(`[data-edge="${key}"] :is(polyline, .dp-edge-line)`);
    const found = line.getPointAtLength(line.getTotalLength() / 2);
    const box = svg.getBoundingClientRect();
    const view = svg.viewBox.baseVal;
    const scale = box.width / view.width;
    return { x: box.left + (found.x - view.x) * scale, y: box.top + (found.y - view.y) * scale };
  }, `${from}->${to}`);
  await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(250);
};
await pressLine('active', 'expired');
check('線をクリックすると線が選ばれる',
  (await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where')).includes('active → expired'),
  await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where'));
check('両端に掴む点が出る', (await page.$$('.dp-canvas-end')).length === 2,
  String((await page.$$('.dp-canvas-end')).length));

// つなぎ替え先として、まだどの線も繋がっていない図形を 1 つ足す
await page.click('.dp-sheet:not([hidden]) .dp-canvas-bar button:text("＋ 図形")');
await page.waitForSelector('.dp-menu button');
await page.click(item('四角'));
await page.waitForTimeout(400);
await pressLine('active', 'expired');

// つなぎ替え: 終端を別の図形へ
const factor = await page.$eval('.dp-canvas-stage svg', svg =>
  svg.getBoundingClientRect().width / svg.viewBox.baseVal.width);
const endAt = await page.locator('.dp-canvas-end[data-end="to"]').boundingBox();
const onto = await page.locator(node('box1')).boundingBox();
await page.mouse.move(endAt.x + endAt.width / 2, endAt.y + endAt.height / 2);
await page.mouse.down();
await page.mouse.move(onto.x + onto.width / 2, onto.y + onto.height / 2, { steps: 10 });
await page.mouse.up();
await page.waitForTimeout(400);
const rewired = await source();
check('線のつなぎ替えは同じ 1 行の書き換え',
  rewired.includes('  active  --> box1  "24 時間経過"'),
  rewired.split('\n').find(l => l.includes('active  -->')));
check('ラベルも線種もそのまま', !rewired.includes('active  --> expired'));
void factor;

// 消す
await pressLine('active', 'box1');
check('つなぎ替えた線をもう一度選べる',
  (await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where')).includes('active → box1'),
  await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where'));
await page.keyboard.press('Delete');
await page.waitForTimeout(400);
const cut = await source();
check('Delete で線が消える', !cut.includes('active  --> box1'),
  cut.split('\n').filter(l => l.includes('active  -->')).join(' / '));
check('図形は残っている', cut.includes('  active  [有効]') && cut.includes('  revoked [失効]'));

// --- 線を折る -------------------------------------------------------------
await openSheet(2);
const linePoint = async (key, t = 0.5) => page.$eval('.dp-canvas-stage svg', (svg, [name, at]) => {
  const g = svg.querySelector(`[data-edge="${name}"] polyline`);
  const pts = g.getAttribute('points').split(' ').map(p => p.split(',').map(Number));
  const lengths = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const want = lengths.reduce((a, b) => a + b, 0) * at;
  let walked = 0;
  let found = pts[0];
  for (let i = 0; i < lengths.length; i++) {
    if (walked + lengths[i] >= want) {
      const k = (want - walked) / (lengths[i] || 1);
      found = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k];
      break;
    }
    walked += lengths[i];
  }
  const box = svg.getBoundingClientRect();
  const scale = box.width / svg.viewBox.baseVal.width;
  return { x: box.left + found[0] * scale, y: box.top + found[1] * scale, scale };
}, [key, t]);

let mid = await linePoint('browser->web');
await page.mouse.click(mid.x, mid.y);
await page.waitForTimeout(250);
check('線を選んでも、まだ折れていない', (await page.$$('.dp-canvas-bend')).length === 0);
check('曲げられることが目印で分かる', (await page.$$('.dp-canvas-bend-new')).length === 1,
  String((await page.$$('.dp-canvas-bend-new')).length));
check('何をすればよいかが出る',
  (await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-hint')).includes('ドラッグすると曲がる'),
  await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-hint'));

// 選んだあとにもう一度引くと折れる
await page.mouse.move(mid.x, mid.y);
await page.mouse.down();
await page.mouse.move(mid.x, mid.y + 60 * mid.scale, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(400);
check('線をドラッグすると折れ点ができる', (await page.$$('.dp-canvas-bend')).length === 1,
  String((await page.$$('.dp-canvas-bend')).length));
const bent = await source();
check('折れ点は layout に 1 行', /browser -> web @ \(\d+, \d+\)/.test(bent),
  bent.split('\n').find(l => l.includes('-> web @')));
check('意味のセクションは触られていない', bent.includes('  browser -> web   "HTTPS"'));

// ソースを見ると選択は解ける。もう一度線を選び直す。
mid = await linePoint('browser->web', 0.25);
await page.mouse.click(mid.x, mid.y);
await page.waitForTimeout(250);
check('折れた線も選び直せる', (await page.$$('.dp-canvas-bend')).length === 1,
  await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where'));

// 直角に吸着する（browser の中心 x に寄せる）
const corner = await page.locator('.dp-canvas-bend').boundingBox();
const shapeBox = await page.locator(node('browser')).boundingBox();
await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
await page.mouse.down();
await page.mouse.move(shapeBox.x + shapeBox.width / 2 + 2, corner.y + corner.height / 2, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(400);
const squared = await source();
const bendX = Number(/browser -> web @ \((\d+),/.exec(squared)[1]);
const browserPin = /browser @ \( *(\d+), *(\d+)\)/.exec(squared);
check('角は隣の点と直角に吸着する',
  bendX === Number(browserPin[1]) + 70, `折れ点 ${bendX} / 図形の中心 ${Number(browserPin[1]) + 70}`);

// まっすぐに戻す: 折れ点を線の上に落とす
mid = await linePoint('browser->web', 0.25);
await page.mouse.click(mid.x, mid.y);
await page.waitForTimeout(250);
// 折れ点はダブルクリックでも消える（線の上に戻すより確実）
mid = await linePoint('browser->web', 0.25);
await page.mouse.click(mid.x, mid.y);
await page.waitForTimeout(250);
const cornerAt = await page.locator('.dp-canvas-bend').boundingBox();
await page.mouse.dblclick(cornerAt.x + cornerAt.width / 2, cornerAt.y + cornerAt.height / 2);
await page.waitForTimeout(400);
check('折れ点はダブルクリックで消える', (await page.$$('.dp-canvas-bend')).length === 0,
  String((await page.$$('.dp-canvas-bend')).length));
const straightened = await source();
check('行ごと消える', !straightened.includes('-> web @'),
  straightened.split('\n').filter(l => l.includes('-> web')).join(' / '));

// 折れ点を 2 つ作り、線のメニューから一度にまっすぐへ戻す
mid = await linePoint('browser->web');
await page.mouse.click(mid.x, mid.y);
await page.waitForTimeout(250);
for (const [at, dy] of [[0.3, 50], [0.7, -50]]) {
  const spot = await linePoint('browser->web', at);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x, spot.y + dy * spot.scale, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(350);
}
check('折れ点は 2 つになる', (await page.$$('.dp-canvas-bend')).length === 2,
  String((await page.$$('.dp-canvas-bend')).length));
await page.click('.dp-canvas-bend', { button: 'right' });
await page.waitForSelector('.dp-menu button');
await page.click(item('まっすぐに戻す（折れ点を全部消す）'));
await page.waitForTimeout(400);
check('一度に全部消せる', (await page.$$('.dp-canvas-bend')).length === 0,
  String((await page.$$('.dp-canvas-bend')).length));
const flat = await source();
check('layout から折れ点の行が消える', !flat.includes('-> web @'),
  flat.split('\n').filter(l => l.includes('-> web')).join(' / '));

// もう一度折って、線の上に落とす道も残っていることを確かめる
mid = await linePoint('browser->web');
await page.mouse.click(mid.x, mid.y);
await page.waitForTimeout(250);
await page.mouse.move(mid.x, mid.y);
await page.mouse.down();
await page.mouse.move(mid.x, mid.y + 60 * mid.scale, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(400);

// まっすぐな線は 2 つの図形の中心を結ぶ。その真ん中に落とす。
const centres = await Promise.all([node('browser'), node('web')].map(async selector => {
  const box = await page.locator(selector).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}));
const ends = {
  x: (centres[0].x + centres[1].x) / 2,
  y: (centres[0].y + centres[1].y) / 2,
};
const corner2 = await page.locator('.dp-canvas-bend').boundingBox();
await page.mouse.move(corner2.x + corner2.width / 2, corner2.y + corner2.height / 2);
await page.mouse.down();
await page.mouse.move(ends.x, ends.y, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(400);
const straight = await source();
check('線の上に戻すと折れ点は消える', !straight.includes('-> web @'),
  straight.split('\n').filter(l => l.includes('-> web')).join(' / '));
check('折れ点の目印も消える', (await page.$$('.dp-canvas-bend')).length === 0);

// --- 部品（図形とは別の一覧）---------------------------------------------
await openSheet(4);
await page.click('.dp-sheet:not([hidden]) .dp-canvas-bar button:text("＋ 部品")');
await page.waitForSelector('.dp-menu button');
// 絵は区分ごとの小窓に入っている。上の段に並ぶのは区分だけで、図形は無い。
const kinds = await page.$$eval('.dp-menu button', ns => ns.map(n => n.textContent));
check('部品は別の一覧になっている', kinds.includes('ネットワーク') && !kinds.includes('四角'),
  kinds.join(' / '));
await page.hover('.dp-menu:not(.dp-menu-sub) button:text("ネットワーク")');
await page.waitForSelector('.dp-menu-sub button');
const parts = await page.$$eval('.dp-menu-sub button', ns => ns.map(n => n.textContent));
check('区分を開くと部品が出る', parts.includes('ルータ') && !parts.includes('四角'),
  parts.slice(0, 4).join(' / '));
check('部品も絵で選ぶ', (await page.$$('.dp-menu-sub button svg')).length === parts.length,
  `${(await page.$$('.dp-menu-sub button svg')).length} / ${parts.length}`);

await page.click(`.dp-menu-sub button:text-is("ルータ")`);
await page.waitForTimeout(500);
check('1 回の操作として書かれる', (await status()).includes('部品を追加'), await status());
check('絵が描かれる', (await page.$$('.dp-canvas-stage .dp-part-art')).length === 1,
  String((await page.$$('.dp-canvas-stage .dp-part-art')).length));
check('名前は絵の下に出る',
  (await page.textContent(node('part1'))).includes('ルータ'),
  await page.textContent(node('part1')));

const withPart = await source();
check('意味は意味層、絵はスタイル層', withPart.includes('  part1 "ルータ"')
  && withPart.includes('part1 { icon: net/router }'),
  withPart.split('\n').filter(l => l.includes('part1')).join(' / '));

// --- 単独の線 -------------------------------------------------------------
//
// 線は 2 つの図形を結ぶものだけではない。画面を仕切る罫線、何かを指す矢印は
// どちらも「繋いで」いないので、接続では書けない。見たいのは、置けること・
// 平らなままでいられること・太さと矢印を GUI から変えられることである。
await openSheet(3, 'login-screen.dgm');
await page.click('.dp-sheet:not([hidden]) .dp-canvas-bar button:text("＋ 図形")');
await page.waitForSelector('.dp-menu button');
check('図形の一覧に線がある', (await page.$$(item('線'))).length === 1);
await page.click(item('線'));
await page.waitForTimeout(400);
const drawnLine = await source();
check('線は二重線として書かれる', /^ +rule1 --$/m.test(drawnLine),
  drawnLine.split('\n').filter(l => l.includes('rule1')).join(' / '));
check('文字の入る括弧は書かれない', !/rule1 *\[/.test(added));
check('塗らずに描く（中身の無い図形）',
  await page.$eval(node('rule1') + ' path', el => getComputedStyle(el).fill) === 'none');
// 線は「近さ」で拾う。当たり判定の透明な帯を重ねると、その帯が横切っている
// 図形へのクリックまで奪うからである（接続線と同じ判断）。だから確かめ方も
// 「要素を指定して押す」のではなく、線の上にポインタを置いて押す。
const pressShape = async (id, options = {}) => {
  const at = await page.$eval(node(id), el => {
    const box = el.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  await page.mouse.click(at.x, at.y, options);
  await page.waitForTimeout(250);
};

// 選び直す：細い線でも掴める、という確認でもある
await pressShape('rule1');
check('線を押すと選べる',
  (await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where')).startsWith('rule1'),
  await page.textContent('.dp-sheet:not([hidden]) .dp-canvas-where'));
check('線のときだけ、線の見た目の列が出る',
  await page.isVisible('.dp-sheet:not([hidden]) .dp-canvas-liners'));

await page.click('.dp-canvas-liners button[title="終点に矢印"]');
await page.waitForTimeout(400);
check('矢印を付けるとスタイル層に書かれる',
  /rule1 \{ arrow: end \}/.test(await source()),
  (/rule1 \{[^}]*\}/.exec(await source()) ?? [''])[0]);
check('矢じりが描かれる', (await page.$$(node('rule1') + ' .dp-arrow')).length === 1);

await pressShape('rule1');
await page.click('.dp-canvas-liners button[title="太い線"]');
await page.waitForTimeout(400);
check('太さもスタイル層に書かれる', /rule1 \{ arrow: end, weight: 4 \}/.test(await source()),
  (/rule1 \{[^}]*\}/.exec(await source()) ?? [''])[0]);
check('太さは描画にも効く',
  await page.$eval(node('rule1') + ' path:not(.dp-canvas-grab)',
    el => getComputedStyle(el).strokeWidth) === '4px');

// いま効いている側が印になっている
await pressShape('rule1');
check('いまの状態が印されている',
  await page.getAttribute('.dp-canvas-liners button[title="太い線"]', 'class')
    === 'dp-canvas-icon dp-canvas-on',
  await page.getAttribute('.dp-canvas-liners button[title="太い線"]', 'class'));

await page.click('.dp-canvas-liners button[title="矢印なし"]');
await page.waitForTimeout(400);
const noArrow = await source();
check('矢印を外すと宣言ごと消える', /rule1 \{ weight: 4 \}/.test(noArrow),
  (/rule1 \{[^}]*\}/.exec(noArrow) ?? [''])[0]);
check('矢じりも消える', (await page.$$(node('rule1') + ' .dp-arrow')).length === 0);

// 平らなまま伸ばせる。ほかの図形には 16 の下限があるので、線にも効いていたら
// 水平線が引けない。
await pressShape('rule1');
const grip = await page.locator('.dp-canvas-handle').boundingBox();
await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
await page.mouse.down();
await page.mouse.move(grip.x + 120, grip.y + grip.height / 2, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(400);
const stretched = await source();
const size = /rule1 +@ \(\d+, \d+\) +(\d+)x(\d+)/.exec(stretched);
check('引き伸ばしても平らなまま', size !== null && Number(size[2]) === 0,
  (/rule1 +@[^\n]*/.exec(stretched) ?? [''])[0]);
check('長さは伸びている', size !== null && Number(size[1]) > 150, size?.[0]);

// 文字は持たない
await pressShape('rule1', { button: 'right' });
await page.waitForSelector('.dp-menu button');
check('線に文字は書けない',
  await page.isDisabled('.dp-menu button:text-is("文字を変える")'));
await page.keyboard.press('Escape');

await browser.close();
