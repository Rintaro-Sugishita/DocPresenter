// A connection is picked wherever it can be seen: along the whole of its line,
// at its arrow and on its label, whatever was picked before the press. The
// real canvas is drawn from the sample drawings, and a press is made every few
// pixels along every line.
//
// Usage: node tools/check-line-pick.mjs [--chromium <path>]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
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

const FILES = [
  'sample/docs/auth-design/login-flow.dgm', 'sample/docs/order-slides/order-flow.dgm',
  'sample/shared/expense-flow.dgm', 'sample/shared/inquiry-flow.dgm',
];
const sources = Object.fromEntries(FILES.map(path => [path, readFileSync(path, 'utf8').replace(/\r\n/g, '\n')]));

mkdirSync('out', { recursive: true });
const ENTRY = 'virtual:line-pick';
const bundle = await rolldown({
  input: ENTRY,
  plugins: [{
    name: 'entry',
    resolveId: id => (id === ENTRY ? id : id === '@docpresenter/base' ? resolve('packages/base/dist/index.js')
      : id === '@docpresenter/diagram' ? resolve('packages/diagram/dist/index.js') : undefined),
    load: id => (id === ENTRY ? `
import { BASE_STYLE } from '@docpresenter/base';
import { createCanvas, DIAGRAM_STYLE, parseDiagram } from '@docpresenter/diagram';
const style = document.createElement('style');
style.textContent = [BASE_STYLE, DIAGRAM_STYLE].join('\\n');
document.head.append(style);
window.open_ = (source, selected = [], edge) => {
  const host = document.getElementById('canvas');
  window.__edge = edge; window.__picked = selected;
  host.replaceChildren();
  const canvas = createCanvas({
    owner: document, file: parseDiagram(source), source, selected, selectedEdge: edge, locale: 'ja',
    apply: () => {}, showSource: () => {}, close: () => {},
    select: (ids, line) => { window.__picked = ids; window.__edge = line; },
  });
  host.append(canvas.element ?? canvas);
};` : undefined),
  }],
});
await bundle.write({ file: 'out/line-pick.js', format: 'iife' });
writeFileSync('out/line-pick.html', '<!doctype html><html lang="ja"><meta charset="utf-8"><body><div id="canvas"></div><script src="line-pick.js"></script></body></html>');

const browser = await chromium.launch({ executablePath: findChromium(option('--chromium')) });
const open = async () => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 2400 } });
  page.on('pageerror', error => { console.log('✗ ページエラー:', error.message); process.exitCode = 1; });
  await page.goto(pathToFileURL(resolve('out/line-pick.html')).href);
  return page;
};

/** Presses along every line (and on every label) and says which presses picked something else. */
const sweep = (page, source, before) => page.evaluate(([source, before]) => {
  const STEP = 6;
  window.open_(source);
  const edges = [...new Set([...document.querySelectorAll('.dp-canvas-stage [data-edge]')].map(n => n.dataset.edge))];
  const lines = name => [...document.querySelectorAll('.dp-canvas-stage [data-edge]')].filter(n => n.dataset.edge === name);
  // Where the lines run is read once, from the drawing's corner; the drawing itself may move as the bar above it grows.
  const corner = () => document.querySelector('.dp-canvas-stage svg').getBoundingClientRect();
  const paths = new Map(edges.map(name => {
    const line = lines(name).map(n => n.querySelector('polyline, .dp-edge-line')).find(Boolean);
    const m = line.getScreenCTM();
    const from = corner();
    const out = [];
    for (let at = 0, end = line.getTotalLength(); at <= end; at += STEP) {
      const p = line.getPointAtLength(at);
      out.push({ x: p.x * m.a + m.e - from.x, y: p.y * m.d + m.f - from.y });
    }
    return [name, out];
  }));
  const along = name => { const c = corner(); return paths.get(name).map(p => ({ x: p.x + c.x, y: p.y + c.y })); };
  const near = (a, points) => points.some(p => Math.hypot(p.x - a.x, p.y - a.y) < 8);
  const misses = [];
  let presses = 0;
  const press = (at, want, where) => {
    presses++;
    const target = document.elementFromPoint(at.x, at.y);
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 1, clientX: at.x, clientY: at.y }));
    fire('pointerup', target, at);
    if (!want.includes(window.__edge)) {
      misses.push({ want: want[0], where, got: window.__edge ?? window.__picked.join(','), on: target.closest('[data-node]')?.dataset.node ?? target.getAttribute('class') ?? target.tagName });
    }
  };
  const stage = document.querySelector('.dp-canvas-stage');
  const fire = (type, target, at) => target.dispatchEvent(new PointerEvent(type,
    { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, clientX: at.x, clientY: at.y }));
  const tap = at => { const target = document.elementFromPoint(at.x, at.y); fire('pointerdown', target, at); fire('pointerup', target, at); };
  // What was picked before the press: nothing, the shape the line leaves, or another line.
  // One canvas serves the whole sweep: each made anew would leave its listeners on the page.
  const reset = want => {
    fire('pointerdown', stage, { x: -500, y: -500 });
    fire('pointerup', stage, { x: -500, y: -500 });
    if (window.__edge !== undefined || window.__picked.length > 0) throw new Error('the selection was not cleared');
    if (before === 'line') { const other = along(edges.find(e => e !== want)); tap(other[Math.floor(other.length / 2)]); }
    if (before === 'from') {
      const box = document.querySelector(`.dp-canvas-stage [data-node="${want.split('->')[0]}"]`).getBoundingClientRect();
      tap({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
  };
  for (const name of edges) {
    const count = along(name).length;
    // The very ends are the shapes' own borders, where the shape is picked (and its handles are).
    for (let i = 0; i < count; i++) {
      if (i * STEP < 12 || (count - 1 - i) * STEP < 6) continue;
      reset(name);
      const at = along(name)[i];
      const want = [name, ...edges.filter(e => e !== name && near(at, along(e)))];
      press(at, want, `line ${Math.round(100 * i / count)}%`);
    }
    if (lines(name).some(n => n.querySelector('.dp-edge-label'))) {
      for (const x of [0.15, 0.5, 0.85]) for (const y of [0.15, 0.5, 0.85]) {
        reset(name);
        const box = lines(name).map(n => n.querySelector('.dp-edge-label')).find(Boolean).getBoundingClientRect();
        press({ x: box.x + box.width * x, y: box.y + box.height * y }, [name], 'label');
      }
    }
  }
  return { presses, misses };
}, [source, before]);

await Promise.all(Object.entries(sources).map(async ([path, source]) => {
  const page = await open();
  for (const [before, says] of [['none', '何も選んでいないとき'], ['from', '線の元の図形を選んでいるとき'], ['line', '別の線を選んでいるとき']]) {
    const { presses, misses } = await sweep(page, source, before);
    const kinds = {};
    for (const m of misses) { const k = `${m.want} ${m.where} → ${m.got || 'なし'} (${m.on})`; kinds[k] = (kinds[k] ?? 0) + 1; }
    check(`${path.split('/').at(-1)}：${says}、線・ラベルのどこを押してもその線が選ばれる`, presses > 0 && misses.length === 0,
      `${presses} 回中 ${misses.length} 回外れ ${Object.entries(kinds).slice(0, 14).map(([k, c]) => `\n    ${k} ×${c}`).join('')}`);
  }
}));
await browser.close();
