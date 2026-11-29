// A picture of the repository named as one of its icons, from the canvas:
// the author picks the picture and gives it a name, and one line is added to
// `.docpresenter/icons.yml` — the file made if it is not there yet.
//
// Only a picture already in the repository: the set names pictures the
// repository keeps, and copying one in would be a decision about where the
// team keeps its pictures that this should not make for them.

import * as vscode from 'vscode';
import { ICON_SET_FILE, readThemedIconSet } from '@docpresenter/diagram';
import { t } from './l10n.js';

const TYPES = ['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp'];

/** What a new name is refused for, if it is: the characters an `icon:` value may hold, and no name twice. */
export function iconNameProblem(name: string, taken: ReadonlySet<string>): 'empty' | 'characters' | 'taken' | undefined {
  if (name === '') return 'empty';
  if (!/^[\w./-]+$/.test(name)) return 'characters';
  return taken.has(name) ? 'taken' : undefined;
}

/** A name for a picture from its file name: `db-server` from `assets/DB Server.png`. */
export function iconNameOf(path: string): string {
  const file = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
  return file.toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'icon';
}

/** The set with one more line, written as the file has its lines. */
export function withIcon(text: string | undefined, name: string, path: string): string {
  return withIcons(text, [[name, path]]);
}

/** The set with these lines added, in order. */
export function withIcons(text: string | undefined, icons: readonly (readonly [string, string])[]): string {
  const lines = icons.map(([name, path]) => `${name}: ${path}`);
  if (text === undefined || text.trim() === '') return `${t('diagramExt.iconSet.head')}\n${lines.join('\n')}\n`;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return `${text}${text.endsWith('\n') ? '' : eol}${lines.join(eol)}${eol}`;
}

/**
 * Names for a folder's pictures, each from its file name: one already in the
 * set is left out, and a name already taken — by the set or by another
 * picture here — gets `-2`, `-3` after it.
 */
export function namesFor(
  paths: readonly string[], taken: ReadonlySet<string>, registered: ReadonlySet<string>,
): [string, string][] {
  const used = new Set(taken);
  const out: [string, string][] = [];
  for (const path of [...paths].sort()) {
    if (registered.has(path)) continue;
    const base = iconNameOf(path);
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    out.push([name, path]);
  }
  return out;
}

/**
 * Every picture in a folder of the repository, its subfolders too, named
 * from its file name; the author unticks what should not be an icon. Answers
 * with how many were added.
 */
export async function registerIconFolder(drawing: vscode.Uri): Promise<number> {
  const root = vscode.workspace.getWorkspaceFolder(drawing)?.uri;
  if (root === undefined) return 0;
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false, canSelectFolders: true, canSelectMany: false, defaultUri: root,
    openLabel: t('diagramExt.iconSet.openFolder'),
  });
  const folder = picked?.[0];
  if (!folder) return 0;
  if (vscode.workspace.getWorkspaceFolder(folder)?.uri.toString() !== root.toString()) {
    void vscode.window.showErrorMessage(`DocPresenter Diagram: ${t('diagramExt.iconSet.outside')}`);
    return 0;
  }
  const files = await vscode.workspace.findFiles(
    new vscode.RelativePattern(folder, `**/*.{${TYPES.join(',')},${TYPES.map(one => one.toUpperCase()).join(',')}}`),
    '**/{node_modules,.git}/**', 2000);
  const setUri = vscode.Uri.joinPath(root, ...ICON_SET_FILE.split('/'));
  let text: string | undefined;
  try { text = new TextDecoder().decode(await vscode.workspace.fs.readFile(setUri)); } catch { text = undefined; }
  const set = readThemedIconSet(text ?? '');
  const registered = new Set([...set.values()].flatMap(one => [one.light, ...(one.dark ? [one.dark] : [])]));
  const named = namesFor(files.map(uri => vscode.workspace.asRelativePath(uri, false).split('\\').join('/')),
    new Set(set.keys()), registered);
  if (named.length === 0) {
    void vscode.window.showInformationMessage(`DocPresenter Diagram: ${t('diagramExt.iconSet.noneNew')}`);
    return 0;
  }
  // All ticked to start with: the folder was chosen for its pictures.
  const chosen = await vscode.window.showQuickPick(
    named.map(([name, path]) => ({ label: name, description: path, picked: true, name, path })),
    { canPickMany: true, title: t('diagramExt.iconSet.pickTitle', { count: named.length }), placeHolder: t('diagramExt.iconSet.pick') },
  );
  if (!chosen || chosen.length === 0) return 0;
  await vscode.workspace.fs.writeFile(setUri, new TextEncoder().encode(withIcons(text, chosen.map(one => [one.name, one.path] as const))));
  void vscode.window.showInformationMessage(`DocPresenter Diagram: ${t('diagramExt.iconSet.added', { count: chosen.length })}`);
  return chosen.length;
}

/** Asks for a picture and a name, writes the line; answers with the name, or nothing when the author gave up. */
export async function registerIcon(drawing: vscode.Uri): Promise<string | undefined> {
  const root = vscode.workspace.getWorkspaceFolder(drawing)?.uri;
  if (root === undefined) return undefined;
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false, defaultUri: root, openLabel: t('diagramExt.iconSet.open'),
    filters: { [t('diagramExt.picture.filter')]: TYPES },
  });
  const file = picked?.[0];
  if (!file) return undefined;
  if (vscode.workspace.getWorkspaceFolder(file)?.uri.toString() !== root.toString()) {
    void vscode.window.showErrorMessage(`DocPresenter Diagram: ${t('diagramExt.iconSet.outside')}`);
    return undefined;
  }
  const path = vscode.workspace.asRelativePath(file, false).split('\\').join('/');
  const setUri = vscode.Uri.joinPath(root, ...ICON_SET_FILE.split('/'));
  let text: string | undefined;
  try { text = new TextDecoder().decode(await vscode.workspace.fs.readFile(setUri)); } catch { text = undefined; }
  const taken = new Set(readThemedIconSet(text ?? '').keys());
  const name = await vscode.window.showInputBox({
    title: t('diagramExt.iconSet.nameTitle', { path }),
    prompt: t('diagramExt.iconSet.name'),
    value: iconNameOf(path),
    validateInput: value => {
      const problem = iconNameProblem(value.trim(), taken);
      return problem === undefined ? undefined : t(`diagramExt.iconSet.${problem}`);
    },
  });
  if (name === undefined) return undefined;
  await vscode.workspace.fs.writeFile(setUri, new TextEncoder().encode(withIcon(text, name.trim(), path)));
  return name.trim();
}
