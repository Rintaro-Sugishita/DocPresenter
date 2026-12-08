// Finding words on the page: the words selected, marked wherever else they
// stand (as a code editor marks them), and Ctrl+F's bar, which goes from one
// place found to the next — onto another sheet when that is where it is.
//
// Both paint with the CSS Custom Highlight API: nothing is added to the page,
// so the marks cannot change what a click lands on, what is copied or what a
// review comment is anchored to. A browser without it simply shows no marks.

import type { EDITOR_MESSAGES } from '../messages.js';
import { isMarkdownBox, type TextBox } from './markdown-box.js';

type Say = ReturnType<typeof EDITOR_MESSAGES.in>;

export interface FindOptions {
  /** The editor's own element: the bar goes in it. */
  readonly root: HTMLElement;
  /** What scrolls; the page is inside it. */
  readonly pane: HTMLElement;
  readonly say: () => Say;
  /** Brings a sheet on screen that is not. */
  readonly reveal: (sheet: HTMLElement) => void;
}

export interface Find {
  /** The page was drawn again: everything found is found again on it. */
  refresh(): void;
  destroy(): void;
}

/** What is searched, kept per editor so that a page mounted again keeps its bar. */
interface State { open: boolean; query: string; matchCase: boolean }
const STATES = new WeakMap<HTMLElement, State>();

/** Text that is the editor's chrome, or not shown, and is not searched. */
const SKIP = [
  'button', 'textarea', 'input', 'select', 'script', 'style', 'svg',
  '.dp-append', '.dp-append-zone', '.dp-figure-tools', '.dp-mermaid-switch', '.dp-zoom-bar', '.dp-code-head',
  '.dp-bubble', '.dp-bubbles', '.dp-find', '.dp-mermaid-pending',
  '.dp-mermaid[data-view="diagram"] .dp-mermaid-code', '.dp-mermaid[data-view="code"] .dp-mermaid-diagram',
].join(', ');
/** What breaks the text: words in two of these are never found as one. */
const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, pre, figcaption, caption, blockquote, section, div';

/** All the text of the page, joined, and where each node of it starts. */
interface TextIndex { readonly text: string; readonly nodes: readonly Text[]; readonly starts: readonly number[] }

function indexText(page: Element): TextIndex {
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = '';
  const skipped = new Map<Element, boolean>();
  const skip = (parent: Element): boolean => {
    let found = skipped.get(parent);
    if (found === undefined) { found = parent.closest(SKIP) !== null; skipped.set(parent, found); }
    return found;
  };
  let block: Element | null = null;
  const walker = page.ownerDocument.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!parent || node.data === '' || skip(parent)) continue;
    const here = parent.closest(BLOCK);
    if (here !== block) { if (text !== '') text += '\n'; block = here; }
    nodes.push(node);
    starts.push(text.length);
    text += node.data;
  }
  return { text, nodes, starts };
}

/** The node and offset a place in the joined text is at. */
function locate(index: TextIndex, at: number, end: boolean): [Text, number] | undefined {
  let low = 0;
  let high = index.starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    // The end of a match belongs to the node it ends in, not the next one.
    if (end ? index.starts[middle]! < at : index.starts[middle]! <= at) low = middle; else high = middle - 1;
  }
  const node = index.nodes[low];
  return node ? [node, at - index.starts[low]!] : undefined;
}

/** At most this many places are marked: more is noise, and slow. */
const MOST = 2000;

function search(index: TextIndex, query: string, matchCase: boolean): Range[] {
  if (query === '' || index.nodes.length === 0) return [];
  // Folded only where folding keeps every character where it was.
  const lower = matchCase ? index.text : index.text.toLowerCase();
  const hay = lower.length === index.text.length ? lower : index.text;
  const needle = hay === index.text ? query : query.toLowerCase();
  const found: Range[] = [];
  const document = index.nodes[0]!.ownerDocument;
  for (let at = hay.indexOf(needle); at >= 0 && found.length < MOST; at = hay.indexOf(needle, at + needle.length)) {
    const start = locate(index, at, false);
    const end = locate(index, at + needle.length, true);
    if (!start || !end) continue;
    const range = document.createRange();
    range.setStart(start[0], start[1]);
    range.setEnd(end[0], end[1]);
    found.push(range);
  }
  return found;
}

interface Painter { set(name: string, ranges: readonly Range[]): void }

/** The page's highlights, or nothing where the browser has none. */
function painter(window: Window | null): Painter {
  const css = (window as unknown as { CSS?: { highlights?: Map<string, unknown> } } | null)?.CSS;
  const Make = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown } | null)?.Highlight;
  if (!css?.highlights || !Make) return { set: () => undefined };
  return {
    set(name, ranges) {
      if (ranges.length === 0) css.highlights!.delete(name);
      else css.highlights!.set(name, new Make(...ranges));
    },
  };
}

export function createFind(options: FindOptions): Find {
  const { root, pane } = options;
  const owner = root.ownerDocument;
  const window = owner.defaultView;
  const paint = painter(window);
  const state = STATES.get(root) ?? { open: false, query: '', matchCase: false };
  STATES.set(root, state);

  let index: TextIndex | undefined;
  const text = (): TextIndex => {
    const page = pane.querySelector('.dp-page');
    index ??= page ? indexText(page) : { text: '', nodes: [], starts: [] };
    return index;
  };

  // --- the words selected, everywhere else ------------------------------------

  /** What is selected: in the box being typed in, or on the page. */
  function selected(): string | undefined {
    const active = owner.activeElement;
    if (active && root.contains(active)
      && (active instanceof (window?.HTMLTextAreaElement ?? HTMLTextAreaElement) || isMarkdownBox(active))) {
      const box = active as TextBox;
      return box.value.slice(box.selectionStart, box.selectionEnd);
    }
    if (active && root.contains(active) && (active as HTMLElement).closest('.dp-find')) return undefined;
    const selection = owner.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return undefined;
    if (!pane.contains(selection.getRangeAt(0).commonAncestorContainer)) return undefined;
    return selection.toString();
  }

  let echoTimer: ReturnType<typeof setTimeout> | undefined;
  function echo(): void {
    index = undefined;
    const words = selected();
    // One line of a few characters at least, as a code editor does.
    const wanted = words !== undefined && words.trim() !== '' && words.length >= 2 && words.length <= 200
      && !/[\r\n]/.test(words);
    paint.set('dp-same', wanted ? search(text(), words, true) : []);
  }
  const onSelection = (): void => {
    if (echoTimer !== undefined) clearTimeout(echoTimer);
    echoTimer = setTimeout(echo, 120);
  };
  owner.addEventListener('selectionchange', onSelection);
  // A text box's selection does not always say so to the document.
  root.addEventListener('keyup', onSelection);
  root.addEventListener('mouseup', onSelection);

  // --- Ctrl+F --------------------------------------------------------------------

  let found: Range[] = [];
  let current = -1;
  let bar: HTMLElement | undefined;
  let input: HTMLInputElement | undefined;
  let count: HTMLElement | undefined;
  let caseButton: HTMLButtonElement | undefined;

  const button = (label: string, title: string, run: () => void): HTMLButtonElement => {
    const made = owner.createElement('button');
    made.type = 'button';
    made.textContent = label;
    made.title = title;
    made.setAttribute('aria-label', title);
    // The input keeps the keyboard.
    made.addEventListener('mousedown', event => event.preventDefault());
    made.addEventListener('click', run);
    return made;
  };

  function build(): void {
    const say = options.say();
    bar = owner.createElement('div');
    bar.className = 'dp-find';
    bar.setAttribute('role', 'search');
    input = owner.createElement('input');
    input.type = 'text';
    input.className = 'dp-find-input';
    input.placeholder = say('editor.find.placeholder');
    input.setAttribute('aria-label', say('editor.find.placeholder'));
    input.value = state.query;
    input.addEventListener('input', () => { state.query = input!.value; run(true); });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    });
    caseButton = button('Aa', say('editor.find.matchCase'), () => {
      state.matchCase = !state.matchCase;
      caseButton!.setAttribute('aria-pressed', String(state.matchCase));
      run(true);
    });
    caseButton.className = 'dp-find-case';
    caseButton.setAttribute('aria-pressed', String(state.matchCase));
    count = owner.createElement('span');
    count.className = 'dp-find-count';
    count.setAttribute('aria-live', 'polite');
    bar.append(
      input, caseButton, count,
      button('↑', say('editor.find.previous'), () => step(-1)),
      button('↓', say('editor.find.next'), () => step(1)),
      button('×', say('editor.find.close'), close),
    );
    root.append(bar);
  }

  function open(prefill?: string): void {
    state.open = true;
    if (!bar) build();
    if (prefill !== undefined && prefill.trim() !== '' && !/[\r\n]/.test(prefill)) {
      state.query = prefill;
      input!.value = prefill;
    }
    input!.focus();
    input!.select();
    run(true);
  }

  function close(): void {
    state.open = false;
    bar?.remove();
    bar = undefined;
    found = [];
    current = -1;
    paint.set('dp-find', []);
    paint.set('dp-find-current', []);
  }

  /** Finds the query again; `go` brings the first place at or after the reader's into view. */
  function run(go: boolean): void {
    if (!state.open) return;
    index = undefined;
    found = search(text(), state.query, state.matchCase);
    if (found.length === 0) current = -1;
    else if (go) current = nearest();
    else current = Math.min(Math.max(current, 0), found.length - 1);
    show(go);
  }

  /** The first place found on the sheet shown, from where the reader is. */
  function nearest(): number {
    const top = pane.getBoundingClientRect().top;
    const index = found.findIndex(range => {
      const sheet = sheetOf(range);
      if (sheet?.hidden) return false;
      return range.getBoundingClientRect().bottom >= top;
    });
    return index >= 0 ? index : 0;
  }

  function step(by: number): void {
    if (found.length === 0) return;
    current = (current + by + found.length) % found.length;
    show(true);
  }

  function sheetOf(range: Range): HTMLElement | null {
    const node = range.startContainer;
    return (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.dp-sheet') ?? null;
  }

  function show(go: boolean): void {
    const say = options.say();
    paint.set('dp-find', found);
    const range = found[current];
    paint.set('dp-find-current', range ? [range] : []);
    if (count) {
      count.textContent = state.query === '' ? ''
        : found.length === 0 ? say('editor.find.none')
          : say('editor.find.count', { index: current + 1, count: found.length });
      count.classList.toggle('dp-find-nothing', state.query !== '' && found.length === 0);
    }
    if (!range || !go) return;
    const sheet = sheetOf(range);
    if (sheet?.hidden) options.reveal(sheet);
    const box = range.getBoundingClientRect();
    const view = pane.getBoundingClientRect();
    if (box.top < view.top + 40 || box.bottom > view.bottom - 20) {
      pane.scrollTop += box.top - view.top - pane.clientHeight / 3;
    }
  }

  const onKey = (event: KeyboardEvent): void => {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === 'f') {
      event.preventDefault();
      event.stopPropagation();
      open(selected());
      return;
    }
    if (!state.open) return;
    if (event.key === 'F3') { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
    if (event.key === 'Escape' && !(event.target as HTMLElement | null)?.closest?.('textarea, .dp-menu')) close();
  };
  owner.addEventListener('keydown', onKey, true);

  if (state.open) { build(); }

  return {
    refresh() {
      index = undefined;
      if (state.open) run(false);
      echo();
    },
    destroy() {
      owner.removeEventListener('keydown', onKey, true);
      owner.removeEventListener('selectionchange', onSelection);
      if (echoTimer !== undefined) clearTimeout(echoTimer);
      paint.set('dp-same', []);
      paint.set('dp-find', []);
      paint.set('dp-find-current', []);
      bar?.remove();
    },
  };
}
