// The editor, inside the WebView.
//
// This is the whole of the VS Code shell's screen: it holds the workspace's
// files in memory, hands `mountSheetView` the callbacks it asks for, and posts
// every edit to the extension, which writes it into the real file as a
// `WorkspaceEdit`. Nothing here knows what a `vscode` is — the import list
// says so — which is the same contract the web shell is built against.

import { base64Of, DARK_CLASS, followColourScheme, isLocale, toLf, useDarkStyle } from '@docpresenter/base';
import { PAGE_STYLE } from '../page-style.js';
import { VSCODE_MESSAGES } from '../messages.js';
import { isWorkbookPath, splitWorkbookPath, withWorkbooks } from '@docpresenter/xlsx';
import { coverFieldsFrom, coverRows, isMinutes, joinPath, parseDocument, renderDocument, resolveInPlace, reviewTagsFrom } from '@docpresenter/markdown';
import {
  createHistory, DEFAULT_SETTINGS, mountSheetView, starterResource,
  type BlockKey, type EditorSettings, type Picture, type ResourceKind, type SheetView,
} from '@docpresenter/editor';
import { drawMermaid } from '@docpresenter/editor/mermaid';
import { useItemSettings, useRecentColours } from '@docpresenter/diagram';
import { answerRenderRequest, useTheme } from './render-requests.js';
import { createReviewUi } from './review-ui.js';
import { createMinutesUi } from './minutes-ui.js';
import { freeName, inDocument, inWorkspace, resourceFolder } from '../paths.js';
import type { ColorScheme, ExportFormat, FromView, ToView } from '../protocol.js';

declare function acquireVsCodeApi(): {
  postMessage(message: FromView): void;
  getState(): unknown;
  setState(state: unknown): void;
};

const vscode = acquireVsCodeApi();
/** Opened by VS Code for the Web, which has no Excel: the host marks the page (sheet-editor.ts). */
const onWeb = document.body.hasAttribute('data-web');
// Light or dark as VS Code's colour theme is, unless the author chose one
// (`docpresenter.colorScheme`, or the button on the bar): a document may be
// wanted light in a dark VS Code, or the other way. The page's own frame goes
// with it; the document follows once its theme arrives.
let stopFollowing = followColourScheme(document, 'vscode');
let scheme: ColorScheme = 'auto';
useDarkStyle(document, 'page', PAGE_STYLE);
function useScheme(next: ColorScheme): void {
  scheme = next;
  stopFollowing();
  if (next === 'auto') stopFollowing = followColourScheme(document, 'vscode');
  else {
    stopFollowing = () => undefined;
    document.documentElement.classList.toggle(DARK_CLASS, next === 'dark');
  }
  const button = document.querySelector<HTMLButtonElement>('.dp-scheme');
  if (!button) return;
  const say = VSCODE_MESSAGES.in(settings.locale);
  const now = say(`vscode.scheme.${next}`);
  button.dataset['scheme'] = next;
  button.textContent = now;
  button.title = say('vscode.scheme.title', { now });
}
document.querySelector<HTMLButtonElement>('.dp-scheme')?.addEventListener('click', () => {
  const next: ColorScheme = scheme === 'auto' ? 'light' : scheme === 'light' ? 'dark' : 'auto';
  // Shown at once; the setting written by the host comes back as the same.
  useScheme(next);
  send({ kind: 'color-scheme', scheme: next });
});
const send = (message: FromView): void => { vscode.postMessage(message); };

// The page as wide as the screen, the paper set aside — for reading a wide
// table or drawing. The author's, like light or dark: kept in the settings.
let fullWidth = false;
function useFullWidth(on: boolean): void {
  fullWidth = on;
  view?.setFullWidth(on);
  const button = document.querySelector<HTMLButtonElement>('.dp-width');
  if (!button) return;
  const say = VSCODE_MESSAGES.in(settings.locale);
  button.textContent = say('vscode.width.label');
  button.title = say('vscode.width.title');
  button.setAttribute('aria-pressed', String(on));
}
document.querySelector<HTMLButtonElement>('.dp-width')?.addEventListener('click', () => {
  useFullWidth(!fullWidth);
  send({ kind: 'full-width', on: fullWidth });
});

let documentPath = '';
let source = '';
let files: Record<string, string> = {};
let images: Record<string, string> = {};
let settings: EditorSettings = DEFAULT_SETTINGS;
let view: SheetView | undefined;
/** How large the pages are shown (Ctrl+wheel), kept across a mount. */
let pageZoom = 1;
/**
 * The block chosen with the keyboard, kept across the redraws a file arriving
 * makes and, in the page's saved state, across the page being made again.
 */
let chosen = (vscode.getState() as { chosen?: BlockKey } | undefined)?.chosen;
/** The page's saved state with some of it changed; the rest is kept. */
const keepState = (change: object): void => {
  vscode.setState({ ...((vscode.getState() as Record<string, unknown> | undefined) ?? {}), ...change });
};
/**
 * What Ctrl+Z takes back. Kept out here because the view is mounted again
 * whenever a file changes or a picture arrives, and the history must outlive
 * that. VS Code's own undo knows only the document on screen; an edit to a
 * drawing or a table is written to another file, so it is this that takes
 * those back. A step whose file changed since is refused, not forced.
 */
let history = createHistory();
/**
 * The caret of a text editor in one of the drawings, kept across a mount: a
 * file changing draws the page again. A press on the page is done with it.
 */
let drawingCaret: { readonly path: string; readonly offset: number } | undefined;
const showDrawingCaret = (reveal: boolean): void => {
  const at = drawingCaret;
  view?.pickInDrawing(path => at !== undefined && here(path) === at.path, at?.offset ?? 0, reveal);
};
document.addEventListener('pointerdown', () => {
  if (drawingCaret === undefined) return;
  drawingCaret = undefined;
  showDrawingCaret(false);
}, true);
/** Where each sheet was left, kept out here for the same reason. */
const sheetScrolls = new Map<string, number>();
/** Puts the shipped theme back, while the workspace's own is on screen. */
let restoreTheme: (() => void) | undefined;


const here = (written: string): string => inWorkspace(documentPath, written);

/** Workbooks a sheet can be imported from, by workspace path. */
let workbooks: Record<string, Uint8Array> = {};
/**
 * Documents and workbooks asked of the host since the screen opened. The host
 * sends only those the document takes in; one taken in later (an `@import`
 * just written) is asked for once, and arrives as a `file` or a `workbook`.
 */
let wanted = new Set<string>();
/** Reads a file of the workspace; a workbook's sheet comes back as the text of a table. */
const reader = (): ((path: string) => string | undefined) => {
  const read = withWorkbooks(path => files[path], path => {
    const file = path.replace(/#.*$/, '');
    const bytes = workbooks[file];
    if (bytes === undefined && !wanted.has(file)) {
      wanted.add(file);
      send({ kind: 'want', path: file });
    }
    return bytes;
  });
  return path => {
    const text = read(path);
    if (text === undefined && /\.md$/i.test(path) && !wanted.has(path)) {
      wanted.add(path);
      send({ kind: 'want', path });
    }
    return text;
  };
};
let readFile = reader();
const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), char => char.charCodeAt(0));

// The editing and review modes, and the review comments on the page.
const reviews = createReviewUi({
  send,
  read: path => (path === documentPath ? source : readFile(path)),
  documentPath: () => documentPath,
  locale: () => settings.locale,
  view: () => view,
  tags: () => reviewTagsFrom(repository),
  state: {
    get: () => vscode.getState() as { mode?: 'edit' | 'view'; marks?: boolean; panel?: boolean; panelWidth?: number } | undefined,
    set: state => keepState(state),
  },
});

// Minutes (`kind: minutes`): the buttons that write a decision, an action, the time.
const minutes = createMinutesUi({
  view: () => view,
  locale: () => settings.locale,
  reading: () => reviews.mode === 'view',
});

const loader = {
  read: (path: string): string | undefined => readFile(here(path)),
  url: (path: string): string | undefined => (/^https?:\/\//.test(path)
    ? path : images[here(path)]),
};

/** Files made from this screen whose first edit — their whole text — the host has already written. */
const created = new Set<string>();

/** The repository's settings, as the host read them: the cover's fields among them. */
let repository: unknown;

const render = (text: string): string => {
  const doc = parseDocument(text);
  // The cover is shown as it will be printed, apart from the first page.
  // Minutes have none, and their first sheet is shown as written.
  const coverPage = isMinutes(doc.frontmatter.raw)
    ? undefined : coverRows(doc.frontmatter.raw, coverFieldsFrom(repository), settings.locale);
  return renderDocument(doc, resolveInPlace(doc, loader.read, settings.locale), {
    loader, path: documentPath, ...(coverPage === undefined ? {} : { coverPage }),
  });
};

/** The sheet and the scroll this document was left at, kept in the page's saved state. */
function placeLeft(): { sheet: number; scroll: number } | undefined {
  const place = (vscode.getState() as { place?: { document?: string; sheet?: number; scroll?: number } } | undefined)?.place;
  if (!place || place.document !== documentPath) return undefined;
  return { sheet: Math.max(0, Math.floor(place.sheet ?? 0)), scroll: Math.max(0, place.scroll ?? 0) };
}

/**
 * Where the reader is, written into the saved state as it changes: a page
 * made again has no other way to know, since it is thrown away whole.
 * Looked at every half second rather than on each scroll, which is cheap
 * and needs no hook into the view for its sheets.
 */
let placeKept = '';
setInterval(() => {
  if (!view) return;
  const pane = document.querySelector<HTMLElement>('.dp-editor-pane');
  const place = { document: documentPath, sheet: view.active, scroll: Math.round(pane?.scrollTop ?? 0) };
  const written = JSON.stringify(place);
  if (written === placeKept) return;
  placeKept = written;
  keepState({ place });
}, 500);

/**
 * Builds the screen, keeping the sheet the author was on.
 *
 * The view is mounted rather than refreshed because a document's sheets are
 * made from its text: when the text changed under us — somebody saved the
 * `.dgm` in a text editor, or a branch was checked out — showing the old one
 * is the single thing this tool must not do.
 */
function mount(keep = true): void {
  // The page made again (reloaded from disk, or VS Code bringing the editor
  // back): the sheet and the scroll it was left at are in its saved state.
  const left = !keep && view === undefined ? placeLeft() : undefined;
  const at = left?.sheet ?? view?.active ?? 0;
  // Where the reader was: a file arriving from outside (a table just made,
  // a drawing saved elsewhere) redraws the page, and must not send the reader
  // back to the top of it.
  const pane = document.querySelector<HTMLElement>('.dp-editor-pane');
  const scroll = left?.scroll ?? (keep ? pane?.scrollTop ?? 0 : 0);
  view?.destroy();
  const root = document.getElementById('editor');
  if (!root) return;
  view = mountSheetView({
    root,
    source,
    render,
    settings,
    history,
    sheetScrolls,
    fullWidth,
    readResource: path => readFile(here(path)),
    openLink: href => send({ kind: 'open-link', href }),
    listResources: () => Object.keys(files)
      .filter(path => /\.(dgm|table|mmd|ermlx)$/i.test(path))
      .sort((a, b) => a.localeCompare(b))
      .map(path => ({ path: inDocument(documentPath, path), label: inDocument(documentPath, path) })),
    createResource: kind => {
      const extension = kind === 'table' ? 'table' : 'dgm';
      const path = freeName(resourceFolder(documentPath), kind === 'table' ? 'table' : 'diagram',
        extension, new Set(Object.keys(files)));
      const text = starterResource(kind, settings.locale);
      // Held here as well as written to disk: the sheet is drawn from this
      // map the moment the import line lands, and the write is a round trip.
      files[path] = text;
      created.add(path);
      send({ kind: 'create', path, text });
      return { path: inDocument(documentPath, path), text };
    },
    // A figure's file, deleted once the document stopped naming it. Let go of
    // here at once; the host gives it back if something else still uses it.
    deleteResource: written => {
      const path = here(written);
      delete files[path];
      delete images[path];
      send({ kind: 'delete', path });
      return undefined;
    },
    // A screen's item table, made from the canvas. Held here as well as
    // written, like a new resource; one already there is kept as it is.
    createFile: (written, text) => {
      const path = here(written);
      if (path in files) return undefined;
      files[path] = text;
      send({ kind: 'create', path, text });
      return undefined;
    },
    // The file is moved here first, so the redraw that follows the document's
    // edit finds it under its new name; the host then moves the real one.
    moveResource: (fromWritten, toWritten) => {
      const t = VSCODE_MESSAGES.in(settings.locale);
      const from = here(fromWritten);
      const to = here(toWritten);
      if (from === to) return undefined;
      const held = from in files ? files : from in images ? images : undefined;
      if (!held) return t('vscode.move.missing', { path: fromWritten });
      if (to in files || to in images) return t('vscode.move.exists', { path: toWritten });
      held[to] = held[from]!;
      delete held[from];
      send({ kind: 'move', from, to });
      return undefined;
    },
    pictureUrl: loader.url,
    createImage: (picture: Picture, onDrawing?: string) => {
      const name = picture.name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
      const extension = /\.(png|jpe?g|gif|webp|svg)$/i.exec(name)?.[1]?.toLowerCase()
        ?? (picture.type.split('/')[1]?.replace('+xml', '') ?? 'png');
      // Brought onto a drawing, it goes beside the drawing, which names it from there.
      const from = onDrawing === undefined ? documentPath : here(onDrawing);
      const folder = onDrawing === undefined ? `${resourceFolder(documentPath)}/assets` : [...from.split('/').slice(0, -1), 'images'].join('/');
      const already = Object.entries(images).find(([, url]) => url === name);
      if (already) return { path: inDocument(from, already[0]) };
      const path = freeName(folder, name.replace(/\.[^.]+$/, '') || 'picture',
        extension, new Set(Object.keys(images)));
      send({ kind: 'create', path, bytes: [...picture.bytes] });
      // Shown from the bytes at once, and the name taken: a second paste
      // before the host answers must not be given the same name. The host's
      // address replaces this one when the file is written.
      // A data URL: the page's policy shows no `blob:` ones.
      images[path] = `data:${picture.type};base64,${base64Of(picture.bytes)}`;
      return { path: inDocument(from, path) };
    },
    onChange: (edit, text) => {
      if (edit.path === undefined) {
        source = text;
        minutes.update(source);
        send({ kind: 'change', span: edit.span, description: edit.description, text: edit.text });
        return;
      }
      const path = here(edit.path);
      // The new file's own text, which the editor records as its first edit:
      // the file was written with it already, and writing it again would
      // put it in twice.
      if (created.delete(path) && edit.span.start === 0 && edit.span.end === 0 && edit.text === text) {
        files[path] = text;
        return;
      }
      files[path] = text;
      send({
        kind: 'change', path: here(edit.path),
        span: edit.span, description: edit.description, text: edit.text,
      });
    },
    onError: message => send({ kind: 'error', message }),
    decorate: page => {
      void drawMermaid(page, settings.locale);
      reviews.paint(page);
    },
    // A zoomed drawing moved the shapes its comments point at.
    onZoom: () => reviews.layout(),
    // Kept here, so a page mounted again (a file changed under it) keeps it.
    pageZoom,
    chosen,
    onChoose: key => { chosen = key; keepState({ chosen: key }); },
    onPageZoom: zoom => { pageZoom = zoom; reviews.layout(); },
    // A table written in the prose: into a file of its own, or to Excel.
    tableMenu: table => {
      const say = VSCODE_MESSAGES.in(settings.locale);
      return [
        { label: say('vscode.tables.menuSplit'), run: () => send({ kind: 'split-table', line: table.line }) },
        // VS Code for the Web has no Excel to open it in.
        ...(onWeb ? [] : [{ label: say('vscode.tables.menuExcel'), run: () => send({ kind: 'table-excel', text: table.text }) }]),
      ];
    },
    // A comment on one shape of a drawing, from the menu on it; a table,
    // opened in Excel and written back when Excel saves it.
    openFile: path => send({ kind: 'open-file', path: here(path) }),
    proseTableMenu: target => reviews.cellMenu(target),
    figureMenu: (figure, target) => {
      const path = figure.dataset['path'];
      const say = VSCODE_MESSAGES.in(settings.locale);
      const excel = path === undefined || onWeb ? []
        : /\.table$/i.test(path) ? [{ label: say('vscode.excel.menu'), run: () => send({ kind: 'open-in-excel', path: here(path) }) }]
          // A sheet imported from a workbook: the workbook is the team's own, opened as it is.
          : isWorkbookPath(path) ? [{ label: say('vscode.excel.openSource'), run: () => send({ kind: 'open-external', path: here(splitWorkbookPath(path).file) }) }]
            : [];
      // A drawing or a table is a file of its own: opened beside, as text.
      const own = path !== undefined && /\.(dgm|table|mmd|ermlx)$/i.test(path)
        ? [{ label: say('vscode.figure.openFile'), run: () => send({ kind: 'open-file', path: here(path) }) }]
        : [];
      return [...own, ...excel, ...reviews.figureMenu(target)];
    },
  });
  if (at > 0) view.select(at);
  if (drawingCaret !== undefined) showDrawingCaret(false);
  reviews.apply();
  minutes.update(source);
  if (scroll > 0) {
    const put = (): void => {
      const now = document.querySelector<HTMLElement>('.dp-editor-pane');
      if (now) now.scrollTop = scroll;
    };
    put();
    // Pictures take their height once decoded; ask again when the frame is laid out.
    requestAnimationFrame(put);
  }
}

// Ctrl+S saves what is on screen, a block still being typed in included:
// it is written back first, and the host saves once that edit is in. The
// block (or the table's cell) stays open with the caret where it was — a save
// is not the author being done. VS Code saves as well, from the same keys; a
// save of the text before the edit is followed by this one.
window.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
  view?.save();
  send({ kind: 'save' });
}, true);

window.addEventListener('message', (event: MessageEvent<ToView>) => {
  const message = event.data;
  if (message.kind === 'open') {
    documentPath = message.path;
    history = createHistory();
    sheetScrolls.clear();
    useItemSettings(message.settings);
    useRecentColours(message.recentColours, colours => send({ kind: 'recent-colours', colours }));
    repository = message.settings;
    // The files come as they are on disk; the screen measures every range on
    // their LF text, so a range means the same on every machine (protocol.ts).
    source = toLf(message.source);
    files = Object.fromEntries(Object.entries(message.files).map(([path, text]) => [path, toLf(text)]));
    wanted = new Set();
    images = { ...message.images };
    workbooks = Object.fromEntries(Object.entries(message.workbooks ?? {}).map(([path, data]) => [path, bytesOf(data)]));
    readFile = reader();
    settings = {
      commitKey: message.commitKey,
      locale: isLocale(message.locale) ? message.locale : DEFAULT_SETTINGS.locale,
    };
    useScheme(message.colorScheme ?? 'auto');
    useFullWidth(message.fullWidth === true);
    mount(false);
    return;
  }
  if (message.kind === 'file') {
    const text = toLf(message.text);
    // What is held already — a file this page made itself, coming back from
    // the disk — changes nothing on it.
    if ((message.path === documentPath ? source : files[message.path]) === text) return;
    if (message.path === documentPath) source = text;
    else if (files[message.path] === undefined && !wanted.has(message.path)
      && !/\.(dgm|table|mmd|ermlx)$/i.test(message.path)) return;
    else files[message.path] = text;
    mount();
    return;
  }
  if (message.kind === 'workbook') {
    // Any workbook saved in the project is announced; only one this page
    // takes a sheet of (or asked for) redraws it.
    if (workbooks[message.path] === undefined && !wanted.has(message.path)) return;
    workbooks[message.path] = bytesOf(message.data);
    readFile = reader();
    mount();
    return;
  }
  if (message.kind === 'image') {
    if (images[message.path] === message.url) return;
    images[message.path] = message.url;
    mount();
    return;
  }
  if (message.kind === 'gone') {
    const under = (path: string): boolean => path === message.path || path.startsWith(`${message.path}/`);
    let any = false;
    for (const held of [files, images, workbooks]) {
      for (const path of Object.keys(held)) if (under(path)) { delete held[path]; any = true; }
    }
    // Asked for again should it come back.
    for (const path of [...wanted]) if (under(path)) wanted.delete(path);
    if (!any) return;
    readFile = reader();
    mount();
    return;
  }
  if (message.kind === 'arrived') {
    let any = false;
    const take = <T, U>(held: Record<string, T>, given: Readonly<Record<string, U>>, read: (value: U) => T): void => {
      for (const [path, value] of Object.entries(given)) if (!(path in held)) { held[path] = read(value); any = true; }
    };
    take(files, message.files, toLf);
    take(images, message.images, url => url);
    take(workbooks, message.workbooks, bytesOf);
    // What was asked for and not there may be there now.
    wanted = new Set();
    readFile = reader();
    if (any) mount();
    return;
  }
  if (message.kind === 'settings') {
    settings = { ...settings, commitKey: message.commitKey };
    if (message.colorScheme !== undefined && message.colorScheme !== scheme) useScheme(message.colorScheme);
    if (message.fullWidth !== undefined && message.fullWidth !== fullWidth) useFullWidth(message.fullWidth);
    view?.configure(settings);
    return;
  }
  if (message.kind === 'theme') {
    // The workspace's own theme in place of the shipped one, or back to it.
    restoreTheme?.();
    restoreTheme = message.css === undefined ? undefined : useTheme(message.css);
    // The dark screen's colours, made from whichever theme is on screen.
    const shown = message.css ?? message.shipped;
    if (shown !== undefined) useDarkStyle(document, 'theme', shown);
    return;
  }
  if (message.kind === 'drawing-cursor') {
    drawingCaret = { path: message.path, offset: message.offset };
    showDrawingCaret(true);
    return;
  }
  if (message.kind === 'edit-at') {
    view?.editAt(message.offset);
    return;
  }
  if (message.kind === 'reviews') {
    reviews.setNotes(message.notes);
    return;
  }
  if (message.kind === 'export-state') {
    for (const button of exportButtons) button.disabled = message.busy;
    showExportStatus(message.message ?? '', message.busy);
    return;
  }
  answerRenderRequest(message, send);
});

// --- 書き出し -----------------------------------------------------------------
//
// The buttons only ask. The build runs in the extension, which writes the
// file; what needs a browser — laying the page out for a PDF, drawing Mermaid
// as a picture for a slide — comes back here as a request.

const exportButtons = [...document.querySelectorAll<HTMLButtonElement>('.dp-export button[data-format], .dp-export-changes')];
const exportStatus = document.querySelector<HTMLElement>('.dp-export-status');
let exportSaid: ReturnType<typeof setTimeout> | undefined;
/**
 * Where an export stands, beside its buttons. How it ended goes away after a
 * while: VS Code's own notification says it as well, and stays to be opened.
 */
function showExportStatus(message: string, busy: boolean): void {
  if (!exportStatus) return;
  clearTimeout(exportSaid);
  exportStatus.textContent = message;
  // The whole of it, when the bar has no room and it is cut short.
  exportStatus.title = message;
  if (busy || message === '') return;
  exportSaid = setTimeout(() => {
    if (exportStatus.textContent === message) exportStatus.textContent = '';
    exportStatus.title = '';
  }, 6000);
}
for (const button of exportButtons) {
  button.addEventListener('click', () => {
    const format = button.dataset['format'] as ExportFormat | undefined;
    send(format === undefined ? { kind: 'export-changes' } : { kind: 'export', format });
  });
}

// Drawn again from the files on disk, for when the screen missed a change
// (a folder left unwatched, a change made while the editor was away).
document.querySelector<HTMLButtonElement>('.dp-reload')?.addEventListener('click', () => send({ kind: 'reload' }));

// `joinPath` is re-exported so the bundle keeps one copy of the path rules the
// renderer and the shell both use; referencing it here makes that explicit.
void joinPath;

send({ kind: 'ready' });
