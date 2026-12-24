// The editing screen in the web page: the presenter of the VS Code extension
// (the sheet view, its grid and its canvas), over the files of an EditSession.
//
// This is the VS Code webview's mounting (packages/app-vscode/src/webview/
// entry.ts) with the messages to VS Code taken out: a file the screen makes,
// moves or deletes is changed in the session, and nothing is written until
// the reader saves. Where the session saves to is not this file's business.
//
// A drawing opened on its own is set as a document of one figure that takes
// it in (view.ts's `viewingRoot`), as the viewer shows it; that document is
// never saved, only the drawing.

import { toLf, type Locale } from '@docpresenter/base';
import {
  createHistory, DEFAULT_SETTINGS, mountSheetView, starterResource, type Picture, type SheetView,
} from '@docpresenter/editor';
import { drawMermaid } from '@docpresenter/editor/mermaid';
import {
  coverFieldsFrom, coverRows, isMinutes, joinPath, parseDocument, renderDocument, resolveInPlace,
} from '@docpresenter/markdown';
import { useRecentColours } from '@docpresenter/diagram';
import { viewingRoot } from '../view.js';
import type { EditSession } from './session.js';

export interface WebEditorOptions {
  readonly root: HTMLElement;
  /** The file opened: a document, or a drawing. */
  readonly path: string;
  readonly session: EditSession;
  /** Pictures as `data:` URLs, by path; filled in as they are read. */
  readonly images: Map<string, string>;
  /** Reads a picture the screen asks for and does not hold yet. */
  fetchImage(path: string): Promise<string | undefined>;
  /** Every file of the place, saved or not: to list figures and to choose free names. */
  paths(): readonly string[];
  readonly locale: Locale;
  /** The repository's settings (`.docpresenter/settings.yml`), read: the cover's fields. */
  readonly repository: unknown;
  /** The page as wide as its place rather than its paper; `setFullWidth` switches it. */
  readonly fullWidth?: boolean;
  /** Called after every change, for the page to show whether anything is unsaved. */
  onChange(): void;
  onError(message: string): void;
}

export interface WebEditor {
  /** Writes back a block still being typed in, so a save takes it too. */
  flush(): void;
  /** Draws the screen again from the session, keeping the sheet and the place (after a reload). */
  redraw(): void;
  /** The page as wide as its place, or as its paper. */
  setFullWidth(on: boolean): void;
  destroy(): void;
}

/** A path as written in a document, resolved against the place's root. */
function inPlace(documentPath: string, written: string): string {
  return joinPath(documentPath, written.startsWith('./') ? written.slice(2) : written);
}

/** A path from the root, written the way the document refers to it. */
export function inDocument(documentPath: string, path: string): string {
  const base = documentPath.includes('/') ? documentPath.slice(0, documentPath.lastIndexOf('/')) : '';
  if (base === '') return path;
  if (path.startsWith(`${base}/`)) return path.slice(base.length + 1);
  const from = base.split('/');
  const to = path.split('/');
  let same = 0;
  while (same < from.length && same < to.length && from[same] === to[same]) same += 1;
  return [...Array.from({ length: from.length - same }, () => '..'), ...to.slice(same)].join('/');
}

/** The folder a document keeps its figures and tables in: `docs/a.md` → `docs/a`. */
export function resourceFolder(documentPath: string): string {
  return documentPath.replace(/\.(md|dgm)$/i, '');
}

/** A numbered name nobody in the folder is using. */
export function freeName(folder: string, stem: string, extension: string, taken: ReadonlySet<string>): string {
  for (let n = 1; ; n += 1) {
    const path = `${folder}/${stem}-${n}.${extension}`;
    if (!taken.has(path)) return path;
  }
}

export function mountWebEditor(options: WebEditorOptions): WebEditor {
  const { session, images } = options;
  const drawing = /\.dgm$/i.test(options.path);
  const { root: documentPath, source: standIn } = viewingRoot(options.path);
  let source = drawing ? standIn ?? '' : session.text(options.path) ?? '';
  const settings = { ...DEFAULT_SETTINGS, locale: options.locale };
  // The history outlives a redraw, as in VS Code: undo reaches across files.
  const history = createHistory();
  const sheetScrolls = new Map<string, number>();
  let view: SheetView | undefined;
  /** Pictures being read, so each is asked for once. */
  const asked = new Set<string>();

  const here = (written: string): string => inPlace(documentPath, written);
  const read = (path: string): string | undefined => session.text(path);

  const loader = {
    read: (written: string): string | undefined => read(here(written)),
    url: (written: string): string | undefined => {
      if (/^https?:\/\//.test(written)) return written;
      const path = here(written);
      const held = images.get(path);
      if (held === undefined && !asked.has(path)) {
        asked.add(path);
        // Drawn again once it has come: a page cannot wait on a file.
        void options.fetchImage(path).then(url => {
          if (url === undefined) return;
          images.set(path, url);
          redraw();
        });
      }
      return held;
    },
  };

  const render = (text: string): string => {
    const doc = parseDocument(text);
    const coverPage = isMinutes(doc.frontmatter.raw)
      ? undefined : coverRows(doc.frontmatter.raw, coverFieldsFrom(options.repository), settings.locale);
    return renderDocument(doc, resolveInPlace(doc, loader.read, settings.locale), {
      loader, path: documentPath, ...(coverPage === undefined ? {} : { coverPage }),
    });
  };

  const taken = (): Set<string> => new Set([...options.paths(), ...session.paths(), ...images.keys()]);

  // The colours chosen last on a drawing, kept in this browser.
  const colours = ((): unknown => {
    try { return JSON.parse(localStorage.getItem('docpresenter.recent-colours') ?? '[]'); } catch { return []; }
  })();
  useRecentColours(Array.isArray(colours) ? colours : [], next => {
    try { localStorage.setItem('docpresenter.recent-colours', JSON.stringify(next)); } catch { /* not kept */ }
  });

  let fullWidth = options.fullWidth ?? true;
  const mount = (): void => {
    const at = view?.active ?? 1;
    const pane = options.root.querySelector<HTMLElement>('.dp-editor-pane');
    const scroll = pane?.scrollTop ?? 0;
    view?.destroy();
    view = mountSheetView({
      root: options.root,
      source,
      render,
      settings,
      history,
      sheetScrolls,
      fullWidth,
      readResource: written => read(here(written)),
      listResources: () => [...taken()]
        .filter(path => /\.(dgm|table|mmd|ermlx)$/i.test(path))
        .sort((a, b) => a.localeCompare(b))
        .map(path => ({ path: inDocument(documentPath, path), label: inDocument(documentPath, path) })),
      createResource: kind => {
        const extension = kind === 'table' ? 'table' : 'dgm';
        const path = freeName(resourceFolder(options.path), kind === 'table' ? 'table' : 'diagram', extension, taken());
        const text = starterResource(kind, settings.locale);
        session.set(path, text);
        options.onChange();
        return { path: inDocument(documentPath, path), text };
      },
      createFile: (written, text) => {
        const path = here(written);
        if (session.text(path) === undefined && !options.paths().includes(path)) {
          session.set(path, text);
          options.onChange();
        }
        return undefined;
      },
      deleteResource: written => {
        session.remove(here(written));
        images.delete(here(written));
        options.onChange();
        return undefined;
      },
      moveResource: (fromWritten, toWritten) => {
        const from = here(fromWritten);
        const to = here(toWritten);
        if (from === to) return undefined;
        if (taken().has(to)) return toWritten;
        const picture = images.get(from);
        if (picture !== undefined) { images.set(to, picture); images.delete(from); }
        session.move(from, to);
        options.onChange();
        return undefined;
      },
      pictureUrl: loader.url,
      createImage: (picture: Picture, onDrawing?: string) => {
        const name = picture.name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
        const extension = /\.(png|jpe?g|gif|webp|svg)$/i.exec(name)?.[1]?.toLowerCase() ?? (picture.type.split('/')[1]?.replace('+xml', '') ?? 'png');
        // Brought onto a drawing, it goes beside the drawing, which names it from there.
        const from = onDrawing === undefined ? documentPath : here(onDrawing);
        const folder = onDrawing === undefined ? `${resourceFolder(options.path)}/assets`
          : [...from.split('/').slice(0, -1), 'images'].join('/');
        const path = freeName(folder, name.replace(/\.[^.]+$/, '') || 'picture', extension, taken());
        session.addPicture(path, picture.bytes);
        images.set(path, URL.createObjectURL(new Blob([picture.bytes as Uint8Array<ArrayBuffer>], { type: picture.type })));
        options.onChange();
        return { path: inDocument(from, path) };
      },
      onChange: (edit, text) => {
        if (edit.path === undefined) {
          source = toLf(text);
          // The stand-in document of a drawing is not a file.
          if (!drawing) session.set(options.path, source);
        } else {
          session.set(here(edit.path), text);
        }
        options.onChange();
      },
      onError: message => options.onError(message),
      decorate: page => { void drawMermaid(page, settings.locale); },
    });
    view.select(at);
    const fresh = options.root.querySelector<HTMLElement>('.dp-editor-pane');
    if (fresh) fresh.scrollTop = scroll;
  };

  let pending = 0;
  const redraw = (): void => {
    // Several pictures arriving together are one redraw.
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      if (!drawing) source = session.text(options.path) ?? source;
      mount();
    });
  };

  mount();
  return {
    flush: () => view?.save(),
    redraw,
    setFullWidth: on => { fullWidth = on; view?.setFullWidth(on); },
    destroy: () => {
      if (pending) cancelAnimationFrame(pending);
      view?.destroy();
      view = undefined;
    },
  };
}
