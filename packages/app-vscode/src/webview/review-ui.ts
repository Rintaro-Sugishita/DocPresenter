// The editing and review modes, on the VS Code shell's screen.
//
// Editing is what the editor always was. Reading (review) is the same page with
// nothing offering to change the file: text is selected rather than opened,
// comments are marked where they are now, listed beside the page, and a new
// one is made on a selection. While editing, a comment is made on what is
// selected in the source box open, and in either mode on a shape of a drawing,
// from the menu on it.
//
// The comments are shown as bubbles that stay on the page — beside the words,
// or beside the shape — and can be switched off when they are in the way; in
// the editing mode that takes the marks off too. Both choices are remembered
// per editor, as VS Code keeps a WebView's state. None of it reaches a PDF or
// a slide.

import {
  EDITOR_MESSAGES, attachReviewCards, cellAnchor, clearReviews, hasBubbles, layoutBubbles, nodeAnchor, paintReviews, selectionAnchor,
  tagChips,
  type PlacedNote, type ReviewNote, type SheetView,
} from '@docpresenter/editor';
import type { Locale, MenuItem } from '@docpresenter/base';
import { withContext } from '@docpresenter/base';
import { tagsOf, withTag } from '@docpresenter/markdown';
import { inWorkspace } from '../paths.js';
import { VSCODE_MESSAGES } from '../messages.js';
import type { FromView } from '../protocol.js';

/** How long a change to a review file is waited for before its buttons are given back (ms). */
const ANSWER_WAIT = 10_000;

export type Mode = 'edit' | 'view';

/** What a new comment is about: where, how exactly, and the words, to show on the form. */
type Found = NonNullable<ReturnType<typeof selectionAnchor>>;

interface Saved { mode?: Mode; marks?: boolean; panel?: boolean; panelWidth?: number }

/** How wide the list beside the page can be made, in pixels. */
const PANEL_WIDTH = { min: 200, initial: 280, max: 900 } as const;

export interface ReviewUiOptions {
  readonly send: (message: FromView) => void;
  /** A workspace file as the screen holds it now, read as LF. */
  readonly read: (path: string) => string | undefined;
  readonly documentPath: () => string;
  readonly locale: () => Locale;
  readonly view: () => SheetView | undefined;
  /** The tags the repository offers for comments (`review: tags:` in its settings). */
  readonly tags?: (() => readonly string[]) | undefined;
  readonly state: { get(): Saved | undefined; set(state: Saved): void };
}

export function createReviewUi(options: ReviewUiOptions) {
  const bar = document.querySelector<HTMLElement>('.dp-export');
  const modeButtons = [...document.querySelectorAll<HTMLButtonElement>('.dp-modes button[data-mode]')];
  const marksLabel = document.querySelector<HTMLLabelElement>('.dp-marks');
  const marksBox = marksLabel?.querySelector<HTMLInputElement>('input') ?? null;
  const panel = document.querySelector<HTMLElement>('.dp-review-panel');
  const panelButton = document.querySelector<HTMLButtonElement>('.dp-panel-toggle');
  const editor = document.getElementById('editor')!;
  const t = () => VSCODE_MESSAGES.in(options.locale());

  const saved = options.state.get() ?? {};
  let mode: Mode = saved.mode === 'view' ? 'view' : 'edit';
  let marks = saved.marks !== false;
  /** Whether the list beside the page is open, while reading with the comments shown. */
  let panelOpen = saved.panel !== false;
  /** The edge the list is widened by, made once. */
  let grip: HTMLElement | undefined;
  let panelWidth = clampWidth(saved.panelWidth ?? PANEL_WIDTH.initial);
  let notes: readonly ReviewNote[] = [];
  let placed: PlacedNote[] = [];
  let page: HTMLElement | undefined;
  /** The tag the list is narrowed to, if it is. */
  let filter: string | undefined;

  /** The tags to choose from: the repository's, then any others the comments already carry. */
  const candidates = (): string[] => {
    const out = [...(options.tags?.() ?? [])];
    for (const note of notes) for (const tag of note.tags ?? []) if (!out.includes(tag)) out.push(tag);
    return out;
  };

  // With the bubbles on, the comment is already on the page; the card under
  // the pointer is for when they are off.
  attachReviewCards(editor, () => (bubbles() ? [] : placed), options.locale());

  const remember = (): void => options.state.set({ mode, marks, panel: panelOpen, panelWidth });
  const showing = (): boolean => !!bar && (mode === 'view' || marks);
  /** Whether the comments stay on the page as bubbles. The same switch as the marks. */
  const bubbles = (): boolean => !!bar && marks;

  /** Marks the notes on the page as it is drawn now, and lists them. */
  function paint(next?: HTMLElement): void {
    if (next) page = next;
    // The list is drawn again even with no page yet: it is what holds the
    // buttons waiting for the comments to come back.
    if (!page) { list(); return; }
    placed = showing() ? paintReviews(page, notes, { documentPath: options.documentPath(), read: options.read, locale: options.locale() }) : [];
    if (!showing()) clearReviews(page);
    list();
    layout();
  }

  // The bubbles are placed from where things are on screen, so they are
  // placed again whenever that may have moved: a redraw, a zoom, another
  // sheet, a narrower window.
  let pending = false;
  function layout(): void {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (!page || !page.isConnected) return;
      const pane = page.parentElement;
      const shown = bubbles() ? placed.filter(one => one.shown) : [];
      // The list beside the page says what each comment is: on the page, a
      // tab is enough to say one is there.
      const compact = !!panel && !panel.hidden;
      // Room beside the page only for bubbles on the sheets showing now.
      pane?.classList.toggle('dp-with-bubbles', shown.length > 0 && hasBubbles(page, shown));
      pane?.classList.toggle('dp-bubbles-compact', compact);
      layoutBubbles(page, shown, { locale: options.locale(), onPick: key => pick(key), compact });
    });
  }
  const watcher = new ResizeObserver(() => layout());
  watcher.observe(editor);
  let watched: HTMLElement | undefined;
  const watchPage = (): void => {
    if (!page || watched === page) return;
    if (watched) watcher.unobserve(watched);
    watched = page;
    watcher.observe(page);
  };

  /** A bubble pressed: its entry in the list, in the review mode. */
  function pick(key: string): void {
    if (mode !== 'view' || !panel) return;
    // Pressed while the list is shut: it opens, to show the entry.
    if (panel.hidden && marks) { panelOpen = true; remember(); list(); }
    // Narrowed to a tag the comment does not carry, the list shows everything again.
    const note = placed.find(one => one.note.key === key)?.note;
    if (filter !== undefined && !(note?.tags ?? []).includes(filter)) { filter = undefined; list(); }
    const entry = [...panel.querySelectorAll<HTMLElement>('.dp-review-entry')].find(one => one.dataset['key'] === key);
    entry?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    entry?.classList.remove('dp-review-flash');
    void entry?.getBoundingClientRect();
    entry?.classList.add('dp-review-flash');
  }

  /**
   * The panel beside the page: every comment on the document, in review mode,
   * while the comments are shown. The reader can shut it and open it again
   * from the bar.
   */
  function list(): void {
    if (panelButton) {
      panelButton.hidden = mode !== 'view' || !marks;
      panelButton.setAttribute('aria-pressed', String(panelOpen));
    }
    if (!panel) return;
    grip ??= resizer();
    grip.title = t()('vscode.review.panelResize');
    if (grip.nextSibling !== panel) panel.before(grip);
    const was = panel.hidden;
    panel.hidden = mode !== 'view' || !marks || !panelOpen;
    grip.hidden = panel.hidden;
    // The page is narrower or wider now: the bubbles are placed again.
    if (was !== panel.hidden) layout();
    if (panel.hidden) return;
    const heading = document.createElement('h2');
    const title = document.createElement('span');
    title.textContent = t()('vscode.review.panel', { count: notes.length });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'dp-review-close';
    close.textContent = '×';
    close.title = t()('vscode.review.panelClose');
    close.setAttribute('aria-label', t()('vscode.review.panelClose'));
    close.addEventListener('click', () => setPanel(false));
    heading.append(title, close);
    // Narrowing by tag: only the tags the comments here carry.
    const used = candidates().filter(tag => notes.some(note => (note.tags ?? []).includes(tag)));
    if (filter !== undefined && !used.includes(filter)) filter = undefined;
    const filters = document.createElement('div');
    filters.className = 'dp-review-filter';
    if (used.length > 0) {
      const chip = (label: string, value: string | undefined): HTMLButtonElement => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.setAttribute('aria-pressed', String(filter === value));
        button.addEventListener('click', () => { filter = value; list(); });
        return button;
      };
      filters.append(chip(t()('vscode.review.tagAll'), undefined), ...used.map(tag => chip(tag, tag)));
    }
    const items = placed.filter(({ note }) => filter === undefined || (note.tags ?? []).includes(filter)).map(({ note, state, shown }) => {
      const item = document.createElement('div');
      item.className = 'dp-review-entry';
      item.dataset['state'] = state;
      item.dataset['key'] = note.key;
      const head = document.createElement('div');
      head.className = 'dp-review-head';
      head.textContent = [`#${note.id}`, note.author, statusLabel(note.status)].filter(Boolean).join('　');
      const body = document.createElement('div');
      body.textContent = note.body;
      item.append(head);
      if (note.tags && note.tags.length > 0) item.append(tagChips(document, note.tags));
      item.append(body);
      const said = state === 'lost' ? t()('vscode.review.lost')
        : state === 'changed' ? t()('vscode.review.changed')
          : !shown ? t()('vscode.review.notShown') : undefined;
      if (said) {
        const warn = document.createElement('div');
        warn.className = 'dp-review-note';
        warn.textContent = said;
        item.append(warn);
      }
      item.append(controls(note));
      item.addEventListener('click', () => reveal(note.key));
      return item;
    });
    const empty = document.createElement('p');
    empty.textContent = t()('vscode.review.panelEmpty');
    panel.style.flexBasis = `${panelWidth}px`;
    panel.replaceChildren(heading, ...(used.length > 0 ? [filters] : []), ...(items.length > 0 ? items : [empty]));
  }

  /**
   * The edge of the list that is dragged to make it wider or narrower. The
   * width is remembered with the rest of the editor's state; a double press
   * puts it back.
   *
   * It stands beside the list, not in it: inside, it scrolled away with the
   * comments, and a redraw while it was dragged took it out of the hand.
   */
  function resizer(): HTMLElement {
    const edge = document.createElement('div');
    edge.className = 'dp-review-resize';
    edge.setAttribute('role', 'separator');
    edge.setAttribute('aria-orientation', 'vertical');
    edge.addEventListener('pointerdown', event => {
      if (!panel || event.button !== 0) return;
      event.preventDefault();
      edge.setPointerCapture(event.pointerId);
      const from = { x: event.clientX, width: panel.getBoundingClientRect().width };
      document.body.classList.add('dp-resizing');
      const move = (next: PointerEvent): void => {
        panelWidth = clampWidth(from.width + (from.x - next.clientX));
        panel.style.flexBasis = `${panelWidth}px`;
        layout();
      };
      const up = (): void => {
        edge.removeEventListener('pointermove', move);
        edge.removeEventListener('pointerup', up);
        edge.removeEventListener('pointercancel', up);
        document.body.classList.remove('dp-resizing');
        remember();
      };
      edge.addEventListener('pointermove', move);
      edge.addEventListener('pointerup', up);
      edge.addEventListener('pointercancel', up);
    });
    edge.addEventListener('dblclick', () => {
      panelWidth = PANEL_WIDTH.initial;
      if (panel) panel.style.flexBasis = `${panelWidth}px`;
      remember();
      layout();
    });
    return edge;
  }

  /**
   * The tags to choose for a comment: one button for each the repository
   * offers (pressed while chosen), and a field for one it does not.
   */
  function tagPicker(chosen: readonly string[], onChange: (tags: string[]) => void): HTMLElement {
    const row = document.createElement('div');
    row.className = 'dp-review-tag-picker';
    let now = [...chosen];
    const draw = (): void => {
      const all = [...candidates(), ...now.filter(tag => !candidates().includes(tag))];
      const buttons = all.map(tag => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dp-review-tag-toggle';
        button.textContent = tag;
        button.setAttribute('aria-pressed', String(now.includes(tag)));
        button.addEventListener('click', () => {
          now = now.includes(tag) ? now.filter(one => one !== tag) : withTag(now, tag);
          draw();
          onChange(now);
        });
        return button;
      });
      const field = document.createElement('input');
      field.type = 'text';
      field.className = 'dp-review-tag-new';
      field.placeholder = t()('vscode.review.tagAdd');
      field.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        event.stopPropagation();
        // Several at once, parted by commas; `キー: 値` puts that key's value in place of the one it had.
        const typed = tagsOf(field.value).filter(tag => !now.includes(tag));
        if (typed.length === 0) { field.value = ''; return; }
        for (const tag of typed) now = withTag(now, tag);
        draw();
        onChange(now);
        row.querySelector<HTMLInputElement>('.dp-review-tag-new')?.focus();
      });
      row.replaceChildren(...buttons, field);
    };
    draw();
    return row;
  }

  /**
   * Buttons held while the extension writes the review file. The comments
   * it sends back redraw the list, and these with it; should they not come,
   * the buttons are given back with a word, rather than left held for good.
   */
  function awaitAnswer(where: HTMLElement, held: readonly HTMLButtonElement[]): void {
    setTimeout(() => {
      if (!where.isConnected) return;
      for (const button of held) button.disabled = false;
      if (where.querySelector('.dp-review-no-answer')) return;
      const word = document.createElement('p');
      word.className = 'dp-review-no-answer';
      word.setAttribute('role', 'alert');
      word.textContent = t()('vscode.review.noAnswer');
      where.append(word);
    }, ANSWER_WAIT);
  }

  /**
   * The engineer's part of a comment: its state, and the answer. Both are
   * written into the review file by the host, as the lines they are.
   */
  function controls(note: ReviewNote): HTMLElement {
    const box = document.createElement('div');
    box.className = 'dp-review-controls';
    // The state and the answer are the panel's own; only the rest of the entry
    // leads to the mark. Stopped here, before a button replaced by what it
    // opens has left the page and can no longer say where it was.
    box.addEventListener('click', event => event.stopPropagation());
    const label = document.createElement('label');
    label.className = 'dp-review-status';
    label.append(`${t()('vscode.review.statusLabel')} `);
    const select = document.createElement('select');
    for (const status of ['open', 'resolved', 'wontfix', 'question'] as const) {
      const option = document.createElement('option');
      option.value = status;
      option.textContent = statusLabel(status);
      option.selected = note.status === status;
      select.append(option);
    }
    if (!['open', 'resolved', 'wontfix', 'question'].includes(note.status)) {
      const option = document.createElement('option');
      option.value = note.status;
      option.textContent = statusLabel(note.status);
      option.selected = true;
      select.prepend(option);
    }
    select.addEventListener('change', () => {
      options.send({ kind: 'review-update', round: note.round, id: note.id, status: select.value });
    });
    label.append(select);

    const answer = document.createElement('div');
    answer.className = 'dp-review-answer';
    const show = (): void => {
      answer.replaceChildren();
      if (note.reply) {
        const text = document.createElement('div');
        text.className = 'dp-review-reply';
        text.textContent = note.reply;
        answer.append(text);
      }
      const write = document.createElement('button');
      write.type = 'button';
      write.textContent = t()(note.reply ? 'vscode.review.editReply' : 'vscode.review.writeReply');
      write.addEventListener('click', edit);
      answer.append(write);
    };
    const edit = (): void => {
      const area = document.createElement('textarea');
      area.value = note.reply ?? '';
      area.placeholder = t()('vscode.review.replyLabel');
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'dp-review-save';
      save.textContent = t()('vscode.review.save');
      save.title = t()('vscode.review.submitKey');
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = t()('vscode.review.cancel');
      save.addEventListener('click', () => {
        options.send({ kind: 'review-update', round: note.round, id: note.id, reply: area.value });
      });
      cancel.addEventListener('click', show);
      area.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); show(); }
        // Ctrl+Enter (⌘+Enter) saves, so the answer can be finished without the mouse.
        if (isSubmitKey(event)) { event.preventDefault(); save.click(); }
      });
      const buttons = document.createElement('div');
      buttons.className = 'dp-review-buttons';
      buttons.append(cancel, save);
      answer.replaceChildren(area, buttons);
      area.focus();
    };
    show();
    // The words of the comment itself, corrected: a slip in what was written,
    // or a note of one's own put better. Written over the `body:` line alone.
    const fix = document.createElement('button');
    fix.type = 'button';
    fix.className = 'dp-review-fix';
    fix.textContent = t()(note.type === 'comment' ? 'vscode.review.editComment' : 'vscode.review.editBody');
    fix.addEventListener('click', () => {
      const editing = document.createElement('div');
      editing.className = 'dp-review-fixing';
      const area = document.createElement('textarea');
      area.value = note.body;
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'dp-review-save';
      save.textContent = t()('vscode.review.save');
      save.title = t()('vscode.review.submitKey');
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = t()('vscode.review.cancel');
      const back = (): void => { editing.replaceWith(fix); fix.focus(); };
      save.addEventListener('click', () => {
        const body = area.value.trim();
        if (body === '') { area.focus(); return; }
        if (body === note.body.trim()) { back(); return; }
        save.disabled = cancel.disabled = true;
        options.send({ kind: 'review-update', round: note.round, id: note.id, body });
        awaitAnswer(editing, [save, cancel]);
      });
      cancel.addEventListener('click', back);
      area.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); back(); }
        if (isSubmitKey(event)) { event.preventDefault(); save.click(); }
      });
      const buttons = document.createElement('div');
      buttons.className = 'dp-review-buttons';
      buttons.append(cancel, save);
      editing.append(area, buttons);
      fix.replaceWith(editing);
      area.focus();
    });
    // Asked here, on the page, before anything is sent: a comment is the record
    // of what a reviewer said, and one click is too near to a slip. Asked in
    // the page rather than in VS Code's dialog, which the system draws in its
    // own colours rather than the theme's.
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'dp-review-delete';
    remove.textContent = t()('vscode.review.delete');
    remove.addEventListener('click', () => {
      const ask = document.createElement('div');
      ask.className = 'dp-review-confirm';
      ask.setAttribute('role', 'alertdialog');
      const question = document.createElement('div');
      question.className = 'dp-review-confirm-ask';
      question.textContent = t()('vscode.review.deleteAsk', { path: note.round, id: note.id });
      const detail = document.createElement('div');
      detail.className = 'dp-review-confirm-detail';
      detail.textContent = t()('vscode.review.deleteDetail');
      const keep = document.createElement('button');
      keep.type = 'button';
      keep.textContent = t()('vscode.review.cancel');
      const yes = document.createElement('button');
      yes.type = 'button';
      yes.className = 'dp-review-confirm-yes';
      yes.textContent = t()('vscode.review.deleteDo');
      const buttons = document.createElement('div');
      buttons.className = 'dp-review-buttons';
      buttons.append(keep, yes);
      ask.append(question, detail, buttons);
      const back = (): void => { ask.replaceWith(remove); remove.focus(); };
      keep.addEventListener('click', back);
      yes.addEventListener('click', () => {
        yes.disabled = keep.disabled = true;
        options.send({ kind: 'review-delete', round: note.round, id: note.id });
        awaitAnswer(ask, [yes, keep]);
      });
      ask.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); back(); } });
      remove.replaceWith(ask);
      // Focus starts on the safe answer, as a dialog would put it.
      keep.focus();
    });
    const tags = document.createElement('div');
    tags.className = 'dp-review-tag-row';
    tags.append(`${t()('vscode.review.tagLabel')} `, tagPicker(note.tags ?? [], next => {
      options.send({ kind: 'review-update', round: note.round, id: note.id, tags: next });
    }));
    box.append(label, tags, answer, fix, remove);
    return box;
  }

  /** Brings a comment's mark into view, switching to the sheet it is on. */
  function reveal(key: string): void {
    if (!page) return;
    const find = (): HTMLElement | null => page!.querySelector<HTMLElement>(`[data-review~="${CSS.escape(key)}"]`);
    let mark = find();
    if (!mark) return;
    const sheet = mark.closest<HTMLElement>('.dp-sheet');
    const index = Number(sheet?.dataset['sheet']);
    if (sheet?.hidden && index > 0) { options.view()?.select(index); mark = find(); }
    mark?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    mark?.classList.remove('dp-review-flash');
    void mark?.getBoundingClientRect();
    mark?.classList.add('dp-review-flash');
  }

  /** A status in the screen's language; one the review model does not name, as written. */
  function statusLabel(status: string): string {
    const known = ['open', 'resolved', 'wontfix', 'question', 'orphaned'] as const;
    const key = known.find(one => one === status);
    return key ? EDITOR_MESSAGES.in(options.locale())(`editor.review.status.${key}`) : status;
  }

  function setMode(next: Mode): void {
    mode = next;
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset['mode'] === mode));
    options.view()?.setReadOnly(mode === 'view');
    closeAdd();
    remember();
    paint();
  }

  function setPanel(open: boolean): void {
    panelOpen = open;
    remember();
    list();
  }

  for (const button of modeButtons) button.addEventListener('click', () => setMode(button.dataset['mode'] as Mode));
  panelButton?.addEventListener('click', () => setPanel(!panelOpen));
  marksBox?.addEventListener('change', () => { marks = marksBox.checked; remember(); paint(); });
  if (marksBox) marksBox.checked = marks;

  // --- a new comment, on a selection ------------------------------------------

  let addButton: HTMLButtonElement | undefined;
  let form: HTMLFormElement | undefined;
  function closeAdd(): void { addButton?.remove(); addButton = undefined; form?.remove(); form = undefined; }

  /** The button that offers a comment on what was found, beside where it is. */
  function offer(found: Found, rect: DOMRect): void {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dp-review-add';
    button.textContent = t()(mode === 'edit' ? 'vscode.review.addComment' : 'vscode.review.addButton');
    button.style.left = `${Math.max(4, Math.min(rect.right, window.innerWidth - 120))}px`;
    button.style.top = `${Math.max(4, rect.top - 32)}px`;
    // Pressing it must not take the selection away from what it is about.
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => openForm(found, rect));
    document.body.append(button);
    addButton = button;
  }

  /**
   * While editing, the page is not selected but opened: a block is its source
   * in a box. What is selected there is a range of the file already, as long
   * as the box still says what the file says.
   */
  function sourceFound(): Found | undefined {
    const at = options.view()?.sourceSelection();
    if (!at) return undefined;
    const file = at.path === undefined ? options.documentPath() : inWorkspace(options.documentPath(), at.path);
    return {
      anchor: withContext({ file, start: at.start, end: at.end, quote: at.text }, options.read(file) ?? ''),
      precision: 'text',
      marked: at.text,
    };
  }

  const settle = (event: Event): void => {
    if (form) return;
    if (event instanceof KeyboardEvent && !event.shiftKey && !event.key.startsWith('Arrow') && event.key !== 'Shift') {
      // Typing: the button would only be in the way.
      addButton?.remove();
      addButton = undefined;
      return;
    }
    // After the browser has settled the selection.
    setTimeout(() => {
      addButton?.remove();
      addButton = undefined;
      if (mode === 'view') {
        const selection = window.getSelection();
        const found = selectionAnchor(selection, options.documentPath(), options.read);
        if (found && selection) offer(found, selection.getRangeAt(0).getBoundingClientRect());
        return;
      }
      const box = (event.target as Element | null)?.closest?.('.dp-block-source');
      const found = box ? sourceFound() : undefined;
      if (box && found) offer(found, box.getBoundingClientRect());
    }, 0);
  };
  editor.addEventListener('mouseup', settle);
  editor.addEventListener('keyup', settle);

  /** The line on the menu of a drawing's shape that makes a comment on it. */
  function figureMenu(target: Element): readonly MenuItem[] {
    if (!bar || form) return [];
    const cell = cellMenu(target);
    if (cell.length > 0) return cell;
    const found = nodeAnchor(target, options.documentPath(), options.read);
    if (!found) return [];
    const rect = (target.closest('[data-node]') ?? target).getBoundingClientRect();
    return [{
      label: t()(mode === 'edit' ? 'vscode.review.addOnShape' : 'vscode.review.reviewOnShape'),
      run: () => openForm(found, rect),
    }];
  }

  /** The line on the menu of a table's cell that makes a comment on that cell. */
  function cellMenu(target: Element): readonly MenuItem[] {
    if (!bar || form) return [];
    const found = cellAnchor(target, options.documentPath(), options.read);
    if (!found) return [];
    const rect = (target.closest('td, th') ?? target).getBoundingClientRect();
    return [{
      label: t()(mode === 'edit' ? 'vscode.review.addOnCell' : 'vscode.review.reviewOnCell'),
      run: () => openForm(found, rect),
    }];
  }

  function openForm(found: Found, at: DOMRect): void {
    addButton?.remove();
    addButton = undefined;
    const box = document.createElement('form');
    box.className = 'dp-review-form';
    const on = document.createElement('div');
    on.className = 'dp-review-on';
    on.textContent = t()('vscode.review.on', { words: found.marked.replace(/\s+/g, ' ').slice(0, 60) });
    const area = document.createElement('textarea');
    // Made while editing, it is the author's own note: shown on the screen and
    // never put in a PDF. Made while reading, it is a review finding, which is.
    const asComment = mode === 'edit';
    area.placeholder = t()(asComment ? 'vscode.review.commentPlaceholder' : 'vscode.review.placeholder');
    const buttons = document.createElement('div');
    buttons.className = 'dp-review-buttons';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = t()('vscode.review.cancel');
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.textContent = t()('vscode.review.submit');
    ok.title = t()('vscode.review.submitKey');
    buttons.append(cancel, ok);
    let chosen: string[] = [];
    const tags = tagPicker([], next => { chosen = next; });
    box.append(on, area, tags, buttons);
    box.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - 330))}px`;
    box.style.top = `${Math.min(at.bottom + 8, window.innerHeight - 180)}px`;
    cancel.addEventListener('click', closeAdd);
    box.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); closeAdd(); }
      // Ctrl+Enter (⌘+Enter) adds it, so a comment can be written without the mouse.
      if (isSubmitKey(event)) { event.preventDefault(); box.requestSubmit(); }
    });
    box.addEventListener('submit', event => {
      event.preventDefault();
      const body = area.value.trim();
      if (body === '') { area.focus(); return; }
      options.send({
        kind: 'review-add', anchor: found.anchor, precision: found.precision, body,
        ...(asComment ? { type: 'comment' as const } : {}),
        ...(chosen.length > 0 ? { tags: chosen } : {}),
      });
      closeAdd();
      window.getSelection()?.removeAllRanges();
    });
    document.body.append(box);
    form = box;
    area.focus();
  }

  return {
    get mode() { return mode; },
    /** The comments on this document, as the host sends them. */
    setNotes(next: readonly ReviewNote[]): void { notes = next; paint(); },
    /** Called after every redraw of the page. */
    paint(next?: HTMLElement): void { paint(next); watchPage(); },
    /** Places the bubbles again, after something on the page moved. */
    layout,
    /** The lines a drawing's menu gets, for the shape pressed. */
    figureMenu,
    /** The lines a table's menu gets, for the cell pressed. */
    cellMenu,
    /** Applies the remembered mode to a newly mounted view. */
    apply(): void { setMode(mode); },
  };
}

/** Ctrl+Enter, or ⌘+Enter on a Mac: what finishes a comment or an answer being written. */
function isSubmitKey(event: KeyboardEvent): boolean {
  return event.key === 'Enter' && !event.isComposing && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

/** A width for the list beside the page that leaves the page room. */
function clampWidth(width: number): number {
  const room = typeof window === 'undefined' ? PANEL_WIDTH.max : Math.max(PANEL_WIDTH.min, window.innerWidth * 0.7);
  return Math.round(Math.min(PANEL_WIDTH.max, room, Math.max(PANEL_WIDTH.min, Number.isFinite(width) ? width : PANEL_WIDTH.initial)));
}
