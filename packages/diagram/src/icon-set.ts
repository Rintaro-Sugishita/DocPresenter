// A project's own icons: pictures in the repository, named once.
//
// A drawing can point at a picture by its path (`icon: ../../assets/db.png`),
// but the same few pictures turn up in every drawing of a project, and a
// path written twenty times is twenty places to fix when the file moves. The
// repository names them once, in `.docpresenter/icons.yml`:
//
//   # name: the picture, from the repository's root
//   main-db: assets/icons/db.png
//   logo:    assets/logo.svg
//
// and a drawing writes `icon: main-db`. The name is looked up when the
// drawing is read with its parts; edits keep writing the name.

import type { DiagramFile } from './model.js';
import { isIconPath } from './draw/stencil.js';

/** Where a repository names its icons, from its root. */
export const ICON_SET_FILE = '.docpresenter/icons.yml';

/** How far up from a drawing the root is looked for. */
const DEPTH = 16;

/**
 * The icons a file names: `name: path` lines, `#` comments, a path optionally
 * quoted. A name is what an `icon:` value can be (letters, digits, `_`, `-`,
 * `/`, `.`), a path must end in a picture's extension; any other line is left
 * out rather than refused, so a typo costs one icon and not all of them.
 */
export function readIconSet(text: string): Map<string, string> {
  const icons = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (line === '' || line.startsWith('#')) continue;
    const found = /^["']?([\w./-]+?)["']?\s*:\s*["']?(.+?)["']?$/.exec(line);
    if (!found) continue;
    const path = found[2]!.replace(/\\/g, '/').replace(/^\.\//, '');
    if (isIconPath(path)) icons.set(found[1]!, path);
  }
  return icons;
}

/**
 * The repository's icons as a drawing reaches them: each name with its
 * picture's path from the drawing. `read` reads a file by its path from the
 * drawing, as for its parts; the set is looked for in the drawing's folder
 * and each folder above it, and the first found is the repository's.
 */
export function iconSetFor(read: (path: string) => string | undefined): Map<string, string> | undefined {
  for (let depth = 0; depth <= DEPTH; depth++) {
    const up = '../'.repeat(depth);
    let text: string | undefined;
    try { text = read(`${up}${ICON_SET_FILE}`); } catch { text = undefined; }
    if (text === undefined) continue;
    const icons = readIconSet(text);
    return new Map([...icons].map(([name, path]) => [name, `${up}${path}`]));
  }
  return undefined;
}

/**
 * The picture an `icon:` value is drawn with, as a path from the drawing: the
 * value itself when it is a path, the repository's picture when it names one,
 * undefined for one of the pictures shipped with the tool (or nothing).
 */
export function iconPicture(diagram: DiagramFile, icon: string | undefined): string | undefined {
  if (icon === undefined) return undefined;
  if (isIconPath(icon)) return icon;
  return diagram.icons?.get(icon);
}
