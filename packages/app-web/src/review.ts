// Comments in the web viewer: a reader who cannot edit the repository can
// still review the document.
//
// The comments already in the repository (`*.review.yml` about this document)
// are marked on the page and listed beside it. New ones are made the way the
// VS Code review mode makes them — on selected words, on a shape of a drawing,
// on a cell of a table — with the same anchors (design/review-model.md §3), so
// a review file written here reads there as if it had been written there.
//
// Nothing is written into a file the reader did not ask for. New comments are
// kept in the browser (localStorage) until they are saved as a **new** review
// file: downloaded, to be put in the repository's `reviews/` and committed, or
// — for a folder on this computer that the browser may write to — written into
// that folder's `reviews/` directly. An existing review file is never touched.

import { withContext, type Anchor, type Locale, type Precision } from '@docpresenter/base';
import {
  attachReviewCards, cellAnchor, clearReviews, nodeAnchor, paintReviews, selectionAnchor, tagChips,
  type PlacedNote, type ReviewNote,
} from '@docpresenter/editor/reviews';
import { tagsOf, withTag, type StoredComment } from '@docpresenter/markdown';
import { WEB_MESSAGES } from './messages.js';

/** A comment made here and not saved yet. */
export interface DraftComment {
  /** Unique among the drafts of this document. */
  readonly id: number;
  readonly anchor: Anchor;
  readonly precision: Precision;
  readonly body: string;
  readonly tags: readonly string[];
  readonly date: string;
}

/** Where the drafts of one document are kept between visits. */
export function draftKey(place: string, document: string): string {
  return `docpresenter.review-drafts:${place}:${document}`;
}

/** The drafts kept for a document; a damaged entry reads as none. */
export function readDrafts(storage: Pick<Storage, 'getItem'> | undefined, key: string): DraftComment[] {
  try {
    const kept = JSON.parse(storage?.getItem(key) ?? '[]') as unknown;
    return Array.isArray(kept) ? kept.filter(isDraft) : [];
  } catch {
    return [];
  }
}

function isDraft(value: unknown): value is DraftComment {
  const draft = value as Partial<DraftComment> | null;
  return typeof draft?.id === 'number' && typeof draft.body === 'string' && typeof draft.anchor?.file === 'string';
}

/**
 * The file name a new review file takes: `<date>-<document>.review.yml`, with
 * `-2`, `-3`… when that name is taken already in `reviews/`.
 */
export function reviewFileName(document: string, date: Date, taken: readonly string[]): string {
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const base = `${day}-${document.replace(/[\\/:*?"<>|\s]+/g, '-')}`;
  const names = new Set(taken.map(path => path.slice(path.lastIndexOf('/') + 1).toLowerCase()));
  for (let n = 1; ; n++) {
    const name = `${base}${n === 1 ? '' : `-${n}`}.review.yml`;
    if (!names.has(name.toLowerCase())) return name;
  }
}

/**
 * The text of a new review file holding `drafts`, written with the same
 * writer the editing screen uses (packages/pdf/src/review-file.ts).
 */
export async function reviewFileText(drafts: readonly DraftComment[], details: {
  readonly round: string;
  readonly document: string;
  readonly number?: string | undefined;
  readonly author?: string | undefined;
  readonly commit?: string | undefined;
  readonly uncommitted: boolean;
}): Promise<string> {
  // The writer lives with the PDF code, which the page loads only when asked.
  const { appendScreenComment } = await import('@docpresenter/pdf');
  let text: string | undefined;
  for (const draft of drafts) {
    text = appendScreenComment(text, {
      anchor: draft.anchor, precision: draft.precision, body: draft.body,
      document: details.document, number: details.number,
      author: details.author || undefined, date: draft.date,
      commit: details.commit, uncommitted: details.commit ? details.uncommitted : undefined,
      tags: draft.tags,
    }, details.round).text;
  }
  return text ?? '';
}

export interface WebReviewOptions {
  readonly locale: Locale;
  /** The rendered document. */
  readonly main: HTMLElement;
  /** The panel the list is drawn in. */
  readonly panel: HTMLElement;
  /** The path the page was set from: anchors on drawings are read relative to it. */
  readonly root: string;
  /** The document as the reader knows it, written in the comment's context. */
  readonly document: string;
  readonly number?: string | undefined;
  /** A file as the page holds it (LF). */
  read(path: string): string | undefined;
  /** The comments in the repository about this document. */
  readonly existing: readonly StoredComment[];
  /** Tag candidates, from the repository's settings. */
  readonly tags: readonly string[];
  /** Where drafts are kept, and under which key. */
  readonly storage: Storage | undefined;
  readonly key: string;
  /** The paths of the place, to name a new file that does not clash. */
  readonly paths: readonly string[];
  readonly commit?: string | undefined;
  readonly uncommitted: boolean;
  /** Writes the file into the folder, when the place is a folder that can be written to. */
  readonly writeToFolder?: ((name: string, text: string) => Promise<void>) | undefined;
  download(name: string, text: string): void;
  /** Says something in the page's status line. */
  say(text: string, kind?: 'ok' | 'refused'): void;
  /** Brings a part of the page into view: shows its sheet when the document is tabbed. */
  reveal(node: Element): void;
  /** Opens the panel when it is closed (a comment is being added). */
  open(): void;
}

/**
 * `to`, a path from the repository root, as written in a document at `from`:
 * `docs/a.md` and `docs/a/t.table` give `a/t.table`, `shared/x.dgm` gives `../shared/x.dgm`.
 */
export function relativePath(from: string, to: string): string {
  const base = from.split('/').slice(0, -1);
  const parts = to.split('/');
  let same = 0;
  while (same < base.length && same < parts.length - 1 && base[same] === parts[same]) same++;
  return [...base.slice(same).map(() => '..'), ...parts.slice(same)].join('/');
}

/**
 * The page the build writes names each figure's file from the repository
 * root; the review code reads it, as the editing screen writes it, from the
 * document. Rewrites the names on the page so the two agree.
 */
export function figurePathsFromDocument(main: HTMLElement, root: string): void {
  for (const figure of main.querySelectorAll<HTMLElement>('.dp-figure[data-path]')) {
    const path = figure.dataset['path'];
    if (path && !path.startsWith('.') && !figure.dataset['rootPath']) {
      figure.dataset['rootPath'] = path;
      figure.dataset['path'] = relativePath(root, path);
    }
  }
}

/** What the page can ask of the review once it is attached. */
export interface WebReview {
  /** Marks the comments again (after the page's sheets changed, say). */
  repaint(): void;
  /** Takes the marks and the listeners off. */
  detach(): void;
}

/**
 * Attaches the review to a rendered document: marks, the card under the
 * pointer, the list in the panel, and the ways to add a comment.
 */
export function attachReview(options: WebReviewOptions): WebReview {
  const t = WEB_MESSAGES.in(options.locale);
  const { main, panel, storage } = options;
  const doc = main.ownerDocument;
  const win = doc.defaultView!;
  let drafts = readDrafts(storage, options.key);
  let placed: PlacedNote[] = [];
  /** The anchor a new comment will take, while the form is open. */
  let pending: { anchor: Anchor; precision: Precision; marked: string } | undefined;
  let editing: number | undefined;
  figurePathsFromDocument(main, options.root);

  const keep = (): void => {
    try {
      if (drafts.length === 0) storage?.removeItem(options.key);
      else storage?.setItem(options.key, JSON.stringify(drafts));
    } catch {
      // A browser that keeps nothing still lets the reader save before leaving.
    }
  };

  const notes = (): ReviewNote[] => [
    ...options.existing.map((comment): ReviewNote => ({
      key: `${comment.round}#${comment.id}`, round: comment.round, id: comment.id,
      file: comment.file, start: comment.start, end: comment.end, quote: comment.quote,
      prefix: comment.prefix, suffix: comment.suffix, body: comment.body, status: comment.status,
      reply: comment.reply, author: comment.author, date: comment.date, replies: comment.replies,
      type: comment.type, tags: comment.tags,
    })),
    ...drafts.map((draft): ReviewNote => ({
      key: `draft#${draft.id}`, round: 'draft', id: draft.id,
      file: draft.anchor.file, start: draft.anchor.start, end: draft.anchor.end, quote: draft.anchor.quote,
      prefix: draft.anchor.prefix, suffix: draft.anchor.suffix, body: draft.body, status: 'open',
      author: authorName() || undefined, replies: [], tags: draft.tags,
    })),
  ];
  const paint = (): void => {
    placed = paintReviews(main, notes(), { documentPath: options.root, read: options.read, locale: options.locale });
  };
  const stopCards = attachReviewCards(main, () => placed, options.locale);

  // --- Adding ------------------------------------------------------------------
  const floater = doc.createElement('button');
  floater.type = 'button';
  floater.className = 'dpw-review-float';
  floater.textContent = t('web.review.add');
  floater.hidden = true;
  doc.body.append(floater);
  let offered: { anchor: Anchor; precision: Precision; marked: string } | undefined;
  const offer = (found: typeof offered, x: number, y: number): void => {
    offered = found;
    if (!found) { floater.hidden = true; return; }
    floater.hidden = false;
    floater.style.left = `${Math.max(8, Math.min(x, win.innerWidth - floater.offsetWidth - 8))}px`;
    floater.style.top = `${Math.max(8, Math.min(y + 8, win.innerHeight - floater.offsetHeight - 8))}px`;
  };
  // Pressing the button would take the selection away; the anchor is taken before.
  floater.addEventListener('mousedown', event => event.preventDefault());
  floater.addEventListener('click', () => {
    floater.hidden = true;
    if (offered) begin(offered);
  });
  const onUp = (event: MouseEvent): void => {
    if (event.button !== 0) return;
    // After the browser has settled the selection.
    win.setTimeout(() => {
      const selection = doc.getSelection();
      if (!selection || selection.isCollapsed || !main.contains(selection.anchorNode)) { offer(undefined, 0, 0); return; }
      const found = selectionAnchor(selection, options.root, options.read);
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      if (!found) { offer(undefined, 0, 0); return; }
      offer(found, rect.right - 40, rect.bottom);
    }, 0);
  };
  const onMenu = (event: MouseEvent): void => {
    const target = event.target as Element | null;
    if (!target || !main.contains(target)) return;
    const found = cellAnchor(target, options.root, options.read) ?? nodeAnchor(target, options.root, options.read);
    if (!found) return;
    event.preventDefault();
    offer(found, event.clientX, event.clientY);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') floater.hidden = true;
  };
  const onScroll = (): void => { floater.hidden = true; };
  main.addEventListener('mouseup', onUp);
  main.addEventListener('contextmenu', onMenu);
  doc.addEventListener('keydown', onKey);
  win.addEventListener('scroll', onScroll, { passive: true });

  const begin = (found: NonNullable<typeof offered>): void => {
    const source = options.read(found.anchor.file);
    pending = { ...found, anchor: source === undefined ? found.anchor : withContext(found.anchor, source) };
    editing = undefined;
    options.open();
    draw();
    panel.querySelector<HTMLTextAreaElement>('.dpw-review-form textarea')?.focus();
  };

  // --- The panel ----------------------------------------------------------------
  const authorName = (): string => {
    try { return win.localStorage.getItem('docpresenter.review-author') ?? ''; } catch { return ''; }
  };

  const draw = (): void => {
    const heading = doc.createElement('h2');
    heading.textContent = t('web.review.heading');
    const hint = doc.createElement('p');
    hint.className = 'dpw-hint';
    hint.textContent = t('web.review.hint');
    const author = doc.createElement('input');
    author.className = 'dpw-review-author';
    author.placeholder = t('web.review.author');
    author.setAttribute('aria-label', t('web.review.author'));
    author.value = authorName();
    author.addEventListener('change', () => {
      try { win.localStorage.setItem('docpresenter.review-author', author.value.trim()); } catch { /* not kept */ }
    });
    const parts: HTMLElement[] = [heading, hint, author];
    if (pending) parts.push(form(pending));

    const mine = doc.createElement('section');
    mine.className = 'dpw-review-drafts';
    const mineHead = doc.createElement('h3');
    mineHead.textContent = t('web.review.drafts', { count: String(drafts.length) });
    mine.append(mineHead);
    if (drafts.length === 0) mine.append(note(t('web.review.noDrafts')));
    for (const draft of drafts) mine.append(draftEntry(draft));
    if (drafts.length > 0) {
      const kept = note(t('web.review.kept'));
      const actions = doc.createElement('div');
      actions.className = 'dpw-review-actions';
      actions.append(button(t('web.review.download'), () => void save('download'), 'dpw-primary'));
      if (options.writeToFolder) actions.append(button(t('web.review.writeFolder'), () => void save('folder')));
      actions.append(button(t('web.review.clear'), () => {
        if (!win.confirm(t('web.review.clearConfirm', { count: String(drafts.length) }))) return;
        drafts = [];
        keep();
        paint();
        draw();
      }));
      mine.append(kept, actions);
    }
    parts.push(mine);

    const theirs = doc.createElement('section');
    theirs.className = 'dpw-review-existing';
    const theirsHead = doc.createElement('h3');
    theirsHead.textContent = t('web.review.existing', { count: String(options.existing.length) });
    theirs.append(theirsHead);
    if (options.existing.length === 0) theirs.append(note(t('web.review.noExisting')));
    for (const one of placed.filter(item => item.note.round !== 'draft')) theirs.append(entry(one));
    parts.push(theirs);
    // The edge that widens the panel is the viewer's, not the list's: kept through each redraw.
    const grip = panel.querySelector(':scope > .dpw-resize');
    panel.replaceChildren(...parts, ...(grip ? [grip] : []));
  };

  const note = (words: string): HTMLElement => {
    const made = doc.createElement('p');
    made.className = 'dpw-hint';
    made.textContent = words;
    return made;
  };

  const button = (label: string, onClick: () => void, className?: string): HTMLButtonElement => {
    const made = doc.createElement('button');
    made.type = 'button';
    made.textContent = label;
    if (className) made.className = className;
    made.addEventListener('click', onClick);
    return made;
  };

  /** Ctrl+Enter (⌘+Enter) confirms, as in VS Code's review list. */
  const isSubmit = (event: KeyboardEvent): boolean => event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing;

  const quoteOf = (anchor: Anchor, precision: Precision): HTMLElement => {
    const quote = doc.createElement('blockquote');
    quote.className = 'dpw-review-quote';
    const words = anchor.quote.length > 120 ? `${anchor.quote.slice(0, 120)}…` : anchor.quote;
    quote.textContent = precision === 'text' ? words : `${words}（${t('web.review.precision.block')}）`;
    quote.title = anchor.file;
    return quote;
  };

  const form = (at: NonNullable<typeof pending>): HTMLElement => {
    const box = doc.createElement('form');
    box.className = 'dpw-review-form';
    const area = doc.createElement('textarea');
    area.rows = 4;
    area.placeholder = t('web.review.body');
    area.setAttribute('aria-label', t('web.review.body'));
    const chosen: string[] = [];
    const add = doc.createElement('button');
    add.type = 'submit';
    add.className = 'dpw-primary';
    add.textContent = t('web.review.submit');
    add.title = t('web.review.submitKey');
    const cancel = button(t('web.review.cancel'), () => { pending = undefined; draw(); });
    const row = doc.createElement('div');
    row.className = 'dpw-review-actions';
    const key = doc.createElement('span');
    key.className = 'dpw-hint';
    key.textContent = t('web.review.submitKey');
    row.append(add, cancel, key);
    box.append(quoteOf(at.anchor, at.precision), area, tagPicker(chosen), row);
    area.addEventListener('keydown', event => {
      if (isSubmit(event)) { event.preventDefault(); box.requestSubmit(); }
      if (event.key === 'Escape') { pending = undefined; draw(); }
    });
    box.addEventListener('submit', event => {
      event.preventDefault();
      const body = area.value.trim();
      if (body === '') { area.focus(); return; }
      const id = 1 + Math.max(0, ...drafts.map(draft => draft.id));
      drafts = [...drafts, { id, anchor: at.anchor, precision: at.precision, body, tags: [...chosen], date: isoNow(new Date()) }];
      pending = undefined;
      keep();
      paint();
      draw();
      doc.getSelection()?.removeAllRanges();
    });
    return box;
  };

  /** The tags a comment carries: the candidates as switches, and a field for another. */
  const tagPicker = (chosen: string[]): HTMLElement => {
    const box = doc.createElement('div');
    box.className = 'dpw-review-tags';
    const label = doc.createElement('span');
    label.className = 'dpw-hint';
    label.textContent = `${t('web.review.tags')}:`;
    box.append(label);
    const candidates = [...new Set([...options.tags, ...chosen])];
    for (const tag of candidates) {
      const toggle = doc.createElement('button');
      toggle.type = 'button';
      toggle.className = 'dpw-review-tag';
      toggle.textContent = tag;
      toggle.setAttribute('aria-pressed', String(chosen.includes(tag)));
      toggle.addEventListener('click', () => {
        const at = chosen.indexOf(tag);
        // A key and value puts out the value the key had: drawn again for its button to come up.
        chosen.splice(0, chosen.length, ...(at >= 0 ? chosen.filter(one => one !== tag) : withTag(chosen, tag)));
        const made = tagPicker(chosen);
        box.replaceWith(made);
      });
      box.append(toggle);
    }
    const input = doc.createElement('input');
    input.className = 'dpw-review-tag-input';
    input.placeholder = t('web.review.tagAdd');
    input.setAttribute('aria-label', t('web.review.tagAdd'));
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      // Several at once, parted by commas; `キー: 値` puts that key's value in place of the one it had.
      const typed = tagsOf(input.value).filter(tag => !chosen.includes(tag));
      if (typed.length === 0) { input.value = ''; return; }
      let next = [...chosen];
      for (const tag of typed) next = withTag(next, tag);
      chosen.splice(0, chosen.length, ...next);
      const made = tagPicker(chosen);
      box.replaceWith(made);
      made.querySelector<HTMLInputElement>('.dpw-review-tag-input')?.focus();
    });
    box.append(input);
    return box;
  };

  const draftEntry = (draft: DraftComment): HTMLElement => {
    const item = doc.createElement('div');
    item.className = 'dpw-review-entry';
    item.dataset['key'] = `draft#${draft.id}`;
    const found = placed.find(one => one.note.key === `draft#${draft.id}`);
    item.append(quoteOf(draft.anchor, draft.precision));
    if (draft.tags.length > 0) item.append(tagChips(doc, draft.tags));
    if (editing === draft.id) {
      const area = doc.createElement('textarea');
      area.rows = 4;
      area.value = draft.body;
      const done = (): void => {
        const body = area.value.trim();
        if (body !== '') drafts = drafts.map(one => (one.id === draft.id ? { ...one, body } : one));
        editing = undefined;
        keep();
        paint();
        draw();
      };
      area.addEventListener('keydown', event => {
        if (isSubmit(event)) { event.preventDefault(); done(); }
        if (event.key === 'Escape') { editing = undefined; draw(); }
      });
      const row = doc.createElement('div');
      row.className = 'dpw-review-actions';
      row.append(button(t('web.review.save'), done, 'dpw-primary'), button(t('web.review.cancel'), () => { editing = undefined; draw(); }));
      item.append(area, row);
      win.setTimeout(() => area.focus(), 0);
      return item;
    }
    const body = doc.createElement('div');
    body.className = 'dp-review-body';
    body.textContent = draft.body;
    const row = doc.createElement('div');
    row.className = 'dpw-review-actions';
    row.append(
      button(t('web.review.edit'), () => { editing = draft.id; draw(); }),
      button(t('web.review.remove'), () => {
        drafts = drafts.filter(one => one.id !== draft.id);
        keep();
        paint();
        draw();
      }),
    );
    item.append(body, row);
    if (found && !found.shown) item.append(note(t('web.review.lost')));
    hookReveal(item, `draft#${draft.id}`);
    return item;
  };

  const entry = ({ note: one, shown }: PlacedNote): HTMLElement => {
    const item = doc.createElement('div');
    item.className = 'dpw-review-entry';
    item.dataset['key'] = one.key;
    item.dataset['status'] = one.status;
    const head = doc.createElement('div');
    head.className = 'dp-review-head';
    const status = (['open', 'resolved', 'wontfix', 'question'] as const).find(known => known === one.status);
    head.textContent = [`#${one.id}`, one.author, status ? t(`web.review.status.${status}`) : one.status].filter(Boolean).join('　');
    const body = doc.createElement('div');
    body.className = 'dp-review-body';
    body.textContent = one.body;
    item.append(head);
    if (one.tags && one.tags.length > 0) item.append(tagChips(doc, one.tags));
    item.append(body);
    for (const answer of [...(one.reply ? [{ body: one.reply, author: undefined }] : []), ...one.replies]) {
      const reply = doc.createElement('div');
      reply.className = 'dp-review-reply';
      reply.textContent = `${answer.author ? `${answer.author}: ` : ''}${answer.body}`;
      item.append(reply);
    }
    if (!shown) item.append(note(t('web.review.lost')));
    hookReveal(item, one.key);
    return item;
  };

  /** Clicking an entry shows where it is on the page, lit for a moment. */
  const hookReveal = (item: HTMLElement, key: string): void => {
    item.addEventListener('click', event => {
      if ((event.target as Element).closest('button, textarea, input')) return;
      const marks = [...main.querySelectorAll<Element>('[data-review]')]
        .filter(node => (node.getAttribute('data-review') ?? '').split(' ').includes(key));
      const first = marks[0];
      if (!first) return;
      options.reveal(first);
      first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      for (const mark of marks) mark.classList.add('dp-review-lit');
      win.setTimeout(() => { for (const mark of marks) mark.classList.remove('dp-review-lit'); }, 1600);
    });
  };

  const save = async (how: 'download' | 'folder'): Promise<void> => {
    const name = reviewFileName(options.document.slice(options.document.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''),
      new Date(), options.paths.filter(path => path.startsWith('reviews/')));
    try {
      const text = await reviewFileText(drafts, {
        round: t('web.review.round', { name: options.document }), document: options.document, number: options.number,
        author: authorName(), commit: options.commit, uncommitted: options.uncommitted,
      });
      if (how === 'folder' && options.writeToFolder) {
        await options.writeToFolder(name, text);
        options.say(t('web.review.written', { name }));
        // The file holds them now; the drafts would only make a second copy.
        drafts = [];
        keep();
        paint();
        draw();
      } else {
        options.download(name, text);
        options.say(t('web.review.downloaded', { name }));
      }
    } catch (error) {
      options.say(t('web.review.writeFailed', { message: error instanceof Error ? error.message : String(error) }), 'refused');
    }
  };

  paint();
  draw();
  return {
    repaint: () => { paint(); draw(); },
    detach: () => {
      stopCards();
      floater.remove();
      clearReviews(main);
      main.removeEventListener('mouseup', onUp);
      main.removeEventListener('contextmenu', onMenu);
      doc.removeEventListener('keydown', onKey);
      win.removeEventListener('scroll', onScroll);
    },
  };
}

/** The time as ISO 8601 with the reader's offset, as the editing screen writes it. */
export function isoNow(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const pad = (n: number): string => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    + `${sign}${pad(offset / 60)}:${pad(offset % 60)}`;
}
