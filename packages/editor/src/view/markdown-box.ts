// The box a block of the document is written in.
//
// A textarea shows text in one type, so the Markdown in it read as a wall of
// marks. This box shows the same text — every mark stays, so a list marker or
// a table's pipes are still there to edit — but bold is bold, a `###` line is
// large, a colour run is in its colour (markdown-highlight.ts).
//
// It is an editable element that answers as a textarea does: `value`,
// `selectionStart` / `selectionEnd`, `setSelectionRange`, `setRangeText`,
// `select()`, and the `input` and `select` events. Everything that worked the
// textarea works this box without knowing the difference.
//
// The text is the box's own, not the DOM's. Every edit the browser would make
// — typing, deleting, pasting, dropping — is stopped before it happens and
// made on the text, and the text is drawn again with the caret put back. The
// one edit the browser makes itself is an input method's composition, which
// must not be disturbed; the text is read back from the DOM when it ends.
// Since the DOM is redrawn, the browser's undo has nothing to work on, so the
// box keeps its own.

import { highlightMarkdown } from '../markdown-highlight.js';

/** What the editor asks of a text box: a textarea, or the box below. */
export type TextBox = HTMLElement & Pick<HTMLTextAreaElement,
  'value' | 'selectionStart' | 'selectionEnd' | 'setSelectionRange' | 'setRangeText' | 'select'>;

/** The class the box carries, beside `dp-block-source`. */
export const MARKDOWN_BOX = 'dp-md-box';

interface Snapshot { readonly text: string; readonly start: number; readonly end: number }

/** The type of a heading as the page sets it, in CSS property names. */
export type HeadingType = Readonly<Partial<Record<
  'fontFamily' | 'fontSize' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing'
  | 'paddingTop' | 'paddingBottom' | 'borderBottom', string>>>;

/**
 * How the page lays the blocks out, so the lines in the box stand where the
 * blocks they make stand: a heading in the heading's type, and the space a
 * heading or a paragraph break leaves around it.
 */
export interface BoxLayout {
  /** Index 0 is `#`, 5 is `######`. */
  readonly headings: readonly HeadingType[];
  /**
   * The space between a block and the next, in pixels: each is `h1`…`h6`,
   * `list` for a list item, or `p` for the rest. Between two items it is the
   * space a tight list leaves between them.
   */
  gap(above: string, below: string): number;
  /**
   * Where a list item's text starts, from the left of a paragraph's, in pixels:
   * `indent` for the first level, and `nested` more for each level under it.
   * Without it, list lines are not indented.
   */
  readonly list?: {
    readonly indent: number; readonly nested: number;
    /** The line height a list is set in, when it is not the paragraph's. */
    readonly lineHeight?: string;
    /** The space between two items parted by a blank line. */
    readonly loose?: number;
  };
}

/** A list item's opening: indentation, marker, the space after it, and a task box. */
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)(\[[ xX]\][ \t]+)?/;

/** The width of leading whitespace in columns, a tab to the next multiple of 4. */
function columns(lead: string): number {
  let width = 0;
  for (const ch of lead) width = ch === '\t' ? width + 4 - (width % 4) : width + 1;
  return width;
}

/**
 * What each line is in a list: the level of the item it is or belongs to
 * (0 when outside any list), and how many characters at its start are the
 * indentation and marker, which hang in the margin as the page's bullet does.
 */
export function listShape(lines: readonly { readonly kind: string | undefined; readonly text: string }[]):
  { level: number; item: boolean; prefix: number }[] {
  const out: { level: number; item: boolean; prefix: number }[] = [];
  /** The columns each open level's markers start at. */
  let open: number[] = [];
  let blankBefore = false;
  for (const line of lines) {
    const blank = line.text.trim() === '';
    if (blank) { out.push({ level: open.length > 0 ? open.length : 0, item: false, prefix: 0 }); blankBefore = true; continue; }
    const match = line.kind === undefined ? LIST_ITEM.exec(line.text) : null;
    const lead = /^[ \t]*/.exec(line.text)![0];
    if (match) {
      const at = columns(match[1]!);
      while (open.length > 0 && open[open.length - 1]! > at) open.pop();
      if (open.length === 0 || open[open.length - 1]! < at) open.push(at);
      out.push({ level: open.length, item: true, prefix: match[0].length });
    } else if (open.length > 0 && line.kind === undefined && (!blankBefore || lead.length > 0)) {
      // Text under an item: indented, or run on from it without a blank line.
      out.push({ level: open.length, item: false, prefix: lead.length });
    } else {
      open = [];
      out.push({ level: 0, item: false, prefix: 0 });
    }
    blankBefore = false;
  }
  return out;
}

/**
 * A composition that begins on an empty line, right after a line break, is
 * moved by the browser to the end of the line above whenever it is updated
 * (the text it wrote is taken out, and the caret left with nothing to stand
 * in settles on the nearest place). An invisible character on the line gives
 * the caret somewhere to stay; it is never part of the text.
 */
const MARK = '​';

/** Undo steps closer together than this, of the same kind, are one step. */
const MERGE_MS = 800;
const UNDO_LIMIT = 500;

export function createMarkdownBox(owner: Document, layout?: BoxLayout): TextBox {
  const box = owner.createElement('div') as unknown as TextBox;
  box.classList.add(MARKDOWN_BOX);
  try { box.contentEditable = 'plaintext-only'; } catch { box.contentEditable = 'true'; }
  if (box.contentEditable !== 'plaintext-only') box.contentEditable = 'true';
  box.setAttribute('role', 'textbox');
  box.setAttribute('aria-multiline', 'true');
  box.spellcheck = false;
  box.setAttribute('autocapitalize', 'off');
  box.setAttribute('autocorrect', 'off');

  let text = '';
  let start = 0;
  let end = 0;
  let composing = false;
  /** The mark put at the start of a line a composition begins on; see `compositionstart`. */
  let hold: Text | undefined;
  const undo: Snapshot[] = [];
  const redo: Snapshot[] = [];
  let lastKind = '';
  let lastAt = 0;

  // --- drawing ----------------------------------------------------------------

  // Each line is a block of its own, its line break the last character in it
  // (a break that ends a block draws no line of its own), so that a heading
  // can take the heading's type and the space around it as the page does.
  function draw(): void {
    const lines = highlightMarkdown(text);
    const blank = lines.map(line => line.runs.every(run => run.text.trim() === ''));
    const shape = listShape(lines.map(line => ({ kind: line.kind, text: line.runs.map(run => run.text).join('') })));
    const block = (index: number): string => /^h[1-6]$/.test(lines[index]!.kind ?? '') ? lines[index]!.kind!
      : shape[index]!.level > 0 ? 'list' : 'p';
    const parts = lines.map((line, index) => {
      const holder = owner.createElement('div');
      holder.className = line.kind === undefined ? 'dp-md-line' : `dp-md-line dp-md-${line.kind}`;
      for (const run of line.runs) {
        let node: Node = owner.createTextNode(run.text);
        if (run.looks.length > 0 || run.color !== undefined) {
          const span = owner.createElement('span');
          span.className = run.looks.map(look => `dp-md-${look}`).join(' ');
          if (run.color !== undefined) span.style.color = run.color;
          span.append(node);
          node = span;
        }
        holder.append(node);
      }
      if (index < lines.length - 1) holder.append(owner.createTextNode('\n'));
      else {
        // An empty last line has nothing to hold it open; this does, and is not text.
        const end = owner.createElement('br');
        end.dataset['end'] = '';
        holder.append(end);
      }
      if (layout) space(holder, index);
      return holder;
    });
    box.replaceChildren(...parts);
    if (layout?.list) {
      const missed = parts.filter((holder, index) => !hang(holder, index));
      // Drawn before the box was put on the page: hung once it is.
      if (missed.length > 0) owner.defaultView?.requestAnimationFrame(() => {
        if (box.isConnected && parts[0]?.parentNode === box) missed.forEach(holder => hang(holder, parts.indexOf(holder)));
      });
    }

    /** A heading's type, and the space the page leaves before the line. */
    function space(holder: HTMLElement, index: number): void {
      const kind = block(index);
      if (kind === 'list' && !blank[index] && layout!.list?.lineHeight) holder.style.lineHeight = layout!.list.lineHeight;
      if (kind !== 'p') Object.assign(holder.style, layout!.headings[Number(kind[1]) - 1] ?? {});
      const before = index - 1;
      if (before < 0) return;
      if (blank[index]) {
        // The blank line that parts two blocks is the space between them.
        if (blank[before]) return;
        const next = blank.indexOf(false, index + 1);
        if (next < 0) return;
        // Items parted by a blank line make a loose list: paragraphs in each item.
        const above = block(before);
        const below = block(next);
        const loose = above === 'list' && below === 'list';
        const gap = Math.max(4, loose ? layout!.list?.loose ?? layout!.gap('p', 'p') : layout!.gap(above, below));
        holder.style.height = holder.style.lineHeight = `${gap}px`;
        holder.style.minHeight = '0';
        return;
      }
      if (blank[before]) return;
      const above = block(before);
      // A heading next to a line, with no blank line between, is still a block
      // of its own; so is a list that starts under a paragraph. A line run on
      // from an item is part of it, and items take the list's own spacing.
      if (kind === 'list' && above === 'list') {
        if (shape[index]!.item) {
          const gap = layout!.gap('list', 'list');
          if (gap > 0) holder.style.marginTop = `${gap}px`;
        }
        return;
      }
      if (kind !== 'p' || above !== 'p') holder.style.marginTop = `${layout!.gap(above, kind)}px`;
    }

    /**
     * Indents a list line to where the page puts the item's text, its marker
     * (and the indentation before it) hanging to the left, as the bullet does.
     */
    /** False when the line could not be measured yet. */
    function hang(holder: HTMLElement, index: number): boolean {
      const { level, prefix } = shape[index]!;
      if (level === 0 || blank[index]) return true;
      const list = layout!.list!;
      const target = list.indent + list.nested * (level - 1);
      const width = prefix > 0 ? widthOf(holder, prefix) : 0;
      // A box that is not on the screen measures nothing; it is drawn again when it is.
      if (prefix > 0 && width === 0) return false;
      holder.style.paddingLeft = `${Math.max(target, width)}px`;
      if (width > 0) holder.style.textIndent = `-${width}px`;
      return true;
    }
  }

  /** How wide the first `count` characters of a line are drawn. */
  function widthOf(holder: HTMLElement, count: number): number {
    const range = owner.createRange();
    let left = count;
    const walker = owner.createTreeWalker(holder, 4 /* NodeFilter.SHOW_TEXT */);
    let first: Text | undefined;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      first ??= node;
      if (node.data.length >= left) { range.setEnd(node, left); break; }
      left -= node.data.length;
    }
    if (!first) return 0;
    range.setStart(first, 0);
    return range.getBoundingClientRect().width;
  }

  /** The text as the DOM has it, after an edit the browser made itself. */
  function readDom(): string {
    let out = '';
    const walk = (node: Node): void => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          const data = (child as Text).data;
          out += child === hold ? data.replace(MARK, '') : data;
        }
        else if (child.nodeName === 'BR') { if (!(child as HTMLElement).hasAttribute('data-end')) out += '\n'; }
        else {
          // A block the browser made on its own starts a line.
          const block = /^(DIV|P)$/.test(child.nodeName);
          if (block && out !== '' && !out.endsWith('\n')) out += '\n';
          walk(child);
        }
      }
    };
    walk(box);
    return out;
  }

  // --- the caret --------------------------------------------------------------

  /** The offset into the text of a point in the DOM. */
  function offsetOf(node: Node, at: number): number {
    if (!box.contains(node)) return node.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING ? 0 : text.length;
    const range = owner.createRange();
    range.setStart(box, 0);
    range.setEnd(node, at);
    // Ranges leave <br> out; the only one in the box is the end, which is not text.
    return Math.min(text.length, range.toString().length);
  }

  /** The point in the DOM of an offset into the text. */
  function pointOf(offset: number): { node: Node; at: number } {
    const walker = owner.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let last: Text | undefined;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const length = node.data.length;
      // At a boundary the caret goes to the start of the next node: after a
      // line break, that is the next line, which is where it belongs.
      if (offset < seen + length) return { node, at: offset - seen };
      seen += length;
      last = node;
    }
    // The end: before the <br> that holds the last line open.
    if (last && !last.data.endsWith('\n')) return { node: last, at: last.data.length };
    const end = box.querySelector('br[data-end]');
    if (end?.parentNode) return { node: end.parentNode, at: [...end.parentNode.childNodes].indexOf(end) };
    return { node: box, at: 0 };
  }

  function focused(): boolean {
    return owner.activeElement === box;
  }

  /** Reads the selection from the DOM when the box has it. */
  function readSelection(): void {
    if (!focused()) return;
    const selection = owner.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const anchor = offsetOf(selection.anchorNode!, selection.anchorOffset);
    const focus = offsetOf(selection.focusNode!, selection.focusOffset);
    start = Math.min(anchor, focus);
    end = Math.max(anchor, focus);
  }

  /** Puts the selection the box holds into the DOM. */
  function showSelection(): void {
    if (!focused()) return;
    const selection = owner.getSelection();
    if (!selection) return;
    const a = pointOf(start);
    const b = pointOf(end);
    const range = owner.createRange();
    range.setStart(a.node, a.at);
    range.setEnd(b.node, b.at);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // --- changes ----------------------------------------------------------------

  function remember(kind: string): void {
    const now = Date.now();
    const merge = kind !== 'other' && kind === lastKind && now - lastAt < MERGE_MS;
    lastKind = kind;
    lastAt = now;
    if (merge) return;
    undo.push({ text, start, end });
    if (undo.length > UNDO_LIMIT) undo.shift();
    redo.length = 0;
  }

  /** Replaces a range with text, as the reader did; the caret goes after it. */
  function replace(from: number, to: number, insert: string, kind: string): void {
    if (from === to && insert === '') return;
    remember(kind);
    text = text.slice(0, from) + insert + text.slice(to);
    start = end = from + insert.length;
    draw();
    showSelection();
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function restore(from: Snapshot[], to: Snapshot[]): void {
    const back = from.pop();
    if (!back) return;
    to.push({ text, start, end });
    text = back.text;
    start = back.start;
    end = back.end;
    lastKind = '';
    draw();
    showSelection();
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /** The range of text an input event is about to change. */
  function target(event: InputEvent): { from: number; to: number } {
    const ranges = event.getTargetRanges?.() ?? [];
    const range = ranges[0];
    if (range) {
      const a = offsetOf(range.startContainer, range.startOffset);
      const b = offsetOf(range.endContainer, range.endOffset);
      return { from: Math.min(a, b), to: Math.max(a, b) };
    }
    readSelection();
    return { from: start, to: end };
  }

  /**
   * What a deletion with nothing selected takes, worked out on the text: the
   * range the browser offers is of a DOM it is about to see redrawn, and is
   * not to be trusted. A character is a whole one as the reader sees it; a
   * word is a word as the language divides them, the spaces before it with it.
   */
  function reach(at: number, type: string): { from: number; to: number } | undefined {
    const back = type.endsWith('Backward');
    const lineStart = text.lastIndexOf('\n', at - 1) + 1;
    const lineEnd = ((): number => { const next = text.indexOf('\n', at); return next < 0 ? text.length : next; })();
    if (/Line(Backward|Forward)$/.test(type)) {
      if (back) return { from: at > lineStart ? lineStart : Math.max(0, at - 1), to: at };
      return { from: at, to: at < lineEnd ? lineEnd : Math.min(text.length, at + 1) };
    }
    const word = /^deleteWord/.test(type);
    if (!word && type !== 'deleteContentBackward' && type !== 'deleteContentForward') return undefined;
    const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
    const pieces = Segmenter
      ? [...new Segmenter(undefined, { granularity: word ? 'word' : 'grapheme' }).segment(text)]
        .map(one => ({ from: one.index, to: one.index + one.segment.length, space: /^[ \t\u3000]+$/.test(one.segment) }))
      : [...text].reduce<{ from: number; to: number; space: boolean }[]>((all, ch) => {
        const from = all.length === 0 ? 0 : all[all.length - 1]!.to;
        all.push({ from, to: from + ch.length, space: /[ \t\u3000]/.test(ch) });
        return all;
      }, []);
    if (back) {
      let index = pieces.findIndex(one => one.to >= at) ;
      if (index < 0) index = pieces.length - 1;
      if (pieces[index] && pieces[index]!.from >= at) index--;
      if (index < 0) return undefined;
      let from = pieces[index]!.from;
      // A word goes with the spaces after it, on the same line.
      if (word && pieces[index]!.space && index > 0 && text[pieces[index - 1]!.to - 1] !== '\n') from = pieces[index - 1]!.from;
      return { from, to: at };
    }
    let index = pieces.findIndex(one => one.to > at);
    if (index < 0) return undefined;
    let to = pieces[index]!.to;
    if (word && pieces[index]!.space && pieces[index + 1] && text[pieces[index + 1]!.from] !== '\n') to = pieces[index + 1]!.to;
    return { from: at, to };
  }

  box.addEventListener('beforeinput', event => {
    if (event.isComposing || event.inputType === 'insertCompositionText') return;
    const type = event.inputType;
    readSelection();
    if (type === 'historyUndo') { event.preventDefault(); restore(undo, redo); return; }
    if (type === 'historyRedo') { event.preventDefault(); restore(redo, undo); return; }
    if (type.startsWith('format')) { event.preventDefault(); return; }
    if (type === 'insertParagraph' || type === 'insertLineBreak') {
      event.preventDefault();
      replace(start, end, '\n', 'other');
      return;
    }
    if (type.startsWith('insert')) {
      event.preventDefault();
      const data = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
      // What is put in takes the place of the selection; only a drop goes where it was let go.
      const { from, to } = type === 'insertFromDrop' ? target(event) : { from: start, to: end };
      replace(from, to, data.replace(/\r\n?/g, '\n'), type === 'insertText' && !/\s/.test(data) ? 'type' : 'other');
      return;
    }
    if (type.startsWith('delete')) {
      event.preventDefault();
      if (type === 'deleteByDrag') return;
      // A selection goes as it is.
      const { from, to } = start !== end ? { from: start, to: end } : reach(start, type) ?? target(event);
      replace(from, to, '', type === 'deleteContentBackward' || type === 'deleteContentForward' ? 'delete' : 'other');
    }
  });

  box.addEventListener('compositionstart', () => {
    composing = true;
    readSelection();
    remember('other');
    if (start !== end || !(start === 0 || text[start - 1] === '\n')) return;
    const selection = owner.getSelection();
    if (!selection) return;
    const at = pointOf(start);
    let mark: Text;
    if (at.node.nodeType === 3) {
      mark = at.node as Text;
      mark.insertData(at.at, MARK);
    } else {
      mark = owner.createTextNode(MARK);
      at.node.insertBefore(mark, at.node.childNodes[at.at] ?? null);
    }
    hold = mark;
    const caret = at.node.nodeType === 3 ? at.at + 1 : 1;
    selection.setBaseAndExtent(mark, caret, mark, caret);
  });
  box.addEventListener('compositionend', () => {
    composing = false;
    // The browser has written the composed text into the DOM; it is the text now.
    const written = readDom();
    // Where the caret goes is worked out on the text, not asked of the DOM: at
    // this moment some browsers still hold the caret where it was before the
    // composition. What was composed took the place of the selection at its
    // start, so the caret is after it.
    const kept = text.length - (end - start);
    const composed = written.length - kept;
    const intact = composed >= 0 && written.startsWith(text.slice(0, start)) && written.endsWith(text.slice(end));
    const selection = owner.getSelection();
    const asked = selection && selection.rangeCount > 0 ? offsetOf(selection.focusNode!, selection.focusOffset) : undefined;
    hold = undefined;
    text = written;
    start = end = Math.min(intact ? start + composed : asked ?? text.length, text.length);
    draw();
    showSelection();
    box.dispatchEvent(new Event('input', { bubbles: true }));
    // The browser may still move the caret as it closes the composition; once
    // it has, the caret goes where the text says, unless the reader has moved on.
    const settled = text;
    const caret = start;
    setTimeout(() => {
      if (composing || text !== settled || !focused()) return;
      start = end = caret;
      showSelection();
    }, 0);
  });
  // Anything that reached the DOM some other way (a command run on the page)
  // is taken in the same way, and drawn again.
  box.addEventListener('input', event => {
    if (composing || (event as InputEvent).isComposing || !event.isTrusted) return;
    const written = readDom();
    if (written === text) return;
    const selection = owner.getSelection();
    const caret = selection && selection.rangeCount > 0 ? offsetOf(selection.focusNode!, selection.focusOffset) : text.length;
    remember('other');
    text = written;
    start = end = Math.min(caret, text.length);
    draw();
    showSelection();
  }, true);

  box.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const key = event.key.toLowerCase();
    const command = (event.ctrlKey || event.metaKey) && !event.altKey;
    // The browser's own up and down skips the empty lines (a line that is only
    // its break); across them the caret is moved on the text.
    if ((key === 'arrowup' || key === 'arrowdown') && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      readSelection();
      if (start === end) {
        const lineStart = text.lastIndexOf('\n', start - 1) + 1;
        const next = text.indexOf('\n', start);
        let to: number | undefined;
        if (key === 'arrowup' && lineStart > 0) {
          const above = lineStart < 2 ? 0 : text.lastIndexOf('\n', lineStart - 2) + 1;
          // Onto an empty line, or from the start of a line (which is the first row of it).
          if (above === lineStart - 1 || start === lineStart) to = above;
        } else if (key === 'arrowdown' && next >= 0) {
          const below = next + 1;
          const after = text.indexOf('\n', below);
          if (below === (after < 0 ? text.length : after)) to = below;
        }
        if (to !== undefined) {
          event.preventDefault();
          start = end = to;
          showSelection();
          box.dispatchEvent(new Event('select', { bubbles: true }));
          return;
        }
      }
    }
    if (command && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) restore(redo, undo); else restore(undo, redo);
    } else if (command && key === 'y') {
      event.preventDefault();
      restore(redo, undo);
    }
  });

  // What is copied is the Markdown, not the look it has here.
  box.addEventListener('copy', event => {
    readSelection();
    if (start === end || !event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', text.slice(start, end));
  });
  box.addEventListener('cut', event => {
    readSelection();
    if (start === end || !event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', text.slice(start, end));
    replace(start, end, '', 'other');
  });
  // Text is moved by cut and paste; a drag inside the box would be two edits
  // the browser makes in an order the box cannot follow.
  box.addEventListener('dragstart', event => event.preventDefault());

  // The textarea's `select` event, for a selection the reader moved.
  const onSelection = (): void => {
    if (!box.isConnected) { owner.removeEventListener('selectionchange', onSelection); return; }
    if (!focused() || composing) return;
    const was = `${start},${end}`;
    readSelection();
    if (`${start},${end}` !== was) box.dispatchEvent(new Event('select', { bubbles: true }));
  };
  owner.addEventListener('selectionchange', onSelection);

  // --- the textarea's face ----------------------------------------------------

  const focus = HTMLElement.prototype.focus;
  Object.defineProperties(box, {
    value: {
      get: () => (composing ? readDom() : text),
      set: (next: string) => {
        text = String(next).replace(/\r\n?/g, '\n');
        start = end = text.length;
        undo.length = 0;
        redo.length = 0;
        lastKind = '';
        draw();
        showSelection();
      },
    },
    selectionStart: {
      get: () => { if (!composing) readSelection(); return start; },
      set: (next: number) => { box.setSelectionRange(next, Math.max(next, end)); },
    },
    selectionEnd: {
      get: () => { if (!composing) readSelection(); return end; },
      set: (next: number) => { box.setSelectionRange(Math.min(start, next), next); },
    },
    setSelectionRange: {
      value: (from: number, to: number) => {
        const clamp = (n: number): number => Math.max(0, Math.min(text.length, Math.floor(Number(n) || 0)));
        start = clamp(from);
        end = Math.max(start, clamp(to));
        showSelection();
      },
    },
    select: {
      value: () => { start = 0; end = text.length; showSelection(); },
    },
    setRangeText: {
      value: (insert: string, from?: number, to?: number, mode: SelectionMode = 'preserve') => {
        if (!composing) readSelection();
        const a = from ?? start;
        const b = to ?? end;
        if (a > b) throw new RangeError('The start is after the end.');
        const was = { start, end };
        remember('other');
        const added = String(insert).replace(/\r\n?/g, '\n');
        text = text.slice(0, a) + added + text.slice(b);
        const delta = added.length - (b - a);
        const after = a + added.length;
        if (mode === 'select') { start = a; end = after; }
        else if (mode === 'start') { start = end = a; }
        else if (mode === 'end') { start = end = after; }
        else {
          const move = (n: number, isEnd: boolean): number =>
            n > b ? n + delta : n > a ? (isEnd ? after : a) : n;
          start = move(was.start, false);
          end = move(was.end, true);
        }
        draw();
        showSelection();
      },
    },
    focus: {
      value: (options?: FocusOptions) => {
        focus.call(box, options);
        showSelection();
      },
    },
  });

  draw();
  return box;
}

/** True for the Markdown box, which takes text through its own methods rather than the browser's commands. */
export function isMarkdownBox(node: unknown): node is TextBox {
  return node instanceof Object && 'classList' in node && (node as HTMLElement).classList.contains(MARKDOWN_BOX);
}

/**
 * Types text into a box where its selection is, so that undo in the box takes
 * it back: a textarea through the browser's own insertion, the Markdown box
 * through its own. The box hears an `input` event either way.
 */
export function typeInto(owner: Document, box: TextBox, insert: string): void {
  if (isMarkdownBox(box) || !owner.execCommand('insertText', false, insert)) {
    box.setRangeText(insert, box.selectionStart, box.selectionEnd, 'end');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
