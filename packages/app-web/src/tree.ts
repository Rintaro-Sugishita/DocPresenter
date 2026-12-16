// The files of a place as a tree: folders that open and close, and a filter
// on the file name.
//
// A repository's documents used to be listed flat, every path in full, which
// does not read once there are more than a handful. Here they are folders
// within folders, as the reader knows them from their own computer. The tree
// is drawn twice the same way: as the folder page, and in the side panel
// beside a document, which stays while the reader moves from file to file.

import { isViewable } from './view.js';

/** A folder of the tree: the folders and the viewable files it holds, each sorted by name. */
export interface TreeFolder {
  readonly name: string;
  /** From the root, without a trailing slash; '' for the root. */
  readonly path: string;
  readonly folders: TreeFolder[];
  /** Full paths of the documents and drawings directly in it. */
  readonly files: string[];
}

/** Not documents: what tools keep, and what an agent reads (as view.ts's list decides). */
const HIDDEN = /(^|\/)((node_modules|dist|out|\.git|\.docpresenter|\.github)\/|(CLAUDE|AGENTS)\.md$)/;

/**
 * The tree of the viewable files under `folder` (the whole place for ''). A
 * folder that holds no viewable file, however deep, is left out.
 */
export function fileTree(paths: readonly string[], folder = ''): TreeFolder {
  const prefix = folder === '' ? '' : `${folder.replace(/\/+$/, '')}/`;
  const root: TreeFolder = { name: folder.slice(folder.lastIndexOf('/') + 1), path: folder, folders: [], files: [] };
  const folders = new Map<string, TreeFolder>([[folder, root]]);
  const folderAt = (path: string): TreeFolder => {
    const known = folders.get(path);
    if (known) return known;
    const slash = path.lastIndexOf('/');
    const parentPath = slash < prefix.length ? folder : path.slice(0, slash);
    const made: TreeFolder = { name: path.slice(slash + 1), path, folders: [], files: [] };
    folderAt(parentPath).folders.push(made);
    folders.set(path, made);
    return made;
  };
  for (const path of paths) {
    if (!path.startsWith(prefix) || !isViewable(path) || HIDDEN.test(path)) continue;
    const slash = path.lastIndexOf('/');
    folderAt(slash < prefix.length ? folder : path.slice(0, slash)).files.push(path);
  }
  const sort = (node: TreeFolder): void => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name));
    node.files.sort((a, b) => a.localeCompare(b));
    node.folders.forEach(sort);
  };
  sort(root);
  return root;
}

/**
 * The tree with only the files whose name holds `query` (case and width
 * ignored; spaces part words that must all be there), and the folders that
 * lead to them. A query that matches a folder's name keeps all of that folder.
 */
export function filterTree(tree: TreeFolder, query: string): TreeFolder {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return tree;
  const hit = (name: string): boolean => { const folded = fold(name); return words.every(word => folded.includes(word)); };
  const walk = (node: TreeFolder, kept: boolean): TreeFolder => {
    const all = kept || (node.path !== tree.path && hit(node.name));
    return {
      ...node,
      folders: node.folders.map(child => walk(child, all)).filter(child => child.files.length + child.folders.length > 0),
      files: all ? node.files : node.files.filter(path => hit(path.slice(path.lastIndexOf('/') + 1))),
    };
  };
  return walk(tree, false);
}

/** How many files the tree holds, documents and drawings apart. */
export function countTree(tree: TreeFolder): { documents: number; drawings: number } {
  let documents = 0, drawings = 0;
  const walk = (node: TreeFolder): void => {
    for (const path of node.files) if (/\.dgm$/i.test(path)) drawings++; else documents++;
    node.folders.forEach(walk);
  };
  walk(tree);
  return { documents, drawings };
}

/** The folders that hold a path, from the outermost: `a/b/c.md` → `a`, `a/b`. */
export function foldersOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** Lower case, full width as half width: what a filter compares. */
function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

/** What drawing a tree needs from the page. */
export interface TreeOptions {
  /** A link to a file, made by the page (it may move in the page instead of loading). */
  link(path: string, label: string): HTMLAnchorElement;
  /** The file open now, marked in the tree. */
  readonly current?: string | undefined;
  /** Folders open; changed as the reader opens and closes them. */
  readonly open: Set<string>;
  /** The filter typed so far; changed as the reader types. */
  query: string;
  readonly labels: {
    readonly filter: string;
    readonly none: string;
    readonly expand: string;
    readonly collapse: string;
  };
  /** Called whenever the folders open or the filter changes, to keep them. */
  changed?(): void;
}

/**
 * Draws the tree with its filter field. While a filter is typed every folder
 * left is shown open; clearing it brings back the folders as the reader had them.
 */
export function drawTree(doc: Document, tree: TreeFolder, options: TreeOptions): HTMLElement {
  const box = doc.createElement('div');
  box.className = 'dpw-tree';
  const tools = doc.createElement('div');
  tools.className = 'dpw-tree-tools';
  const filter = doc.createElement('input');
  filter.type = 'search';
  filter.className = 'dpw-tree-filter';
  filter.placeholder = options.labels.filter;
  filter.setAttribute('aria-label', options.labels.filter);
  filter.value = options.query;
  const expand = iconButton(doc, '⊞', options.labels.expand);
  const collapse = iconButton(doc, '⊟', options.labels.collapse);
  tools.append(filter, expand, collapse);
  const list = doc.createElement('div');
  list.className = 'dpw-tree-list';
  box.append(tools, list);

  const allFolders = (node: TreeFolder): string[] => node.folders.flatMap(child => [child.path, ...allFolders(child)]);
  const draw = (): void => {
    const shown = filterTree(tree, options.query);
    const filtering = options.query.trim() !== '';
    if (shown.files.length + shown.folders.length === 0) {
      const none = doc.createElement('p');
      none.className = 'dpw-tree-none';
      none.textContent = options.labels.none;
      list.replaceChildren(none);
      return;
    }
    list.replaceChildren(branch(shown, filtering));
  };
  const branch = (node: TreeFolder, filtering: boolean): HTMLElement => {
    const items = doc.createElement('ul');
    items.setAttribute('role', node.path === tree.path ? 'tree' : 'group');
    for (const child of node.folders) {
      const item = doc.createElement('li');
      item.className = 'dpw-tree-folder';
      item.dataset['path'] = child.path;
      const open = filtering || options.open.has(child.path);
      item.setAttribute('aria-expanded', String(open));
      const toggle = doc.createElement('button');
      toggle.type = 'button';
      toggle.className = 'dpw-tree-toggle';
      // A folder icon (closed or open, by the item's aria-expanded), drawn by
      // CSS; it holds no text, so the button still reads as the folder's name.
      const icon = doc.createElement('span');
      icon.className = 'dpw-tree-icon';
      icon.setAttribute('aria-hidden', 'true');
      toggle.append(icon, child.name);
      toggle.title = child.path;
      toggle.addEventListener('click', () => {
        if (options.open.has(child.path)) options.open.delete(child.path);
        else options.open.add(child.path);
        if (filtering) { options.query = ''; filter.value = ''; options.open.add(child.path); }
        options.changed?.();
        draw();
      });
      item.append(toggle);
      if (open) item.append(branch(child, filtering));
      items.append(item);
    }
    for (const path of node.files) {
      const item = doc.createElement('li');
      item.className = 'dpw-tree-file';
      item.dataset['kind'] = /\.dgm$/i.test(path) ? 'drawing' : 'document';
      item.dataset['path'] = path;
      const link = options.link(path, path.slice(path.lastIndexOf('/') + 1));
      link.title = path;
      if (path === options.current) {
        item.classList.add('dpw-tree-current');
        link.setAttribute('aria-current', 'page');
      }
      item.append(link);
      items.append(item);
    }
    return items;
  };
  filter.addEventListener('input', () => {
    options.query = filter.value;
    options.changed?.();
    draw();
  });
  filter.addEventListener('keydown', event => {
    if (event.key === 'Escape' && filter.value !== '') {
      event.preventDefault();
      filter.value = '';
      options.query = '';
      options.changed?.();
      draw();
    } else if (event.key === 'Enter') {
      // Enter opens the first file left, as a file picker does.
      const first = list.querySelector<HTMLAnchorElement>('.dpw-tree-file a');
      if (first) { event.preventDefault(); first.click(); }
    }
  });
  expand.addEventListener('click', () => {
    for (const path of allFolders(tree)) options.open.add(path);
    options.changed?.();
    draw();
  });
  collapse.addEventListener('click', () => {
    options.open.clear();
    if (options.current) for (const path of foldersOf(options.current)) options.open.add(path);
    options.changed?.();
    draw();
  });
  draw();
  return box;
}

function iconButton(doc: Document, glyph: string, title: string): HTMLButtonElement {
  const made = doc.createElement('button');
  made.type = 'button';
  made.className = 'dpw-tree-all';
  made.textContent = glyph;
  made.title = title;
  made.setAttribute('aria-label', title);
  return made;
}
