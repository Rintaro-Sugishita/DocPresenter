// The viewer page: an address on a Git host, or a folder on this computer, in;
// the document as DocPresenter sets it out (design/web-viewer.md).
//
// The page has four faces: the form when nothing is open yet, a folder's
// documents, a document or drawing, and — when a host says the repository is
// not open to everyone — a field for the reader's own access token. What is
// read from a host is read from one commit, and that commit is shown, so a
// shared link means the same thing tomorrow. A folder on this computer cannot
// travel in a link; it is moved about in the page itself.
//
// Around a document the page keeps the place's files as a tree in a side
// panel, which can be closed and widened, shows a document of several sheets
// a sheet at a time with tabs (or in one column), and lets the reader add
// comments in a panel on the other side, saved as a new review file. Light or
// dark follows the system unless the reader picks one. Moving from file to
// file stays in the page, so the host is not asked again.

import {
  attachZoom, DARK_CLASS, describeError, fitOverlays, followColourScheme, useDarkStyle, ZOOM_STYLE, type Locale,
} from '@docpresenter/base';
import { hasMermaid, takeIn, type BuildDiagnostic, type Workspace } from '@docpresenter/build';
import {
  documentNumberOf, isAbout, parseReviewFile, readSettings, reviewTagsFrom, type StoredComment,
} from '@docpresenter/markdown';
import { addressOf, ViewerError, type Addressed, type Fetch, type Host, type Location } from './hosts/index.js';
import { WEB_MESSAGES, type WebMessage } from './messages.js';
import {
  droppedFolder, folderPicker, mayRead, nodeOfHandle, readFolder, recallFolder, rememberFolder,
  type FolderNode, type LocalFolder,
} from './local.js';
import { folderTarget, isWritableFolder } from './editing/folder.js';
import { EditSession } from './editing/session.js';
import type { EditTarget } from './editing/target.js';
import type { WebEditor } from './editing/editor.js';
import { attachReview, draftKey, type WebReview } from './review.js';
import { attachSheetTabs, sheetOfNode, type SheetMode } from './sheets.js';
import {
  beginSignIn, finishSignIn, forgetSignIn, providerFor, readConfig, renewSignIn, type ViewerConfig,
} from './signin.js';
import { Tokens } from './tokens.js';
import { countTree, drawTree, fileTree, foldersOf } from './tree.js';
import { compose, gather, heldWorkspace, isViewable, viewableUnder, type Composed, type FileSource } from './view.js';

/** What the shell around the page hands in: the browser, and how it picks a language. */
export interface ViewerEnvironment {
  readonly window: Window;
  readonly fetch: Fetch;
  /** The theme shipped with the page. */
  readonly shippedTheme: string;
  /** Where the font subsetter is, beside the page. */
  readonly subsetterUrl: string;
  readonly locale: {
    readonly start: { readonly locale: Locale; readonly ask: boolean };
    ask(owner: Document, suggested: Locale): Promise<Locale>;
    select(owner: Document, current: Locale, onChange: (locale: Locale) => void): HTMLSelectElement;
  };
}

/**
 * Where the files shown come from: a repository at a commit, or a folder on
 * this computer. The folder list and the document are drawn the same way for
 * both; only the header and the links differ.
 */
interface Place {
  readonly source: FileSource;
  /** The root of the breadcrumb: `owner/repo`, or the folder's name. */
  readonly label: string;
  /** For the page title at the root. */
  readonly name: string;
  /** The commit (or working folder) line, in the language of the moment. */
  badge(): { readonly text: string; readonly title: string };
  /** True for a folder on this computer: links move within the page. */
  readonly local: boolean;
  readonly truncated: boolean;
  /** Where to view another path here. */
  href(kind: 'blob' | 'tree', path: string): string;
  /** What the header carries beyond the breadcrumb, for the path shown. */
  extras(kind: 'blob' | 'tree', path: string): HTMLElement[];
  /** The commit the PDF's review map names, and whether the files are that commit. */
  readonly commit?: string;
  readonly clean: boolean;
  /** Writes a new review file into the place, for a folder the browser may write to. */
  readonly writeReview?: (name: string, text: string) => Promise<void>;
  /**
   * Where edits are saved, for a place that can be edited: a folder the
   * browser may write to now; a Git host (a commit, a pull request) later.
   */
  readonly editTarget?: () => EditTarget;
  /** The place read again, after a save made files it did not list. */
  readonly reread?: () => Promise<Place>;
}

/** What the page remembers of the reader's choices, in localStorage. */
interface Preferences {
  /** Whether the file list is shown beside a document. */
  side: boolean;
  /** Its width, in pixels. */
  sideWidth: number;
  /** How a document of several sheets is shown. */
  sheets: SheetMode;
  scheme: 'system' | 'light' | 'dark';
  /** Whether the comments panel is open. */
  review: boolean;
  /** The document as wide as the window, rather than its column (reading) or its paper (editing). */
  fullWidth: boolean;
  /** Its width, in pixels. */
  reviewWidth: number;
}

const PREFERENCES: Preferences = { side: true, sideWidth: 260, sheets: 'tabs', scheme: 'system', review: false, fullWidth: false, reviewWidth: 320 };
const PREFERENCES_KEY = 'docpresenter.web.preferences';

/** A directory the browser may be asked to write to (the File System Access API). */
interface WritableDirectory {
  readonly kind: 'directory';
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<WritableDirectory>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }> }>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
}

function isWritableDirectory(value: unknown): value is WritableDirectory {
  const handle = value as Partial<WritableDirectory> | null;
  return handle?.kind === 'directory' && typeof handle.getDirectoryHandle === 'function' && typeof handle.getFileHandle === 'function';
}

/** Starts the page in `env.window`. */
export function startViewer(env: ViewerEnvironment): void {
  const win = env.window;
  const doc = win.document;
  let locale = env.locale.start.locale;
  let t = WEB_MESSAGES.in(locale);
  /** What the page is told beside it (viewer.config.json): the hosts it may sign in to. */
  let config: ViewerConfig = {};
  const tokens = Tokens.of(win);
  /** Tokens the browser would not keep, used while the page stays open. */
  const unkept = new Map<string, string>();
  const tokenFor = (origin: string): string | undefined =>
    Tokens.allowed(origin) ? tokens.get(origin) ?? unkept.get(origin) : undefined;
  /** Hosts already opened, so a redraw asks them nothing again. Keyed by address and token. */
  const opened = new Map<string, Host>();
  /** The folder on this computer open now, if any. */
  let here: Place | undefined;
  /** The host open now, if any: links within it move in the page. */
  let hostHere: { place: Place } | undefined;

  const storage = ((): Storage | undefined => { try { return win.localStorage; } catch { return undefined; } })();
  const prefs: Preferences = ((): Preferences => {
    try {
      const kept = JSON.parse(storage?.getItem(PREFERENCES_KEY) ?? '{}') as Partial<Preferences>;
      return { ...PREFERENCES, ...kept };
    } catch {
      return { ...PREFERENCES };
    }
  })();
  const remember = (): void => {
    try { storage?.setItem(PREFERENCES_KEY, JSON.stringify(prefs)); } catch { /* not kept: the choice lasts the page */ }
  };

  doc.body.classList.add('dpw');
  const bar = element(doc, 'header', 'dpw-bar');
  // The file list, the document and the comments, side by side.
  const layout = element(doc, 'div', 'dpw-layout');
  const side = element(doc, 'aside', 'dpw-side');
  side.hidden = true;
  const reviewPanel = element(doc, 'aside', 'dpw-review');
  reviewPanel.hidden = true;
  const status = element(doc, 'div', 'dpw-status');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const notes = element(doc, 'div', 'dpw-notes');
  const main = element(doc, 'main', 'dpw-doc');
  const theme = doc.createElement('style');
  theme.dataset['dpTheme'] = '';
  doc.head.prepend(theme);
  // The page's own frame is styled in the page; its sheet is read before
  // ours is added, for the dark screen to be made from.
  const frame = [...doc.head.querySelectorAll('style')].map(node => node.textContent ?? '').join('\n');
  const chrome = doc.createElement('style');
  chrome.textContent = ZOOM_STYLE;
  doc.head.append(chrome);
  // Light or dark as the system is, unless the reader chose. The document goes dark with its theme.
  let stopScheme = (): void => undefined;
  const applyScheme = (): void => {
    stopScheme();
    stopScheme = followColourScheme(doc, 'system');
    if (prefs.scheme !== 'system') {
      stopScheme();
      stopScheme = () => undefined;
      doc.documentElement.classList.toggle(DARK_CLASS, prefs.scheme === 'dark');
    }
  };
  applyScheme();
  useDarkStyle(doc, 'frame', frame + '\n' + ZOOM_STYLE);
  layout.append(side, main, reviewPanel);
  doc.body.append(bar, status, notes, layout);
  side.style.width = `${prefs.sideWidth}px`;
  // The panels stay in view just under the bar, however tall the bar wraps.
  const barHeight = (): void => { doc.documentElement.style.setProperty('--dpw-bar', `${bar.offsetHeight}px`); };
  const Observer = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  if (Observer) new Observer(barHeight).observe(bar);
  /** A phone's width: the file list lies over the document, and opens only when asked. */
  const narrow = (): boolean => win.innerWidth < 700;
  let narrowSide = false;
  const sideShown = (): boolean => (narrow() ? narrowSide : prefs.side);
  reviewPanel.style.width = `${prefs.reviewWidth}px`;

  const say = (text: string, kind: 'ok' | 'busy' | 'refused' = 'ok'): void => {
    status.textContent = text;
    status.dataset['kind'] = kind;
    status.hidden = text === '';
  };
  /** A ViewerError in the reader's words; anything else as it came. */
  const explain = (error: unknown, otherwise: (message: string) => string = message => message): string =>
    error instanceof ViewerError ? t(error.id as WebMessage, error.params) : otherwise(describeError(error, locale));
  const fail = (error: unknown): void => { say(explain(error), 'refused'); };

  /** Redraws everything in the chosen language. Set by whichever face is showing. */
  let redraw: () => void = () => undefined;
  const useLocale = (chosen: Locale): void => {
    if (chosen === locale) return;
    locale = chosen;
    t = WEB_MESSAGES.in(locale);
    redraw();
  };
  const language = (): HTMLElement => {
    const label = element(doc, 'label', 'dpw-language');
    label.append(text(doc, t('web.language')), env.locale.select(doc, locale, useLocale));
    return label;
  };
  /** Light, dark, or as the system is. */
  const scheme = (): HTMLElement => {
    const label = element(doc, 'label', 'dpw-scheme');
    const select = doc.createElement('select');
    for (const value of ['system', 'light', 'dark'] as const) {
      const option = doc.createElement('option');
      option.value = value;
      option.textContent = t(`web.scheme.${value}`);
      option.selected = prefs.scheme === value;
      select.append(option);
    }
    select.addEventListener('change', () => {
      prefs.scheme = select.value as Preferences['scheme'];
      remember();
      applyScheme();
    });
    label.append(text(doc, t('web.scheme.label')), select);
    return label;
  };

  /**
   * Draws the Mermaid blocks in `root`, if `body` has any. Mermaid is most of
   * the page's weight, so it is fetched only for a document that draws with
   * it; a document without is shown without ever loading it.
   */
  const drawn = async (root: HTMLElement, body: string, flatten = false): Promise<void> => {
    if (!hasMermaid(body)) return;
    let mermaid: typeof import('@docpresenter/editor/mermaid');
    try {
      mermaid = await loadMermaid();
    } catch (error) {
      throw new ViewerError('web.mermaid.unavailable', { message: describeError(error, locale) }, error);
    }
    await mermaid.drawMermaid(root, locale);
    if (flatten) await mermaid.flattenMermaid(root);
  };

  const showForm = (given = ''): void => {
    doc.documentElement.lang = locale;
    doc.title = t('web.title');
    bar.replaceChildren(brand(doc), spacer(doc), scheme(), language());
    theme.textContent = '';
    notes.replaceChildren();
    leaveDocument();
    const form = element(doc, 'form', 'dpw-form');
    const heading = element(doc, 'h1');
    heading.textContent = t('web.title');
    const intro = element(doc, 'p');
    intro.textContent = t('web.intro');
    const label = element(doc, 'label');
    label.htmlFor = 'dpw-src';
    label.textContent = t('web.input.label');
    const input = doc.createElement('input');
    input.id = 'dpw-src';
    input.name = 'src';
    input.type = 'url';
    input.required = true;
    input.placeholder = t('web.input.placeholder');
    input.value = given;
    const button = doc.createElement('button');
    button.type = 'submit';
    button.textContent = t('web.input.open');
    const row = element(doc, 'div', 'dpw-row');
    row.append(input, button);
    const forms = element(doc, 'p', 'dpw-hint');
    forms.textContent = t('web.input.forms');
    form.append(heading, intro, label, row, forms);
    form.addEventListener('submit', event => {
      if (addressOf(input.value)) return;
      event.preventDefault();
      say(t('web.error.address'), 'refused');
    });
    main.replaceChildren(form, localSection());
    redraw = () => showForm(input.value);
  };

  /** The way in for a folder on this computer: the dialog, a drop, or the folder kept from last time. */
  const localSection = (): HTMLElement => {
    const section = element(doc, 'section', 'dpw-form dpw-local');
    const heading = element(doc, 'h2');
    heading.textContent = t('web.local.heading');
    const intro = element(doc, 'p');
    intro.textContent = t('web.local.text');
    const row = element(doc, 'div', 'dpw-row');
    const pick = folderPicker(win);
    if (pick) {
      row.append(button(doc, t('web.local.pick'), async () => {
        let handle;
        try {
          handle = await pick();
        } catch {
          return; // The reader closed the dialog.
        }
        void rememberFolder(win, handle);
        await openFolder(nodeOfHandle(handle), '', handle);
      }));
    }
    const drop = element(doc, 'div', 'dpw-drop');
    drop.textContent = t('web.local.drop');
    row.append(drop);
    section.append(heading, intro, row);
    if (!pick) {
      const note = element(doc, 'p', 'dpw-hint');
      note.textContent = t('web.local.noPicker');
      section.append(note);
    }
    void recallFolder(win).then(kept => {
      if (!kept || !section.isConnected) return;
      section.append(button(doc, t('web.local.reopen', { name: kept.name }), () => reopen(kept, '')));
    });
    return section;
  };

  /** Opens a folder kept from last time. Runs in a click: the browser asks the reader first. */
  const reopen = async (kept: Parameters<typeof nodeOfHandle>[0] & Parameters<typeof mayRead>[0], path: string): Promise<void> => {
    try {
      if (!await mayRead(kept)) { say(t('web.local.denied'), 'refused'); return; }
    } catch {
      say(t('web.local.denied'), 'refused');
      return;
    }
    await openFolder(nodeOfHandle(kept), path, kept);
  };

  /** Reads a folder in, and shows `path` in it. */
  const openFolder = async (node: FolderNode, path: string, handle?: unknown): Promise<void> => {
    say(t('web.local.reading', { count: '0' }), 'busy');
    let folder: LocalFolder;
    try {
      folder = await readFolder(node, count => say(t('web.local.reading', { count: String(count) }), 'busy'));
    } catch (error) {
      say(t('web.local.failed', { message: describeError(error, locale) }), 'refused');
      return;
    }
    here = localPlace(folder, isWritableDirectory(handle) ? handle : undefined, node);
    hostHere = undefined;
    move(path, path === '' ? 'tree' : 'blob', true);
  };

  /** Moves within the open folder, as a link would, and keeps the browser's back button working. */
  const move = (path: string, kind: 'blob' | 'tree', replace = false): void => {
    if (!here) return;
    const state = { local: path, kind };
    const url = here.href(kind, path);
    if (replace) win.history.replaceState(state, '', url);
    else win.history.pushState(state, '', url);
    void showPlace(here, path, kind);
  };

  const localPlace = (folder: LocalFolder, handle: WritableDirectory | undefined, node: FolderNode): Place => {
    const { branch, sha } = folder.git;
    const short = sha?.slice(0, 7) ?? '';
    return {
      source: folder,
      label: folder.name,
      name: folder.name,
      badge: () => ({
        text: sha === undefined ? t('web.local.noGit')
          : branch === undefined ? t('web.local.atSha', { sha: short }) : t('web.local.at', { branch, sha: short }),
        title: [t('web.local.note'), sha].filter(Boolean).join('\n'),
      }),
      local: true,
      truncated: folder.truncated,
      href: (_kind, path) => `?${new URLSearchParams({ local: path, ...langParam() }).toString()}`,
      extras: () => [],
      ...(sha === undefined ? {} : { commit: sha }),
      clean: false,
      ...(handle ? { writeReview: writeInto(handle) } : {}),
      ...(isWritableFolder(handle) ? { editTarget: () => folderTarget(handle, () => t('web.edit.denied')) } : {}),
      reread: async () => {
        here = localPlace(await readFolder(node), handle, node);
        return here;
      },
    };
  };

  /** Writes a new review file into the folder's reviews/, asking the browser for leave to write first. */
  const writeInto = (handle: WritableDirectory) => async (name: string, body: string): Promise<void> => {
    if (handle.requestPermission && (await handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted') {
      if (await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error(t('web.local.denied'));
    }
    const reviews = await handle.getDirectoryHandle('reviews', { create: true });
    const file = await reviews.getFileHandle(name, { create: true });
    const writable = await file.createWritable();
    await writable.write(body);
    await writable.close();
  };

  /** `lang=` carried over, when the page was opened with one. */
  const langParam = (): Record<string, string> => {
    const asked = new URLSearchParams(win.location.search).get('lang');
    return asked ? { lang: asked } : {};
  };

  // A folder can be dropped anywhere on the page, whatever it shows.
  doc.addEventListener('dragover', event => {
    if (![...(event.dataTransfer?.types ?? [])].includes('Files')) return;
    event.preventDefault();
    doc.body.classList.add('dpw-dragging');
  });
  doc.addEventListener('dragleave', event => {
    if (event.relatedTarget === null) doc.body.classList.remove('dpw-dragging');
  });
  doc.addEventListener('drop', event => {
    doc.body.classList.remove('dpw-dragging');
    const dropped = droppedFolder(event);
    if (!dropped) return;
    event.preventDefault();
    void (async () => {
      const node = await dropped.node;
      if (!node) { say(t('web.local.notFolder'), 'refused'); return; }
      const handle = await dropped.handle;
      if (handle) void rememberFolder(win, handle);
      await openFolder(node, '', handle);
    })();
  });
  win.addEventListener('popstate', event => {
    const state = event.state as { local?: string; hosted?: string; kind?: 'blob' | 'tree' } | null;
    if (state?.local !== undefined && here) { void showPlace(here, state.local, state.kind ?? 'tree'); return; }
    if (state?.hosted !== undefined && hostHere) { void showPlace(hostHere.place, state.hosted, state.kind ?? 'blob'); return; }
    // A move within a repository: the host kept its answers, so this asks it nothing again.
    const address = new URLSearchParams(win.location.search).get('src');
    if (address) void open(address);
  });

  /** A link to a path in a place. Within a folder on this computer it moves in the page. */
  const linkTo = (place: Place, kind: 'blob' | 'tree', path: string, label: string): HTMLAnchorElement => {
    const link = doc.createElement('a');
    link.href = place.href(kind, path);
    link.textContent = label;
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      if (editing && !stopEditing()) return;
      if (place.local) { move(path, kind); return; }
      // Within a repository too the page moves itself: the file list stays, and nothing is fetched twice.
      win.history.pushState({ hosted: path, kind }, '', place.href(kind, path));
      void showPlace(place, path, kind);
    });
    return link;
  };

  /** A link to this page showing another address. */
  const viewLink = (address: string): string => {
    const query = new URLSearchParams({ src: address });
    const asked = new URLSearchParams(win.location.search).get('lang');
    if (asked) query.set('lang', asked);
    return `?${query.toString()}`;
  };

  const open = async (address: string): Promise<void> => {
    const addressed = addressOf(address);
    if (!addressed) {
      showForm(address);
      say(t('web.error.address'), 'refused');
      return;
    }
    // A token from signing in is renewed before it runs out, without asking the reader.
    await renewSignIn(win, env.fetch, config, tokens, addressed.origin);
    const token = tokenFor(addressed.origin);
    const key = `${address}\n${token ?? ''}`;
    const host = opened.get(key) ?? addressed.open({ fetch: env.fetch, ...(token === undefined ? {} : { token }) });
    opened.set(key, host);
    // The host keeps its answers, so a redraw costs no requests.
    redraw = () => { void open(address); };
    bar.replaceChildren(brand(doc), spacer(doc), language());
    notes.replaceChildren();
    say(t('web.step.resolve', { repo: host.label }), 'busy');
    try {
      const location = await host.resolve();
      const { paths, truncated } = await host.files(location);
      // The same repository at the same commit is the same place: its tree keeps its folders open.
      const place = hostHere?.place.label === location.label && hostHere.place.commit === location.sha
        ? hostHere.place : hostPlace(host, location, paths, truncated);
      hostHere = { place };
      here = undefined;
      win.history.replaceState({ hosted: location.path, kind: location.kind }, '', win.location.href);
      await showPlace(place, location.path, location.kind);
    } catch (error) {
      fail(error);
      if (error instanceof ViewerError && error.wantsToken) showTokenForm(host, addressed, address);
    }
  };

  /** A repository at a commit, as a place. */
  const hostPlace = (host: Host, location: Location, paths: readonly string[], truncated: boolean): Place => {
    const short = location.sha.slice(0, 7);
    return {
      source: { paths, text: path => host.text(location, path), image: path => host.image(location, path) },
      label: location.label,
      name: location.name,
      badge: () => ({
        text: location.ref === location.sha ? t('web.atSha', { sha: short }) : t('web.at', { ref: location.ref, sha: short }),
        title: location.sha,
      }),
      local: false,
      truncated,
      href: (kind, path) => viewLink(host.webUrl({ kind, path, sha: location.sha })),
      extras: (kind, path) => {
        const pinned = new URL(win.location.href);
        pinned.search = viewLink(host.webUrl({ kind, path, sha: location.sha }));
        const copy = button(doc, t('web.copyLink'), async () => {
          try {
            await win.navigator.clipboard.writeText(pinned.toString());
            say(t('web.copied'));
          } catch {
            say(t('web.copyFailed'), 'refused');
          }
        });
        const out = doc.createElement('a');
        out.href = host.webUrl({ kind, path, sha: location.sha }, location.ref);
        out.textContent = t('web.onHost', { host: host.name });
        out.target = '_blank';
        out.rel = 'noopener';
        const address = new URLSearchParams(win.location.search).get('src') ?? '';
        const forget = tokenFor(host.origin) === undefined ? [] : [forgetButton(host.origin, address)];
        return [copy, out, ...forget];
      },
      commit: location.sha,
      clean: true,
    };
  };

  /** Shows a path in a place: a folder's documents, a document, or why neither. */
  const showPlace = async (place: Place, path: string, kind: 'blob' | 'tree'): Promise<void> => {
    // Moving away from a file being edited: only once its changes are saved or given up.
    if (editing && !stopEditing()) return;
    redraw = () => { void showPlace(place, path, kind); };
    try {
      const { paths } = place.source;
      const present = new Set(paths);
      const isFolder = path === '' || (!present.has(path) && paths.some(one => one.startsWith(`${path}/`)));
      if (kind === 'tree' || isFolder) {
        showFolder(place, path);
      } else if (!present.has(path)) {
        throw new ViewerError(place.truncated ? 'web.truncated' : 'web.error.notInRepo', { path });
      } else if (!isViewable(path)) {
        throw new ViewerError('web.error.notViewable', { path });
      } else {
        await showDocument(place, path);
      }
    } catch (error) {
      fail(error);
    }
  };

  /** Asks for the reader's token for a host that would not open without one. */
  const showTokenForm = (host: Host, addressed: Addressed, address: string): void => {
    const origin = addressed.origin;
    theme.textContent = '';
    const box = element(doc, 'form', 'dpw-form');
    const heading = element(doc, 'h1');
    heading.textContent = t('web.token.title', { host: host.name });
    const intro = element(doc, 'p');
    box.append(heading, intro);
    if (!Tokens.allowed(origin)) {
      intro.textContent = t('web.token.http', { origin });
      main.replaceChildren(box);
      return;
    }
    intro.textContent = t('web.token.text', { origin });
    // Where the page may sign in to the host, that comes first: no token to make and paste.
    const provider = providerFor(config, origin);
    if (provider) {
      const signIn = button(doc, t('web.signin.button', { host: host.name }), async () => {
        try {
          await beginSignIn(win, provider, win.location.href);
        } catch (error) {
          say(t('web.signin.failed', { message: describeError(error, locale) }), 'refused');
        }
      });
      signIn.className = 'dpw-primary dpw-signin';
      const or = element(doc, 'p', 'dpw-hint');
      or.textContent = t('web.signin.or');
      box.append(signIn, or);
    }
    const make = doc.createElement('a');
    make.href = host.tokenHelp.url;
    make.target = '_blank';
    make.rel = 'noopener';
    make.textContent = t('web.token.make', { scope: host.tokenHelp.scope });
    const label = element(doc, 'label');
    label.htmlFor = 'dpw-token';
    label.textContent = t('web.token.label');
    const input = doc.createElement('input');
    input.id = 'dpw-token';
    input.type = 'password';
    input.autocomplete = 'off';
    input.required = true;
    const use = doc.createElement('button');
    use.type = 'submit';
    use.textContent = t('web.token.use');
    const row = element(doc, 'div', 'dpw-row');
    row.append(input, use);
    box.append(make, label, row);
    if (tokenFor(origin) !== undefined) box.append(forgetButton(origin, address));
    box.addEventListener('submit', event => {
      event.preventDefault();
      const value = input.value.trim();
      if (value === '') return;
      if (!tokens.set(origin, value)) {
        unkept.set(origin, value);
        say(t('web.token.notKept'));
      }
      void open(address);
    });
    main.replaceChildren(box);
    redraw = () => { void open(address); };
    input.focus();
  };

  /**
   * A reload, or a link, that names a path in a folder on this computer: the
   * folder itself did not come with it. The one kept from last time is offered
   * when the browser kept one; otherwise the reader picks it again.
   */
  const showLost = async (path: string): Promise<void> => {
    showForm();
    const kept = await recallFolder(win);
    if (!kept) { say(t('web.local.lost'), 'refused'); return; }
    const again = button(doc, t('web.local.reopen', { name: kept.name }), () => reopen(kept, path));
    again.classList.add('dpw-primary');
    main.prepend(again);
    again.focus();
  };

  const forgetButton = (origin: string, address: string): HTMLButtonElement => button(doc, t('web.token.forget'), () => {
    tokens.forget(origin);
    forgetSignIn(win, origin);
    unkept.delete(origin);
    for (const key of [...opened.keys()]) if (key.startsWith(`${address}\n`)) opened.delete(key);
    void open(address).then(() => { if (status.dataset['kind'] !== 'refused') say(t('web.token.forgotten', { origin })); });
  });

  const header = (place: Place, at: string, kind: 'blob' | 'tree', more: readonly HTMLElement[] = []): HTMLElement[] => {
    const crumb = element(doc, 'span', 'dpw-crumb');
    crumb.append(linkTo(place, 'tree', '', place.label));
    let walked = '';
    const parts = at === '' ? [] : at.split('/');
    parts.forEach((part, i) => {
      walked = walked === '' ? part : `${walked}/${part}`;
      crumb.append(text(doc, ' / '));
      if (i === parts.length - 1) {
        const last = element(doc, 'strong');
        last.textContent = part;
        crumb.append(last);
      } else {
        crumb.append(linkTo(place, 'tree', walked, part));
      }
    });
    const commit = element(doc, 'code', 'dpw-commit');
    const badge = place.badge();
    commit.textContent = badge.text;
    commit.title = badge.title;
    const another = doc.createElement('a');
    another.href = '?';
    another.textContent = t('web.another');
    const lead = kind === 'blob' ? [sideToggle()] : [];
    return [...lead, brand(doc), crumb, commit, spacer(doc), ...more, ...place.extras(kind, at), another, scheme(), language()];
  };

  /** The button that shows or hides the file list beside a document. */
  const sideToggle = (): HTMLButtonElement => {
    const made = button(doc, '☰', () => {
      if (narrow()) narrowSide = !narrowSide;
      else { prefs.side = !prefs.side; remember(); }
      side.hidden = !sideShown();
      made.setAttribute('aria-pressed', String(sideShown()));
    });
    made.className = 'dpw-side-toggle';
    made.title = t('web.side.toggle');
    made.setAttribute('aria-label', t('web.side.toggle'));
    made.setAttribute('aria-pressed', String(sideShown()));
    return made;
  };

  /** The tree's folders open and its filter, per place, kept while the page is open. */
  const trees = new Map<string, { open: Set<string>; query: string }>();
  const treeState = (place: Place, key: string): { open: Set<string>; query: string } => {
    const id = `${key}\n${place.label}\n${place.commit ?? ''}`;
    let state = trees.get(id);
    if (!state) { state = { open: new Set(), query: '' }; trees.set(id, state); }
    return state;
  };
  const treeLabels = (): Parameters<typeof drawTree>[2]['labels'] => ({
    filter: t('web.tree.filter'), none: t('web.tree.none'), expand: t('web.tree.expand'), collapse: t('web.tree.collapse'),
  });

  /** The file list beside a document: the place's tree, the document marked and its folders open. */
  const drawSide = (place: Place, current: string): void => {
    const state = treeState(place, 'side');
    for (const folder of foldersOf(current)) state.open.add(folder);
    const scroll = side.querySelector('.dpw-tree-list')?.scrollTop ?? 0;
    const head = element(doc, 'div', 'dpw-side-head');
    const title = element(doc, 'span');
    title.textContent = t('web.side.title');
    const close = button(doc, '×', () => {
      if (narrow()) narrowSide = false;
      else { prefs.side = false; remember(); }
      side.hidden = true;
      bar.querySelector('.dpw-side-toggle')?.setAttribute('aria-pressed', 'false');
    });
    close.className = 'dpw-side-close';
    close.title = t('web.side.toggle');
    close.setAttribute('aria-label', t('web.side.toggle'));
    head.append(title, close);
    const tree = drawTree(doc, fileTree(place.source.paths), {
      link: (path, label) => linkTo(place, 'blob', path, label),
      current, open: state.open, query: state.query, labels: treeLabels(),
      changed() { state.query = this.query; },
    });
    side.replaceChildren(head, tree, resizer(side, 'sideWidth', 'right'));
    const list = side.querySelector('.dpw-tree-list');
    if (list) list.scrollTop = scroll;
    // On a phone a file picked from the list closes the list, to show the file.
    narrowSide = false;
    side.hidden = !sideShown();
    // The file open now is in sight, the first time the list is drawn for it.
    if (scroll === 0) side.querySelector('.dpw-tree-current')?.scrollIntoView?.({ block: 'nearest' });
  };

  /**
   * The edge of a panel that the reader drags to widen or narrow it. Its
   * width is kept for next time; a double-click puts back the usual width.
   */
  const resizer = (panel: HTMLElement, key: 'sideWidth' | 'reviewWidth', edge: 'left' | 'right'): HTMLElement => {
    const grip = element(doc, 'div', `dpw-resize dpw-resize-${edge}`);
    grip.title = t('web.side.resize');
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'vertical');
    const clamp = (width: number): number => Math.round(Math.max(160, Math.min(width, win.innerWidth * 0.6)));
    grip.addEventListener('pointerdown', event => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = panel.getBoundingClientRect().width;
      grip.setPointerCapture?.(event.pointerId);
      doc.body.classList.add('dpw-resizing');
      const move = (moved: PointerEvent): void => {
        const delta = moved.clientX - startX;
        prefs[key] = clamp(startWidth + (edge === 'right' ? delta : -delta));
        panel.style.width = `${prefs[key]}px`;
      };
      const up = (): void => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        doc.body.classList.remove('dpw-resizing');
        remember();
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
    });
    grip.addEventListener('dblclick', () => {
      prefs[key] = PREFERENCES[key];
      panel.style.width = `${prefs[key]}px`;
      remember();
    });
    return grip;
  };
  // Beside the comments, not in them: inside, it would scroll away with the list.
  reviewPanel.before(resizer(reviewPanel, 'reviewWidth', 'left'));

  /**
   * The button that spreads the document to the window's width and back.
   * Reading, the document leaves its column; editing, the pages their paper.
   * The choice is kept for next time, for both.
   */
  let widen: ((on: boolean) => void) | undefined;
  const widthToggle = (): HTMLElement => {
    const made = button(doc, t('web.width.label'), () => {
      prefs.fullWidth = !prefs.fullWidth;
      remember();
      made.setAttribute('aria-pressed', String(prefs.fullWidth));
      doc.body.classList.toggle('dpw-full', prefs.fullWidth);
      widen?.(prefs.fullWidth);
    });
    made.className = 'dpw-width-toggle';
    made.title = t('web.width.title');
    made.setAttribute('aria-pressed', String(prefs.fullWidth));
    doc.body.classList.toggle('dpw-full', prefs.fullWidth);
    return made;
  };

  /** The review attached to the document shown, if the panel is open. */
  let review: WebReview | undefined;
  /** Takes down what belongs to the document shown: the side panels and the review. */
  const leaveDocument = (): void => {
    review?.detach();
    review = undefined;
    side.hidden = true;
    reviewPanel.hidden = true;
    doc.body.classList.remove('dpw-with-side');
  };

  const showFolder = (place: Place, folder: string): void => {
    const { paths } = place.source;
    doc.documentElement.lang = locale;
    doc.title = `${folder === '' ? place.name : folder} — ${t('web.title')}`;
    bar.replaceChildren(...header(place, folder, 'tree'));
    theme.textContent = '';
    notes.replaceChildren();
    leaveDocument();
    say(place.truncated ? t(place.local ? 'web.local.truncated' : 'web.truncated', { count: String(paths.length) }) : '');
    const tree = fileTree(paths, folder);
    const { documents, drawings } = countTree(tree);
    const list = element(doc, 'section', 'dpw-folder');
    const heading = element(doc, 'h1');
    heading.textContent = t('web.folder', { path: folder === '' ? t('web.folder.root') : folder });
    const count = element(doc, 'p', 'dpw-hint');
    count.textContent = t('web.folder.count', { documents: String(documents), drawings: String(drawings) });
    list.append(heading, count);
    if (folder !== '') {
      const parent = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '';
      list.append(linkTo(place, 'tree', parent, `↑ ${t('web.folder.up')}`));
    }
    if (documents + drawings === 0) {
      const empty = element(doc, 'p');
      empty.textContent = t('web.folder.empty');
      list.append(empty);
    } else {
      // Folders open the first time when there are few enough files to take in at a glance.
      const state = treeState(place, `folder:${folder}`);
      if (!trees.has(`opened:${folder}`) && documents + drawings <= 80) {
        const all = (node: typeof tree): string[] => node.folders.flatMap(child => [child.path, ...all(child)]);
        for (const path of all(tree)) state.open.add(path);
      }
      trees.set(`opened:${folder}`, state);
      list.append(drawTree(doc, tree, {
        link: (path, label) => linkTo(place, 'blob', path, label),
        open: state.open, query: state.query, labels: treeLabels(),
        changed() { state.query = this.query; },
      }));
    }
    main.replaceChildren(list);
  };

  /** The file being edited, while it is. */
  let editing: { readonly session: EditSession; readonly editor: WebEditor; readonly stop: () => void } | undefined;

  /**
   * Leaves the editing screen. With changes not saved, the reader is asked
   * first; false when they chose to stay.
   */
  const stopEditing = (): boolean => {
    if (!editing) return true;
    editing.editor.flush();
    const count = editing.session.changes().length;
    if (count > 0 && !win.confirm(t('web.edit.discard', { count: String(count) }))) return false;
    editing.stop();
    editing = undefined;
    return true;
  };

  /** Files the editing screen may open: documents, drawings, tables and the rest a document takes in. */
  const EDITABLE = /\.(md|dgm|table|mmd|ermlx|csv)$/i;

  /** Opens the file in the editing screen, for a place whose files can be saved. */
  const startEditing = async (place: Place, path: string, pictures: ReadonlyMap<string, string | undefined>): Promise<void> => {
    const target = place.editTarget?.();
    if (!target) return;
    try {
      // From the reader's press: the browser asks for leave to write here.
      await target.prepare();
    } catch {
      say(t('web.edit.denied'), 'refused');
      return;
    }
    const session = new EditSession(target);
    const wanted = place.source.paths.filter(one => EDITABLE.test(one) && !/(^|\/)(node_modules|\.git)\//.test(one));
    let done = 0;
    say(t('web.edit.loading', { count: '0' }), 'busy');
    // Read from the target, as it is now: the save is checked against exactly this.
    for (let i = 0; i < wanted.length; i += 16) {
      await Promise.all(wanted.slice(i, i + 16).map(async one => { session.load(one, await target.read(one)); }));
      done += Math.min(16, wanted.length - i);
      say(t('web.edit.loading', { count: String(done) }), 'busy');
    }
    const settingsPath = '.docpresenter/settings.yml';
    const settingsText = place.source.paths.includes(settingsPath) ? await place.source.text(settingsPath).catch(() => undefined) : undefined;
    let repository: unknown;
    try { repository = readSettings(settingsText); } catch { repository = undefined; }
    const images = new Map([...pictures].filter((entry): entry is [string, string] => entry[1] !== undefined));
    let mountWebEditor: typeof import('./editing/editor.js').mountWebEditor;
    try {
      ({ mountWebEditor } = await import('./editing/editor.js'));
    } catch (error) {
      say(t('web.edit.failed', { message: describeError(error, locale) }), 'refused');
      return;
    }

    // The screen is the editor's now: no comments, no tabs of the viewer's own.
    review?.detach();
    review = undefined;
    reviewPanel.hidden = true;
    notes.replaceChildren();
    const root = element(doc, 'div', 'dpw-editor');
    main.replaceChildren(root);
    doc.body.classList.add('dpw-editing');

    const state = element(doc, 'span', 'dpw-edit-state');
    const saveButton = button(doc, t('web.edit.save'), () => save());
    saveButton.className = 'dpw-primary dpw-edit-save';
    saveButton.title = 'Ctrl+S';
    const doneButton = button(doc, t('web.edit.done'), () => {
      if (!stopEditing()) return;
      void showPlace(place, path, 'blob');
    });
    doneButton.className = 'dpw-edit-done';
    const showState = (): void => {
      const count = session.changes().length;
      state.textContent = count === 0 ? t('web.edit.clean') : t('web.edit.unsaved', { count: String(count) });
      state.dataset['dirty'] = String(count > 0);
      saveButton.disabled = count === 0;
    };
    bar.replaceChildren(...header(place, path, 'blob', [saveButton, state, doneButton, widthToggle()]));
    doc.title = `${path.slice(path.lastIndexOf('/') + 1)} — ${t('web.edit.start')} — ${t('web.title')}`;

    let current = place;
    const editor = mountWebEditor({
      root, path, session, images, locale, repository, fullWidth: prefs.fullWidth,
      fetchImage: one => current.source.image(one).catch(() => undefined),
      paths: () => current.source.paths,
      onChange: showState,
      onError: message => say(message, 'refused'),
    });
    widen = on => editor.setFullWidth(on);

    const save = async (): Promise<void> => {
      editor.flush();
      if (session.changes().length === 0) { showState(); return; }
      saveButton.disabled = true;
      say(t('web.edit.saving'), 'busy');
      try {
        const result = await session.save({ message: t('web.edit.message', { path }) });
        if (result.kind === 'conflict') {
          say(t('web.edit.conflict', { paths: result.paths.join(', ') }), 'refused');
          const takeTheirs = button(doc, t('web.edit.takeTheirs'), async () => {
            for (const one of result.paths) await session.reload(one);
            editor.redraw();
            notes.replaceChildren();
            showState();
            say('');
          });
          notes.replaceChildren(takeTheirs);
        } else {
          notes.replaceChildren();
          say(t('web.edit.saved', { count: String(result.paths.length) }));
          // A file made here is one the place's list did not have.
          if (current.reread && result.paths.some(one => !current.source.paths.includes(one))) {
            current = await current.reread();
            drawSide(current, path);
          }
        }
      } catch (error) {
        say(t('web.edit.failed', { message: describeError(error, locale) }), 'refused');
      } finally {
        showState();
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      void save();
    };
    const onLeave = (event: BeforeUnloadEvent): void => {
      editor.flush();
      if (session.changes().length > 0) event.preventDefault();
    };
    win.addEventListener('keydown', onKey, true);
    win.addEventListener('beforeunload', onLeave);
    editing = {
      session, editor,
      stop: () => {
        win.removeEventListener('keydown', onKey, true);
        win.removeEventListener('beforeunload', onLeave);
        editor.destroy();
        widen = undefined;
        doc.body.classList.remove('dpw-editing');
      },
    };
    showState();
    say('');
  };

  /** The sheet chosen in each document, while the page is open. */
  const sheetChosen = new Map<string, number>();
  /** The comments of the repository and the tag candidates, read once per place. */
  const reviews = new Map<string, Promise<{ comments: StoredComment[]; tags: string[] }>>();
  const reviewOf = (place: Place, path: string, number: string | undefined): Promise<{ comments: StoredComment[]; tags: string[] }> => {
    const key = `${place.label}\n${place.commit ?? ''}\n${path}`;
    let found = reviews.get(key);
    if (!found) {
      found = (async () => {
        const { paths } = place.source;
        const rounds = paths.filter(one => /\.review\.yml$/i.test(one));
        const texts = await Promise.all(rounds.map(one => place.source.text(one).catch(() => undefined)));
        const comments = rounds.flatMap((round, i) => {
          const body = texts[i];
          try { return body === undefined ? [] : parseReviewFile(body, round); } catch { return []; }
        }).filter(comment => isAbout(comment, path, number));
        const settingsPath = '.docpresenter/settings.yml';
        const settings = paths.includes(settingsPath) ? await place.source.text(settingsPath).catch(() => undefined) : undefined;
        let tags: string[] = [];
        try { tags = reviewTagsFrom(readSettings(settings)); } catch { /* settings that do not read give no candidates */ }
        return { comments, tags };
      })();
      reviews.set(key, found);
    }
    return found;
  };

  const showDocument = async (place: Place, path: string): Promise<void> => {
    const { source, truncated } = place;
    const options = { locale, shippedTheme: env.shippedTheme };
    const { held, complete } = await gather(
      source, workspace => { compose(workspace, path, options); },
      count => say(t('web.step.files', { count: String(count) }), 'busy'));
    const workspace = withInline(heldWorkspace(source, held), env.fetch);

    // Pictures on the web are taken in as the build takes them in.
    const first = compose(workspace, path, options);
    const trouble: BuildDiagnostic[] = [];
    const inlined = await takeIn(workspace, first.prepared, trouble);
    const composed = inlined.size === 0 ? first : compose(workspace, path, { ...options, inlined });

    doc.documentElement.lang = locale;
    doc.title = `${composed.title} — ${t('web.title')}`;
    review?.detach();
    review = undefined;
    theme.textContent = composed.style;
    useDarkStyle(doc, 'theme', composed.style);
    main.innerHTML = composed.body;
    addZooms(main, locale);
    drawSide(place, path);

    // A document of several sheets, a sheet at a time; the sheet chosen is kept per document.
    const sheetKey = `${place.label}\n${path}`;
    let tabs: ReturnType<typeof attachSheetTabs>;
    const drawTabs = (): void => {
      tabs = attachSheetTabs(main, {
        mode: prefs.sheets, selected: sheetChosen.get(sheetKey) ?? 1, label: t('web.sheets.label'),
        onSelect: index => { sheetChosen.set(sheetKey, index); },
      });
    };
    drawTabs();
    const more: HTMLElement[] = [button(doc, t('web.pdf.make'), () => downloadPdf(pdfButton, composed, workspace, place, held, path))];
    const pdfButton = more[0] as HTMLButtonElement;
    if (main.querySelectorAll('section.dp-sheet').length > 1) {
      const mode = button(doc, '', () => {
        prefs.sheets = prefs.sheets === 'tabs' ? 'scroll' : 'tabs';
        remember();
        drawTabs();
        label();
      });
      mode.className = 'dpw-sheets-toggle';
      mode.title = t('web.sheets.toggle');
      const label = (): void => {
        mode.textContent = prefs.sheets === 'tabs' ? t('web.sheets.scroll') : t('web.sheets.tabs');
      };
      label();
      more.push(mode);
    }
    const reviewToggle = button(doc, t('web.review.toggle'), () => {
      prefs.review = !prefs.review;
      remember();
      void showReview();
    });
    reviewToggle.className = 'dpw-review-toggle';
    reviewToggle.title = t('web.review.toggleTitle');
    more.push(reviewToggle, widthToggle());
    if (place.editTarget) {
      const edit = button(doc, t('web.edit.start'), () => startEditing(place, path, held.images));
      edit.className = 'dpw-edit-start';
      edit.title = t('web.edit.startTitle');
      more.unshift(edit);
    }
    bar.replaceChildren(...header(place, path, 'blob', more));

    /** Opens or closes the comments beside the document, as the reader last left them. */
    const showReview = async (): Promise<void> => {
      reviewToggle.setAttribute('aria-pressed', String(prefs.review));
      if (!prefs.review) {
        review?.detach();
        review = undefined;
        reviewPanel.hidden = true;
        return;
      }
      reviewPanel.hidden = false;
      if (review) return;
      const source = held.texts.get(path);
      const number = source === undefined ? undefined : documentNumberOf(source);
      const { comments, tags } = await reviewOf(place, path, number);
      if (!main.isConnected || review || !prefs.review) return;
      review = attachReview({
        locale, main, panel: reviewPanel, root: composed.root, document: path, number,
        read: file => workspace.read(file)?.replace(/\r\n?/g, '\n'),
        existing: comments, tags, storage, key: draftKey(place.label, path), paths: place.source.paths,
        commit: place.commit, uncommitted: !place.clean,
        writeToFolder: place.writeReview,
        download: (name, body) => download(doc, name, new TextEncoder().encode(body), 'text/yaml'),
        say: (words, kind) => say(words, kind),
        reveal: node => {
          const sheet = sheetOfNode(main, node);
          if (sheet !== undefined && tabs) { tabs.select(sheet); sheetChosen.set(sheetKey, sheet); }
        },
        open: () => {
          if (prefs.review) return;
          prefs.review = true;
          remember();
          reviewToggle.setAttribute('aria-pressed', 'true');
          reviewPanel.hidden = false;
        },
      });
    };
    void showReview();
    // A screenshot with callouts shrinks to the page, its numbers with it.
    fitOverlays(main);
    void drawn(main, composed.body).catch(fail);

    const failed = [...held.texts, ...held.images].filter(([, value]) => value === undefined).map(([path]) => path);
    const said: string[] = [
      ...(truncated ? [t(place.local ? 'web.local.truncated' : 'web.truncated', { count: String(source.paths.length) })] : []),
      ...(complete ? [] : [t('web.error.tooMany', { count: String(held.texts.size + held.images.size) })]),
      ...failed.map(path => t('web.error.fetchFile', { path })),
      ...[...composed.diagnostics, ...trouble].map(d => `${d.path ? `${d.path}: ` : ''}${d.message}`),
    ];
    showNotes(said);
    say('');
  };

  const showNotes = (said: readonly string[]): void => {
    if (said.length === 0) { notes.replaceChildren(); return; }
    const box = doc.createElement('details');
    box.open = true;
    const summary = doc.createElement('summary');
    summary.textContent = t('web.diagnostics', { count: String(said.length) });
    const items = doc.createElement('ul');
    for (const line of said) {
      const item = doc.createElement('li');
      item.textContent = line;
      items.append(item);
    }
    box.append(summary, items);
    notes.replaceChildren(box);
  };

  const downloadPdf = async (
    pressed: HTMLButtonElement, composed: Composed, workspace: Workspace,
    place: Place, held: { texts: Map<string, string | undefined> }, path: string,
  ): Promise<void> => {
    const { source } = place;
    pressed.disabled = true;
    say(t('web.pdf.composing'), 'busy');
    try {
      // The PDF writer is loaded the first time it is asked for.
      const { makePdf } = await import('./pdf.js');
      // The review so far rides in the PDF; its files are fetched now.
      const rounds = source.paths.filter(path => /\.review\.yml$/i.test(path) && !held.texts.has(path));
      await Promise.all(rounds.map(async path => { held.texts.set(path, await source.text(path).catch(() => undefined)); }));
      const made = await makePdf({
        window: win, composed, workspace, locale, fetch: env.fetch, subsetterUrl: env.subsetterUrl,
        ...(place.commit === undefined ? {} : { commit: place.commit }), clean: place.clean,
        sources: [composed.root, ...[...held.texts.keys()].filter(path => !/\.(review\.yml|css)$/i.test(path))],
        draw: stage => drawn(stage, composed.body, true),
      });
      const raw = composed.prepared.document.frontmatter.raw;
      const name = `${String(raw['document'] ?? path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''))}.pdf`;
      download(doc, name, made.bytes);
      say(t('web.pdf.made', { pages: String(made.pages), font: made.font })
        + (made.missing ? t('web.pdf.missing', { characters: made.missing }) : ''), made.missing ? 'refused' : 'ok');
    } catch (error) {
      say(explain(error, message => t('web.pdf.failed', { message })), 'refused');
    } finally {
      pressed.disabled = false;
    }
  };

  void (async () => {
    config = await loadConfig(env.fetch, doc);
    // Back from signing in on a host: trade the code, then open what was being opened.
    const signedIn = await finishSignIn(win, env.fetch, config, tokens);
    const query = new URLSearchParams(win.location.search);
    const src = query.get('src');
    const local = query.get('local');
    if (src) await open(src);
    else if (local !== null) await showLost(local);
    else showForm();
    if (signedIn.kind === 'signed-in' && status.dataset['kind'] !== 'refused') say(t('web.signin.done', { origin: signedIn.origin }));
    if (signedIn.kind === 'failed') {
      say(signedIn.reason === 'state' ? t('web.signin.state')
        : t('web.signin.failed', { message: signedIn.message }), 'refused');
    }
  })();
  if (env.locale.start.ask) void env.locale.ask(doc, locale).then(useLocale);
}

/** viewer.config.json beside the page, if there is one; none, or one that does not read, is no sign-in. */
async function loadConfig(fetch: Fetch, doc: Document): Promise<ViewerConfig> {
  try {
    const response = await fetch(new URL('viewer.config.json', doc.baseURI).toString());
    return response.ok ? readConfig(await response.json()) : {};
  } catch {
    return {};
  }
}

let mermaidModule: Promise<typeof import('@docpresenter/editor/mermaid')> | undefined;

/** Mermaid's drawing code, fetched once on first use. A failed fetch may be retried. */
function loadMermaid(): Promise<typeof import('@docpresenter/editor/mermaid')> {
  mermaidModule ??= import('@docpresenter/editor/mermaid').catch(error => {
    mermaidModule = undefined;
    throw error;
  });
  return mermaidModule;
}

/** The workspace, able to fetch a picture the document names by its web address. */
function withInline(workspace: Workspace, fetch: Fetch): Workspace {
  return {
    ...workspace,
    async inline(address) {
      try {
        const response = await fetch(address);
        if (!response.ok) return undefined;
        const blob = await response.blob();
        if (!blob.type.startsWith('image/')) return undefined;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return `data:${blob.type};base64,${btoa(binary)}`;
      } catch {
        return undefined;
      }
    },
  };
}

function download(doc: Document, name: string, bytes: Uint8Array, type = 'application/pdf'): void {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function element<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string): HTMLElementTagNameMap[K] {
  const made = doc.createElement(tag);
  if (className) made.className = className;
  return made;
}

function text(doc: Document, value: string): Text {
  return doc.createTextNode(value);
}

function brand(doc: Document): HTMLElement {
  const link = doc.createElement('a');
  link.className = 'dpw-brand';
  link.href = '?';
  link.textContent = 'DocPresenter';
  return link;
}

function spacer(doc: Document): HTMLElement {
  return element(doc, 'span', 'dpw-spacer');
}

function button(doc: Document, label: string, onClick: () => unknown): HTMLButtonElement {
  const made = doc.createElement('button');
  made.type = 'button';
  made.textContent = label;
  made.addEventListener('click', () => { void onClick(); });
  return made;
}

/**
 * Makes every drawing on the page zoomable where it stands. Reading is all
 * this page does, so a plain drag pans the zoomed drawing.
 */
function addZooms(main: HTMLElement, locale: Locale): void {
  for (const svg of main.querySelectorAll<SVGSVGElement>('svg.dp-diagram')) {
    const host = svg.parentElement;
    if (!host || host.classList.contains('dp-zoom-scroll')) continue;
    const frame = main.ownerDocument.createElement('div');
    frame.className = 'dp-zoom-scroll';
    svg.replaceWith(frame);
    frame.append(svg);
    attachZoom(host, frame, () => svg, { locale, plainDragPans: true });
  }
}
