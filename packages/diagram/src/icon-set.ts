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
//   brand:                       # one for a light screen, one for a dark
//     light: assets/brand.svg
//     dark:  assets/brand-dark.svg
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
  return new Map([...readThemedIconSet(text)].map(([name, picture]) => [name, picture.light]));
}

/** An icon's pictures: the one drawn everywhere, and the one a dark screen draws instead. */
export interface IconPictures {
  readonly light: string;
  readonly dark?: string;
}

/**
 * The icons a file names, each with its light and dark picture. A name with
 * nothing after its colon takes the indented `light:` and `dark:` lines under
 * it; one with only `dark:` is left out, having nothing to draw on paper.
 */
export function readThemedIconSet(text: string): Map<string, IconPictures> {
  const icons = new Map<string, IconPictures>();
  const pathOf = (value: string): string | undefined => {
    const path = value.replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
    return isIconPath(path) ? path : undefined;
  };
  let open: { name: string; light?: string; dark?: string } | undefined;
  const close = (): void => {
    if (open?.light !== undefined) icons.set(open.name, { light: open.light, ...(open.dark ? { dark: open.dark } : {}) });
    open = undefined;
  };
  for (const raw of text.split(/\r?\n/)) {
    const bare = raw.replace(/\s+#.*$/, '');
    const line = bare.trim();
    if (line === '' || line.startsWith('#')) continue;
    const indented = /^\s/.test(bare);
    const found = /^["']?([\w./-]+?)["']?\s*:\s*(.*?)\s*$/.exec(line);
    if (!found) continue;
    if (indented && open && (found[1] === 'light' || found[1] === 'dark')) {
      const path = pathOf(found[2]!);
      if (path) open[found[1]] = path;
      continue;
    }
    close();
    if (found[2] === '') { open = { name: found[1]! }; continue; }
    const path = pathOf(found[2]!);
    if (path) icons.set(found[1]!, { light: path });
  }
  close();
  return icons;
}

/**
 * The repository's icons as a drawing reaches them: each name with its
 * picture's path from the drawing. `read` reads a file by its path from the
 * drawing, as for its parts; the set is looked for in the drawing's folder
 * and each folder above it, and the first found is the repository's.
 */
export function iconSetFor(read: (path: string) => string | undefined): Map<string, string> | undefined {
  const found = themedIconSetFor(read);
  return found === undefined ? undefined : new Map([...found].map(([name, picture]) => [name, picture.light]));
}

/** The same, each name with its dark picture too where it has one. */
export function themedIconSetFor(read: (path: string) => string | undefined): Map<string, IconPictures> | undefined {
  for (let depth = 0; depth <= DEPTH; depth++) {
    const up = '../'.repeat(depth);
    let text: string | undefined;
    try { text = read(`${up}${ICON_SET_FILE}`); } catch { text = undefined; }
    if (text === undefined) continue;
    return new Map([...readThemedIconSet(text)].map(([name, picture]) => [name, {
      light: `${up}${picture.light}`, ...(picture.dark ? { dark: `${up}${picture.dark}` } : {}),
    }]));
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

/** The picture a dark screen draws for an `icon:` value instead, when the repository gives one. */
export function darkIconPicture(diagram: DiagramFile, icon: string | undefined): string | undefined {
  return icon === undefined || isIconPath(icon) ? undefined : diagram.darkIcons?.get(icon);
}
