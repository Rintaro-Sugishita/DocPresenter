// A .dgm opened on the canvas: the drawing as it will be drawn, edited by hand.
//
// The canvas is @docpresenter/diagram's; this hosts it. Every gesture comes
// back as one byte range of the text and is handed to VS Code as one
// `WorkspaceEdit`, so undo, the unsaved dot and the Git diff are VS Code's own,
// and the text editor beside the canvas shows the change as it is made.

import { byteLength, readCommitKey, replaceBytes, unitsBefore } from '@docpresenter/base';
import * as vscode from 'vscode';
import { itemTableName } from '@docpresenter/diagram';
import { itemTableOf, librariesUsed, readText } from './dgm-language.js';
import { hostLocale } from './l10n.js';
import type { ColorScheme, FromCanvas, ToCanvas } from './protocol.js';
import { parseDiagram, withParts } from '@docpresenter/diagram';
import { readSettings, SETTINGS_FILE } from '@docpresenter/markdown';
import { pictureData } from './export-svg.js';
import { choosePicture, keepPicture } from './pick-picture.js';
import { registerIcon, registerIconFolder } from './register-icon.js';

export const CANVAS_VIEW = 'docpresenterDiagram.canvas';

/** Where light or dark is kept when DocPresenter itself is not there to keep it. */
const SCHEME_KEY = 'colorScheme';
/** Where the colours chosen last are kept. */
const RECENT_COLOURS = 'recentColours';

/** Every canvas open, told when the author switches light or dark on any of them. */
const schemeListeners = new Set<(scheme: ColorScheme) => void>();

export class CanvasEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly extensionUri: vscode.Uri, private readonly state: vscode.Memento) {}

  /**
   * Light or dark, as the author last chose. With DocPresenter installed it is
   * its setting (`docpresenter.colorScheme`), so a drawing and the documents
   * it is in look the same; alone, the diagram extension keeps it itself.
   */
  private colorScheme(): ColorScheme {
    const written = sharedScheme()
      ? vscode.workspace.getConfiguration('docpresenter').get<string>('colorScheme')
      : this.state.get<string>(SCHEME_KEY);
    return written === 'light' || written === 'dark' ? written : 'auto';
  }

  private async keepScheme(scheme: ColorScheme): Promise<void> {
    if (sharedScheme()) {
      // The settings change tells every canvas and document.
      await vscode.workspace.getConfiguration('docpresenter')
        .update('colorScheme', scheme === 'auto' ? undefined : scheme, vscode.ConfigurationTarget.Global);
      return;
    }
    await this.state.update(SCHEME_KEY, scheme === 'auto' ? undefined : scheme);
    for (const listener of schemeListeners) listener(scheme);
  }

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const media = vscode.Uri.joinPath(this.extensionUri, 'media');
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    panel.webview.html = canvasPage(panel.webview, media);

    const post = (message: ToCanvas): void => { void panel.webview.postMessage(message); };
    const send = async (kind: 'open' | 'update'): Promise<void> => {
      const source = document.getText();
      const libraries = Object.fromEntries(await librariesUsed(document.uri, source));
      // A table already there under the name a new one would take is used,
      // not written over — so the canvas has to know it is there.
      const itemTable = itemTableName(document.uri.path);
      // The repository's settings: the columns a new item table has.
      const root = vscode.workspace.getWorkspaceFolder(document.uri)?.uri;
      const settings = root === undefined ? undefined : readSettings(await readText(vscode.Uri.joinPath(root, SETTINGS_FILE)));
      if (itemTableOf(source) === undefined) {
        const there = await readText(vscode.Uri.joinPath(document.uri, '..', itemTable));
        if (there !== undefined) libraries[itemTable] = there;
      }
      // The theme's text goes once, for the canvas to make its dark colours from.
      const theme = kind === 'open' ? await readText(vscode.Uri.joinPath(media, 'theme.css')) : undefined;
      let pictures: Record<string, string> = {};
      try {
        const drawing = withParts(parseDiagram(source), path => libraries[path]);
        pictures = await pictureData(document.uri, drawing.style, [...drawing.icons?.values() ?? [], ...drawing.darkIcons?.values() ?? []]);
      } catch { /* 読めない図には絵も無い */ }
      post({
        kind, source, libraries, itemTable, locale: hostLocale(), pictures,
        // DocPresenter's own setting, when it is there: a label is typed as a
        // paragraph is, and the same Enter is done with it.
        commitKey: readCommitKey(vscode.workspace.getConfiguration('docpresenter').get('commitKey')),
        colorScheme: this.colorScheme(),
        ...(kind === 'open' ? { recentColours: this.state.get<string[]>(RECENT_COLOURS) ?? [] } : {}),
        ...(theme === undefined ? {} : { theme }), ...(settings === undefined ? {} : { settings }),
      });
    };

    /**
     * The text the last edit from the canvas left. VS Code reports that change
     * back like any other; drawing it again would redraw the canvas under the
     * author's hands for a change it already shows.
     */
    let mine: string | undefined;

    panel.webview.onDidReceiveMessage(async (message: FromCanvas) => {
      switch (message.kind) {
        case 'ready':
          await send('open');
          return;
        case 'edit': {
          if (message.path !== undefined) { await editNamed(message.path, message); return; }
          const text = document.getText();
          // An edit made against an older text would land in the wrong place.
          if (text !== message.base) { await send('update'); return; }
          const range = new vscode.Range(
            document.positionAt(unitsBefore(text, message.start)),
            document.positionAt(unitsBefore(text, message.end)));
          mine = replaceBytes(text, message.start, message.end, message.text);
          const edit = new vscode.WorkspaceEdit();
          edit.replace(document.uri, range, message.text);
          if (!await vscode.workspace.applyEdit(edit)) { mine = undefined; await send('update'); }
          return;
        }
        case 'create': {
          // One `WorkspaceEdit`, so making the table is undone like any edit.
          const uri = vscode.Uri.joinPath(document.uri, '..', ...message.path.split('/'));
          const edit = new vscode.WorkspaceEdit();
          edit.createFile(uri, { ignoreIfExists: true, contents: new TextEncoder().encode(message.text) });
          await vscode.workspace.applyEdit(edit);
          return;
        }
        case 'pick-picture': {
          const chosen = await choosePicture(document.uri);
          post({ kind: 'picked', id: message.id, ...(chosen === undefined ? {} : chosen) });
          return;
        }
        case 'create-picture': {
          let made: { path: string; url: string } | undefined;
          try {
            made = await keepPicture(document.uri, message.name, message.type, Uint8Array.from(message.bytes));
          } catch { /* 書けなかったことはキャンバスが伝える */ }
          post({ kind: 'picked', id: message.id, ...(made === undefined ? {} : made) });
          return;
        }
        case 'register-icon': {
          if (message.folder) {
            // Many at once: they are offered in the menu, none put on the drawing.
            if (await registerIconFolder(document.uri) > 0) await send('update');
            post({ kind: 'registered', id: message.id });
            return;
          }
          const name = await registerIcon(document.uri);
          // The canvas hears of the new name before it puts the icon on the
          // drawing, so the picture is there to draw.
          if (name !== undefined) await send('update');
          post({ kind: 'registered', id: message.id, ...(name === undefined ? {} : { name }) });
          return;
        }
        case 'source':
          await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside });
          return;
        case 'open-file':
          await vscode.window.showTextDocument(vscode.Uri.joinPath(document.uri, '..', ...message.path.split('/')),
            { viewColumn: vscode.ViewColumn.Beside, preview: false });
          return;
        case 'color-scheme':
          await this.keepScheme(message.scheme);
          return;
        case 'recent-colours':
          await this.state.update(RECENT_COLOURS, message.colours);
          return;
        case 'error':
          void vscode.window.showErrorMessage(`DocPresenter Diagram: ${message.message}`);
          return;
      }
    });

    /**
     * Writes an edit to a file the drawing names — its item table. It is one
     * `WorkspaceEdit` like any other, so it is undone in that file, and the
     * table's own editor shows it.
     */
    const editNamed = async (path: string, message: { start: number; end: number; text: string; base: string }): Promise<void> => {
      const uri = vscode.Uri.joinPath(document.uri, '..', ...path.split('/'));
      let target: vscode.TextDocument;
      try {
        target = await vscode.workspace.openTextDocument(uri);
      } catch {
        await send('update');
        return;
      }
      const text = target.getText();
      if (text !== message.base) { await send('update'); return; }
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(
        target.positionAt(unitsBefore(text, message.start)),
        target.positionAt(unitsBefore(text, message.end))), message.text);
      if (!await vscode.workspace.applyEdit(edit)) await send('update');
    };

    const changed = vscode.workspace.onDidChangeTextDocument(event => {
      // The item table, changed here or anywhere: its numbers and marks are drawn.
      const table = itemTableOf(document.getText());
      if (table !== undefined
        && event.document.uri.toString() === vscode.Uri.joinPath(document.uri, '..', ...table.split('/')).toString()) {
        void send('update');
        return;
      }
      if (event.document.uri.toString() !== document.uri.toString()) return;
      if (document.getText() === mine) { mine = undefined; return; }
      void send('update');
    });
    // The canvas follows the cursor of the text beside it: what the line under
    // it names is shown picked — the one way to pick a stack its members cover.
    const moved = vscode.window.onDidChangeTextEditorSelection(event => {
      if (event.textEditor.document.uri.toString() !== document.uri.toString()) return;
      const at = event.selections[0]?.active;
      if (!at) return;
      const text = document.getText();
      post({ kind: 'cursor', offset: byteLength(text.slice(0, document.offsetAt(at))) });
    });
    // Which Enter is done with a label, changed in the settings, applies at once.
    const configured = vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('docpresenter.commitKey')) void send('update');
      if (event.affectsConfiguration('docpresenter.colorScheme')) post({ kind: 'color-scheme', scheme: this.colorScheme() });
    });
    const schemed = (scheme: ColorScheme): void => post({ kind: 'color-scheme', scheme });
    schemeListeners.add(schemed);
    panel.onDidDispose(() => { changed.dispose(); moved.dispose(); configured.dispose(); schemeListeners.delete(schemed); });
  }
}

/** Whether DocPresenter is there and keeps light or dark in its setting. */
function sharedScheme(): boolean {
  return vscode.workspace.getConfiguration('docpresenter').inspect('colorScheme')?.defaultValue !== undefined;
}

/**
 * The canvas page: the theme the drawing is styled by — the same one documents
 * are drawn with — and the script, under a policy that allows only those.
 */
function canvasPage(webview: vscode.Webview, media: vscode.Uri): string {
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'canvas.js'));
  const theme = webview.asWebviewUri(vscode.Uri.joinPath(media, 'theme.css'));
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${theme}">
<meta name="viewport" content="width=device-width, initial-scale=1">
</head><body><div id="top"><div id="status" role="status"></div><button type="button" class="dp-scheme"></button></div><div id="canvas"></div>
<script nonce="${nonce}" src="${script}"></script></body></html>`;
}
