// A picture a document names, shown when the pointer rests on its path.
//
// `@import "assets/shot.png"` and `![…](C:\shots\login.png)` say a file, not
// what is in it; resting the pointer on the path shows the picture, so the
// author need not open it to know which one it is. Only pictures: a drawing
// or a table has the screen of its own for that. Files on this machine or on
// a shared drive only — a picture on the web is the browser's business.

import * as vscode from 'vscode';
import { documentReferences, importTarget, pathKind } from './import-links.js';

const PICTURE = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;

/** The picture path the character at `character` of `line` is on, if any. */
export function pictureAt(line: string, character: number): { start: number; end: number; path: string } | undefined {
  return documentReferences(line).find(one =>
    character >= one.start && character <= one.end
    && PICTURE.test(one.path) && pathKind(one.path) !== 'address');
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try { await vscode.workspace.fs.stat(uri); return true; } catch { return false; }
}

export function registerImageHover(): vscode.Disposable {
  return vscode.languages.registerHoverProvider({ language: 'markdown' }, {
    async provideHover(document, position) {
      const line = document.lineAt(position.line).text;
      const found = pictureAt(line, position.character);
      if (!found) return undefined;
      const target = await importTarget(document.uri, found.path);
      if (!target || !await exists(target)) return undefined;
      const shown = new vscode.MarkdownString(`![${found.path.replace(/[[\]]/g, '')}](${target.toString()})`);
      // The picture is read from where it is; nothing in it runs.
      shown.supportHtml = false;
      shown.isTrusted = false;
      return new vscode.Hover(shown, new vscode.Range(position.line, found.start, position.line, found.end));
    },
  });
}
