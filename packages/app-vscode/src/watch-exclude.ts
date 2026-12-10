// Folders the extension does not watch.
//
// The extension reads what changes in the workspace: the Problems panel keeps
// every document, drawing and table in memory, and an open screen follows
// workbooks and images as they are written. A tool that writes hundreds of
// files in a run (a batch of Excel exports, say) makes all of that work at
// once. `docpresenter.watchExclude` names the places to leave alone.

import * as vscode from 'vscode';
import { t } from './l10n.js';

/** What is never watched, with or without the setting. */
export const ALWAYS = ['node_modules', 'out', 'dist', '.git'];

/** The patterns the author wrote, as paths from the workspace folder. */
export function excludedPatterns(): string[] {
  const written = vscode.workspace.getConfiguration('docpresenter').get<unknown>('watchExclude');
  if (!Array.isArray(written)) return [];
  return written
    .filter((one): one is string => typeof one === 'string')
    .map(one => one.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''))
    .filter(one => one !== '');
}

/** A glob as a regular expression over a whole path: `**`, `*`, `?` and `{a,b}`. */
export function globToRegExp(glob: string): RegExp {
  let out = '';
  let depth = 0;
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i += 1;
        // `**/` is any folders, or none.
        if (glob[i + 1] === '/') { i += 1; out += '(?:.*/)?'; } else out += '.*';
      } else out += '[^/]*';
    } else if (ch === '?') out += '[^/]';
    else if (ch === '{') { depth += 1; out += '(?:'; }
    else if (ch === '}' && depth > 0) { depth -= 1; out += ')'; }
    else if (ch === ',' && depth > 0) out += '|';
    else out += ch.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'i');
}

/**
 * Whether a path (from the workspace folder, with `/`) is in a place the
 * author left out. A pattern that names a folder takes everything under it.
 */
export function isExcluded(path: string, patterns: readonly string[] = excludedPatterns()): boolean {
  if (patterns.length === 0) return false;
  const parts = path.split('/');
  const ancestors = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
  return patterns.some(pattern => {
    const glob = globToRegExp(pattern);
    return ancestors.some(one => glob.test(one));
  });
}

/** The glob `findFiles` leaves out: the usual folders, and the author's. */
export function excludeGlob(patterns: readonly string[] = excludedPatterns()): string {
  const usual = ALWAYS.map(name => `**/${name}/**`);
  const own = patterns.flatMap(one => [one, `${one}/**`]);
  return `{${[...usual, ...own].join(',')}}`;
}

/**
 * A folder or file right-clicked in the explorer, put into the setting, or
 * taken out of it when it is there already. Written to the workspace's
 * settings (.vscode/settings.json), where the whole team picks it up; the
 * watching follows at once, as the setting is read each time.
 */
export async function toggleExcluded(uri: vscode.Uri | undefined): Promise<void> {
  if (!uri) return;
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) return;
  const path = vscode.workspace.asRelativePath(uri, false).split('\\').join('/');
  if (path === '' || uri.toString() === folder.uri.toString()) return;
  const settings = vscode.workspace.getConfiguration('docpresenter', folder.uri);
  const written = settings.inspect<string[]>('watchExclude')?.workspaceValue ?? [];
  const same = (one: string) => one.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '') === path;
  const listed = written.some(same);
  const next = listed ? written.filter(one => !same(one)) : [...written, path];
  await settings.update('watchExclude', next, vscode.ConfigurationTarget.Workspace);
  // Excluded by a wider pattern still, or by one written in the user's settings.
  const still = listed && isExcluded(path);
  const key = listed ? (still ? 'vscode.watchExclude.stillExcluded' : 'vscode.watchExclude.removed') : 'vscode.watchExclude.added';
  void vscode.window.showInformationMessage(`DocPresenter: ${t(key, { path })}`);
}
