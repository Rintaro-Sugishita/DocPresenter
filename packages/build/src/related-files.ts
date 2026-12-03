// The files one document needs, to be carried elsewhere with it.
//
// A document here is rarely one file: it takes in chapters, tables, drawings
// and pictures, and a drawing takes in its parts, the picture it annotates and
// the table its items are listed in. Handing the document to somebody — as a
// zip, folders as they are — means handing all of that, and nothing else from
// the repository. What is followed:
//
// - `@import` lines, and what an imported `.md` imports in turn;
// - links and pictures written in the text (`[…](path)`, `![…](path)`): the
//   file itself, not what a linked document names (that is another document);
// - in a `.dgm`: `use`, `items` and `overlay`, and the pictures its style
//   names (`icon: img/router.png`).
//
// Only workspace files that are there. An address on the web, a path on
// another drive or a shared folder, or a file that is missing is left out:
// there is nothing of the workspace to carry.

import { splitWorkbookPath } from '@docpresenter/xlsx';
import { fileReferences, isWorkspacePath, joinPath } from '@docpresenter/markdown';
import { asLf, type Workspace } from './workspace.js';

const PICTURE_IN_STYLE = /[^\s,;:"{}()]+\.(?:png|jpe?g|gif|svg|webp)\b/gi;

/** Every workspace file the document at `root` needs, the document first, each once. */
export function relatedFiles(given: Workspace, root: string): string[] {
  const workspace = asLf(given);
  const present = new Set(workspace.list());
  const found: string[] = [];
  const add = (path: string): boolean => {
    if (found.includes(path) || !present.has(path)) return false;
    found.push(path);
    return true;
  };
  const resolve = (from: string, written: string): string | undefined => {
    if (!isWorkspacePath(written)) return undefined;
    const path = joinPath(from, written.replace(/\\/g, '/')).replace(/^\/+/, '');
    return path.startsWith('../') ? undefined : splitWorkbookPath(path).file;
  };

  const visitDrawing = (path: string): void => {
    const source = workspace.read(path);
    if (source === undefined) return;
    for (const line of source.split('\n')) {
      const named = /^\s*(?:use|items|overlay)\s+"([^"]+)"/.exec(line)?.[1];
      if (named !== undefined) {
        const target = resolve(path, named);
        if (target !== undefined && add(target) && /\.dgm$/i.test(target)) visitDrawing(target);
      }
    }
    // A picture the style puts on a shape, read from its section only.
    const style = /^\s*style\b[^{]*\{\s*$([\s\S]*?)^\s*\}\s*$/m.exec(source)?.[1] ?? '';
    for (const picture of style.matchAll(PICTURE_IN_STYLE)) {
      const target = resolve(path, picture[0]);
      if (target !== undefined) add(target);
    }
  };

  const visit = (path: string): void => {
    const source = workspace.read(path);
    if (source === undefined) return;
    for (const reference of fileReferences(source)) {
      const target = resolve(path, reference.path);
      if (target === undefined || !add(target)) continue;
      // What an imported document takes in is part of this one; what a linked
      // document takes in belongs to that document.
      if (reference.kind === 'import' && /\.md$/i.test(target)) visit(target);
      else if (/\.dgm$/i.test(target)) visitDrawing(target);
    }
  };

  if (!add(root)) return [];
  visit(root);
  return found;
}
