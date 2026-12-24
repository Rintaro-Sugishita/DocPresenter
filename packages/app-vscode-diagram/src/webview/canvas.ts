// The canvas screen, inside VS Code's WebView. It draws the drawing with the
// canvas of @docpresenter/diagram and sends each gesture back as a byte range;
// the host writes it, and the text is the only state there is.

import {
  applyEdit, BASE_STYLE, describeError, type CommitKey, DARK_CLASS, followColourScheme, localizeEdit, useDarkStyle, type Locale,
} from '@docpresenter/base';
import {
  createCanvas, DIAGRAM_STYLE, parseDiagram, pickAt, rememberSource, useItemSettings, useRecentColours, withParts,
} from '@docpresenter/diagram';
import { createGrid, EDITOR_STYLE, type Grid, type GridPosition } from '@docpresenter/editor';
import { parseTable } from '@docpresenter/markdown';
import type { ColorScheme, FromCanvas, ToCanvas } from '../protocol.js';
import { takesFocus } from './focus.js';

declare function acquireVsCodeApi(): {
  postMessage(message: FromCanvas): void;
  getState?(): ViewState | undefined;
  setState?(state: ViewState): void;
};
/** Where the screen's item table is shown beside it, or not at all. */
type ItemsSide = 'below' | 'right' | 'none';
/** What the screen remembers across VS Code hiding and showing it. */
interface ViewState {
  readonly items?: ItemsSide;
  /** How much of the window the drawing takes beside its item table, in percent, by side. */
  readonly split?: Partial<Record<'below' | 'right', number>>;
}

const host = acquireVsCodeApi();
const stage = document.getElementById('canvas')!;
const status = document.getElementById('status')!;

const style = document.createElement('style');
style.textContent = [
  BASE_STYLE, DIAGRAM_STYLE, EDITOR_STYLE,
  // The drawing is drawn on paper: it is the picture a document will print.
  // On a dark VS Code the paper goes dark too, made from these same rules.
  // The theme is a document's, and keeps a page of text to a reading width;
  // a drawing and its item table use the whole window.
  // The window is the frame: the page itself never scrolls. The bar over the
  // drawing stays put and only the drawing scrolls under it, and with the item
  // table beside it each side scrolls on its own, split where the author
  // dragged the divider.
  'html, body { height: 100%; }',
  'body { margin: 0; padding: 12px 16px; box-sizing: border-box; background: #f3f4f6; color: #1c1f24; max-width: none; display: flex; flex-direction: column; overflow: hidden; }',
  '#canvas { flex: 1 1 auto; min-height: 0; display: flex; }',
  '#canvas > .dp-canvas, .dp-with-items > .dp-canvas { background: #fff; padding: 12px; border-radius: 4px; box-sizing: border-box; display: flex; flex-direction: column; min-width: 0; min-height: 0; flex: 1 1 auto; }',
  '.dp-canvas > .dp-canvas-bar { flex: none; }',
  // The zoom buttons sit on the view's corner; what scrolls is the frame in it.
  '.dp-canvas > .dp-canvas-view { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }',
  '.dp-canvas-view > .dp-canvas-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; max-height: none; }',
  '#top { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 8px; flex: none; }',
  '#status { font: 12px system-ui, sans-serif; color: #b3261e; min-height: 1em; flex: 1 1 auto; }',
  // Light or dark: on this page only. A drawing shown inside a document is
  // switched by the document's own button, so the canvas itself has none.
  '.dp-scheme { flex: none; white-space: nowrap; border: 1px solid #d3d7dd; background: #fff; color: #3a4048; border-radius: 3px; padding: 1px 8px; font: 12px system-ui, sans-serif; cursor: pointer; }',
  '.dp-scheme:hover { background: #eef3fa; border-color: #1f5fa8; }',
  // The screen and its item table, side by side or one over the other.
  '.dp-with-items { display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; }',
  '.dp-with-items.dp-items-below, .dp-with-items.dp-items-none { flex-direction: column; }',
  '.dp-with-items > .dp-canvas { flex: 0 0 var(--dp-split, 60%); }',
  '.dp-with-items.dp-items-none > .dp-canvas { flex: 1 1 auto; }',
  '.dp-with-items > .dp-items-pane { flex: 1 1 0; min-width: 0; min-height: 0; }',
  '.dp-with-items.dp-items-none > .dp-items-pane { flex: none; }',
  '.dp-items-pane { background: #fff; border-radius: 4px; padding: 8px 12px; box-sizing: border-box; overflow: auto; font: 13px system-ui, sans-serif; }',
  '.dp-items-head { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; color: #3a4048; position: sticky; top: -8px; left: 0; background: inherit; z-index: 1; padding: 2px 0; }',
  '.dp-items-head strong { font-weight: 600; margin-right: auto; }',
  '.dp-items-head button { border: 1px solid #d3d7dd; background: #f7f8fa; color: #3a4048; border-radius: 3px; padding: 0.2em 0.6em; font: inherit; font-size: 12px; cursor: pointer; }',
  '.dp-items-head button.dp-on { background: #dce6f2; border-color: #9cb4d0; }',
  '.dp-items-shown { margin-top: 8px; font: 12px system-ui, sans-serif; }',
  // The divider between the two: dragged, it moves where they meet.
  '.dp-split { flex: none; position: relative; touch-action: none; }',
  '.dp-items-right > .dp-split { width: 10px; cursor: col-resize; }',
  '.dp-items-below > .dp-split { height: 10px; cursor: row-resize; }',
  '.dp-split::after { content: ""; position: absolute; background: #c9ced6; border-radius: 2px; }',
  '.dp-items-right > .dp-split::after { left: 4px; width: 2px; top: 0; bottom: 0; }',
  '.dp-items-below > .dp-split::after { top: 4px; height: 2px; left: 0; right: 0; }',
  '.dp-split:hover::after, .dp-split.dp-dragging::after, .dp-split:focus-visible::after { background: #1f5fa8; }',
].join('\n');
document.head.append(style);
// Light or dark as VS Code's colour theme is, unless the author chose one with
// the button over the drawing; the theme's own rules follow on `open`.
let stopFollowing = followColourScheme(document, 'vscode');
let scheme: ColorScheme = 'auto';
useDarkStyle(document, 'canvas', style.textContent);
const schemeButton = document.querySelector<HTMLButtonElement>('.dp-scheme');
function useScheme(next: ColorScheme): void {
  scheme = next;
  stopFollowing();
  if (next === 'auto') stopFollowing = followColourScheme(document, 'vscode');
  else {
    stopFollowing = () => undefined;
    document.documentElement.classList.toggle(DARK_CLASS, next === 'dark');
  }
  if (!schemeButton) return;
  const say = (ja: string, en: string): string => (locale === 'ja' ? ja : en);
  const now = next === 'auto' ? say('◐ 自動', '◐ Auto') : next === 'light' ? say('☀ ライト', '☀ Light') : say('☾ ダーク', '☾ Dark');
  schemeButton.dataset['scheme'] = next;
  schemeButton.textContent = now;
  schemeButton.title = say(
    `画面の明るさ: ${now}。クリックするたびに 自動（VS Code のテーマに合わせる）→ ライト → ダーク の順に切り替わります。SVG などの出力には影響しません`,
    `Screen: ${now}. Press to switch Auto (as VS Code's theme) → Light → Dark. Exported SVGs and the like are not affected`);
}
schemeButton?.addEventListener('click', () => {
  const next: ColorScheme = scheme === 'auto' ? 'light' : scheme === 'light' ? 'dark' : 'auto';
  // Shown at once; the host keeps it and tells the other canvases.
  useScheme(next);
  host.postMessage({ kind: 'color-scheme', scheme: next });
});

// The drawing goes dark with the rest, as it does in a document on screen:
// a drawing that stays white in a dark window glares. Only what is printed or
// exported keeps the light colours (`dp-print` on the page measured for it).

let source = '';
let libraries: Readonly<Record<string, string>> = {};
let itemTable = '';
let locale: Locale = 'ja';
let commitKey: CommitKey = 'ctrl-enter';
let picked: readonly string[] = [];
let pictures: Readonly<Record<string, string>> = {};
/** The questions for a picture still waiting for the author, by their number. */
const asking = new Map<number, (path: string | undefined) => void>();
let asked = 0;
let edge: string | undefined;
/** The item table beside the screen: where it is shown, and where its selection was. */
let itemsSide: ItemsSide = host.getState?.()?.items ?? 'below';
let split: Partial<Record<'below' | 'right', number>> = host.getState?.()?.split ?? {};
const remember = (): void => host.setState?.({ items: itemsSide, split });
let itemsAt: GridPosition = { row: 0, column: 0 };
let itemsTarget = 'cell';
let itemsGrid: Grid | undefined;

function draw(first = false): void {
  let file;
  try {
    file = withParts(parseDiagram(source), path => libraries[path]);
  } catch (error) {
    // A drawing being typed is often unreadable for a moment. The last picture
    // stays, and the reason is said above it.
    status.textContent = describeError(error, locale);
    return;
  }
  status.textContent = '';
  const canvas = createCanvas({
    owner: document,
    file,
    source,
    selected: picked,
    selectedEdge: edge,
    locale,
    commitKey,
    itemSource: file.itemTable === undefined ? undefined : libraries[file.itemTable.path],
    newItemTable: {
      path: itemTable,
      // Kept in hand as well as sent, so the screen is drawn with its table
      // the moment the line naming it lands; one already there is used as is.
      create: text => {
        if (libraries[itemTable] !== undefined) return undefined;
        libraries = { ...libraries, [itemTable]: text };
        host.postMessage({ kind: 'create', path: itemTable, text });
        return undefined;
      },
    },
    apply: (make, selected, line) => {
      picked = selected;
      edge = line;
      try {
        const made = localizeEdit(make(), locale);
        // A label renamed on the screen may rename its item in the table too:
        // two files, each written as its own edit.
        for (const change of made.also ? [made, made.also] : [made]) {
          const path = change.path;
          // An edit to the item table is written to the table; the drawing is
          // drawn again from the table as it will be.
          const base = path === undefined ? source : libraries[path] ?? '';
          if (path === undefined) source = applyEdit(source, change);
          else libraries = { ...libraries, [path]: applyEdit(base, change) };
          host.postMessage({
            kind: 'edit', start: change.span.start, end: change.span.end, text: change.text, base,
            ...(path === undefined ? {} : { path }),
          });
        }
      } catch (error) {
        host.postMessage({ kind: 'error', message: describeError(error, locale) });
      }
      draw();
    },
    select: (ids, line) => { picked = ids; edge = line; },
    showSource: () => host.postMessage({ kind: 'source' }),
    // Where the screen's item table is shown: the same three as the buttons over it.
    drawingMenu: () => {
      if (file.itemTable === undefined || libraries[file.itemTable.path] === undefined) return [];
      const say = (ja: string, en: string): string => (locale === 'ja' ? ja : en);
      const choices: [ItemsSide, string][] = [
        ['below', say('項目一覧を下に表示', 'Show the item table below')],
        ['right', say('項目一覧を右に表示', 'Show the item table on the right')],
        ['none', say('項目一覧を隠す', 'Hide the item table')],
      ];
      return choices.map(([side, label]) => ({
        label, disabled: side === itemsSide,
        run: () => { itemsSide = side; remember(); draw(); },
      }));
    },
    picture: path => pictures[path],
    pickPicture: () => new Promise(done => {
      const id = ++asked;
      asking.set(id, done);
      host.postMessage({ kind: 'pick-picture', id });
    }),
    createPicture: brought => new Promise(done => {
      const id = ++asked;
      asking.set(id, done);
      host.postMessage({ kind: 'create-picture', id, name: brought.name, type: brought.type, bytes: [...brought.bytes] });
    }),
    registerIcon: () => new Promise(done => {
      const id = ++asked;
      asking.set(id, done);
      host.postMessage({ kind: 'register-icon', id });
    }),
    registerIconFolder: () => new Promise<void>(done => {
      const id = ++asked;
      asking.set(id, () => done());
      host.postMessage({ kind: 'register-icon', id, folder: true });
    }),
    close: () => { picked = []; edge = undefined; draw(); },
    onError: message => host.postMessage({ kind: 'error', message }),
  });
  // Asked before the old canvas leaves the page and takes the focus with it.
  const inItems = document.activeElement?.closest('.dp-items-pane') != null;
  const canvasFocused = stage.contains(document.activeElement) && !inItems;
  itemsGrid?.flush();
  itemsGrid = undefined;
  // Each side scrolls in a frame of its own, built again with every edit: it
  // is put back where it was, as the page's own scroll used to stay.
  const scrolled = ['.dp-canvas-scroll', '.dp-items-pane'].map(selector => {
    const old = stage.querySelector(selector);
    return { selector, top: old?.scrollTop ?? 0, left: old?.scrollLeft ?? 0 };
  });
  stage.replaceChildren(withItemTable(canvas.element, file.itemTable?.path, inItems));
  for (const { selector, top, left } of scrolled) {
    const next = stage.querySelector(selector);
    if (next) { next.scrollTop = top; next.scrollLeft = left; }
  }
  if (takesFocus({ pageFocused: document.hasFocus(), canvasFocused, first })) canvas.focus();
}

/**
 * The screen with its item table beside it — under it or to its right, as the
 * author last chose — edited in place: each change to a cell is an edit to
 * the table's file, which the screen is drawn again from.
 */
function withItemTable(canvas: HTMLElement, path: string | undefined, focused: boolean): HTMLElement {
  const text = path === undefined ? undefined : libraries[path];
  if (path === undefined || text === undefined) return canvas;
  const say = (ja: string, en: string): string => (locale === 'ja' ? ja : en);
  const pane = document.createElement('div');
  pane.className = 'dp-items-pane';
  const head = document.createElement('div');
  head.className = 'dp-items-head';
  const title = document.createElement('strong');
  title.textContent = say(`項目一覧（${path}）`, `Item table (${path})`);
  head.append(title);
  const sides: [ItemsSide, string][] = [['below', say('下に表示', 'Below')], ['right', say('右に表示', 'Right')], ['none', say('隠す', 'Hide')]];
  for (const [side, label] of sides) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.classList.toggle('dp-on', side === itemsSide);
    button.addEventListener('click', () => {
      itemsSide = side;
      remember();
      draw();
    });
    head.append(button);
  }
  pane.append(head);
  const wrap = document.createElement('div');
  wrap.className = `dp-with-items dp-items-${itemsSide}`;
  if (itemsSide === 'none') {
    // Hidden, the buttons stay: a way back under the screen.
    pane.classList.add('dp-items-shown');
    pane.replaceChildren(head);
    wrap.append(canvas, pane);
    return wrap;
  }
  let table;
  try {
    table = parseTable(text);
  } catch (error) {
    const note = document.createElement('p');
    note.textContent = describeError(error, locale);
    pane.append(note);
    wrap.append(canvas, pane);
    return wrap;
  }
  itemsGrid = createGrid({
    owner: document, table, source: text, at: itemsAt, target: itemsTarget, locale,
    takeFocus: focused,
    apply: (make, next) => {
      itemsAt = next;
      try {
        const made = localizeEdit(make(), locale);
        const base = libraries[path] ?? '';
        libraries = { ...libraries, [path]: applyEdit(base, made) };
        host.postMessage({ kind: 'edit', start: made.span.start, end: made.span.end, text: made.text, base, path });
      } catch (error) {
        host.postMessage({ kind: 'error', message: describeError(error, locale) });
      }
      draw();
    },
    move: next => { itemsAt = next; },
    onTarget: next => { itemsTarget = next; },
    showSource: () => host.postMessage({ kind: 'open-file', path }),
  });
  pane.append(itemsGrid.element);
  wrap.append(canvas, divider(wrap, itemsSide), pane);
  return wrap;
}

/** The drawing's share of the window beside its item table, before the author drags it. */
const SPLIT_FIRST = { right: 60, below: 65 } as const;

/**
 * The bar between the drawing and its item table. Dragged, it gives the
 * drawing that share of the window, kept for the next time this side is
 * shown; each side scrolls in what it is given.
 */
function divider(wrap: HTMLElement, side: 'below' | 'right'): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'dp-split';
  bar.setAttribute('role', 'separator');
  bar.setAttribute('aria-orientation', side === 'right' ? 'vertical' : 'horizontal');
  bar.tabIndex = 0;
  const show = (percent: number): void => wrap.style.setProperty('--dp-split', `${percent}%`);
  const clamp = (percent: number): number => Math.min(90, Math.max(10, percent));
  show(split[side] ?? SPLIT_FIRST[side]);
  const at = (event: PointerEvent): number => {
    const box = wrap.getBoundingClientRect();
    return clamp(side === 'right'
      ? ((event.clientX - box.left) / Math.max(1, box.width)) * 100
      : ((event.clientY - box.top) / Math.max(1, box.height)) * 100);
  };
  bar.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    bar.setPointerCapture(event.pointerId);
    bar.classList.add('dp-dragging');
    const move = (next: PointerEvent): void => show(at(next));
    const up = (last: PointerEvent): void => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      bar.classList.remove('dp-dragging');
      split = { ...split, [side]: Math.round(at(last) * 10) / 10 };
      remember();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  });
  // From the keyboard too: the arrows move it a step.
  bar.addEventListener('keydown', event => {
    const step = ({ ArrowLeft: -5, ArrowUp: -5, ArrowRight: 5, ArrowDown: 5 } as Record<string, number>)[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = clamp((split[side] ?? SPLIT_FIRST[side]) + step);
    split = { ...split, [side]: next };
    show(next);
    remember();
  });
  return bar;
}

window.addEventListener('message', (event: MessageEvent<ToCanvas>) => {
  const message = event.data;
  if (message.kind === 'color-scheme') {
    if (message.scheme !== scheme) useScheme(message.scheme);
    return;
  }
  if (message.kind === 'cursor') {
    // Typing on the canvas is not followed back: only a cursor moved in the text.
    if (document.hasFocus() && stage.contains(document.activeElement)) return;
    let file;
    try { file = rememberSource(parseDiagram(source), source); } catch { return; }
    const found = pickAt(file, message.offset);
    if (!found) return;
    if (found.kind === 'shape') {
      if (edge === undefined && picked.length === 1 && picked[0] === found.id) return;
      picked = [found.id];
      edge = undefined;
    } else {
      if (edge === found.name && picked.length === 0) return;
      picked = [];
      edge = found.name;
    }
    draw();
    return;
  }
    if (message.kind === 'registered') {
    asking.get(message.id)?.(message.name);
    asking.delete(message.id);
    return;
  }
    if (message.kind === 'picked') {
    // Held before the shape names it, so it is drawn the moment it does.
    if (message.path !== undefined && message.url !== undefined) pictures = { ...pictures, [message.path]: message.url };
    asking.get(message.id)?.(message.path);
    asking.delete(message.id);
    return;
  }
  source = message.source;
  pictures = message.pictures ?? {};
  // The columns the repository gives an item table, and the headings it reads.
  useItemSettings(message.settings);
  if (message.kind === 'open') useRecentColours(message.recentColours, colours => host.postMessage({ kind: 'recent-colours', colours }));
  libraries = message.libraries;
  itemTable = message.itemTable;
  locale = message.locale;
  commitKey = message.commitKey ?? commitKey;
  if (message.kind === 'open' || (message.colorScheme !== undefined && message.colorScheme !== scheme)) useScheme(message.colorScheme ?? 'auto');
  if (message.theme !== undefined) useDarkStyle(document, 'theme', message.theme);
  draw(message.kind === 'open');
});

host.postMessage({ kind: 'ready' });
