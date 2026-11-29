// Writing `.docpresenter/icons.yml` by hand: after a name's colon, or after a
// `light:` or `dark:` under it, the pictures in the repository are offered as
// paths from its root — the way the file has to write them.

import * as vscode from 'vscode';
import { ICON_SET_FILE } from '@docpresenter/diagram';
import { t } from './l10n.js';

const IGNORED = '**/{node_modules,out,dist,.git}/**';
const PICTURES = '**/*.{png,jpg,jpeg,gif,webp,svg,PNG,JPG,JPEG,GIF,WEBP,SVG}';

export function registerIconSetLanguage(): vscode.Disposable {
  return vscode.languages.registerCompletionItemProvider(
    { pattern: `**/${ICON_SET_FILE}` },
    { provideCompletionItems: (document, position) => suggestPictures(document, position) },
    ':', ' ', '/',
  );
}

/** The pictures of the workspace, when the cursor is where a path goes. */
async function suggestPictures(
  document: vscode.TextDocument, position: vscode.Position,
): Promise<vscode.CompletionItem[]> {
  const before = document.lineAt(position.line).text.slice(0, position.character);
  // `name: …` or, indented under a name, `light: …` / `dark: …`. Not in a comment.
  const at = /^(\s*)["']?[\w./-]+["']?\s*:\s*(["']?)([^"'#]*)$/.exec(before);
  if (!at || before.trimStart().startsWith('#')) return [];
  const typed = at[3]!;
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder) return [];
  const found = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, PICTURES), IGNORED, 1000);
  const start = new vscode.Position(position.line, position.character - typed.length);
  return found
    .map(uri => vscode.workspace.asRelativePath(uri, false).split('\\').join('/'))
    .sort()
    .map((path, i) => {
      const item = new vscode.CompletionItem(path, vscode.CompletionItemKind.File);
      item.detail = t('diagramExt.iconSet.picture');
      item.range = new vscode.Range(start, position);
      item.sortText = String(i).padStart(5, '0');
      return item;
    });
}
