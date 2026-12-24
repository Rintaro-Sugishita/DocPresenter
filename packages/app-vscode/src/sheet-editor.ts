// The document, open as sheets, inside VS Code.
//
// A `CustomTextEditorProvider` rather than a window of our own: VS Code keeps
// owning the file. Undo, the dot on the tab, Save, the git gutter and everyone
// else's view of the same buffer all keep working, because every edit this
// extension makes is a `WorkspaceEdit` over the range the editor named — the
// same byte range the product writes into a commit.
//
// The editor itself runs in the WebView and knows nothing about any of this
// (packages/editor is handed callbacks, not a platform). What crosses between
// them is in protocol.ts.

import * as vscode from 'vscode';
import { openWithSystem } from './open-file.js';
import { base64Of, byteLength, spanInFile } from '@docpresenter/base';
import { retargetImports, readSettings, SETTINGS_FILE } from '@docpresenter/markdown';
import { unitsBefore } from './bytes.js';
import { inWorkspace } from './paths.js';
import type { ColorScheme, FromView, ToView } from './protocol.js';
import { hostLocale, t } from './l10n.js';
import { exportDocument, type OpenView } from './export-command.js';
import { exportChanges } from './changes-command.js';
import { excludeGlob, isExcluded } from './watch-exclude.js';
import { addNote, deleteNote, loadNotes, updateNote, watchReviews } from './review-host.js';
import { documentNumberOf, parseDocument } from '@docpresenter/markdown';
import { themePaths } from '@docpresenter/build';
import { PAGE_STYLE } from './page-style.js';
import { onTablesMade, splitTables } from './md-table-command.js';
import { tableToExcel } from './excel-command.js';
import { onWeb } from './platform.js';
import { importedDocuments, importedWorkbooks, inParallel } from './document-imports.js';
import { forgetOwnMove, noteOwnMove } from './rename-follow.js';

/**
 * Text the document could refer to, and pictures it could show. Other
 * documents (`.md`) are not among them: only those it takes in are read
 * (document-imports.ts), as a workspace may hold thousands.
 */
const TEXT_FILES = '**/*.{dgm,table,mmd,ermlx}';
/** How many files are read at once while the screen opens. */
const READ_WIDTH = 16;
const IMAGE_FILES = '**/*.{png,jpg,jpeg,gif,webp,svg}';
/** Workbooks a sheet can be imported from (`@import "見積.xlsx#内訳"`). */
const WORKBOOK_FILES = '**/*.xlsx';
const IGNORED = '**/{node_modules,out,dist,.git}/**';

/** Where the colours chosen last on a drawing are kept. */
const RECENT_COLOURS = 'recentColours';

export class SheetEditorProvider implements vscode.CustomTextEditorProvider {
  static readonly viewType = 'docpresenter.sheets';

  /** Every open editor, so a command can act on the one in front. */
  private readonly views = new Map<vscode.WebviewPanel, OpenView>();
  /** A place to open for typing, by document, for an editor still on its way. */
  private readonly pendingEdit = new Map<string, number>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
  ) {}

  /** The DocPresenter editor the author is looking at, if any. */
  activeView(): OpenView | undefined {
    for (const [panel, view] of this.views) if (panel.active) return view;
    return undefined;
  }

  /**
   * Opens, in the DocPresenter editor, the block where the caret of the text
   * editor in front is — the editor beside it, or a new one opened beside it.
   */
  async editAtCursor(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !/\.md$/i.test(editor.document.uri.path)) {
      void vscode.window.showInformationMessage(`DocPresenter: ${t('vscode.noDocument')}`);
      return;
    }
    const { document } = editor;
    // The screen counts bytes of the LF text (protocol.ts).
    const before = document.getText(new vscode.Range(new vscode.Position(0, 0), editor.selection.active));
    const offset = byteLength(before.replace(/\r\n/g, '\n'));
    const key = document.uri.toString();
    for (const [panel, view] of this.views) {
      if (view.documentUri !== key) continue;
      panel.reveal(panel.viewColumn, false);
      view.post({ kind: 'edit-at', offset });
      return;
    }
    this.pendingEdit.set(key, offset);
    await vscode.commands.executeCommand('vscode.openWith', document.uri, SheetEditorProvider.viewType,
      { viewColumn: vscode.ViewColumn.Beside });
  }

  /**
   * Draws the editor in front again from the files as they are on disk. The
   * screen follows changes as they are reported; this is for when it has not
   * (a folder left unwatched, a change made while the editor was away).
   */
  reload(): void {
    const view = this.activeView();
    if (!view?.reload) {
      void vscode.window.showInformationMessage(`DocPresenter: ${t('vscode.openFirst')}`);
      return;
    }
    view.reload();
  }

  /** Writes the document in the editor in front as HTML, PDF or PPTX. */
  async export(format: 'html' | 'pdf' | 'pptx'): Promise<void> {
    const view = this.activeView();
    if (!view) {
      void vscode.window.showInformationMessage(`DocPresenter: ${t('vscode.openFirst')}`);
      return;
    }
    await exportDocument(view, format, this.context, this.output);
  }

  /** Writes the document in front with what changed since an earlier version marked. */
  async exportChanges(): Promise<void> {
    const view = this.activeView();
    if (!view) {
      void vscode.window.showInformationMessage(`DocPresenter: ${t('vscode.openFirst')}`);
      return;
    }
    await exportChanges(view, this.context, this.output);
  }

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!folder) {
      panel.webview.html = plainPage(t('vscode.noFolderPage'));
      return;
    }
    const root = folder.uri;
    const pathOf = (uri: vscode.Uri): string =>
      vscode.workspace.asRelativePath(uri, false).split('\\').join('/');
    const documentPath = pathOf(document.uri);

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media'), root],
    };
    panel.webview.html = page(panel.webview, this.context.extensionUri, true);

    const post = (message: ToView): void => { void panel.webview.postMessage(message); };

    // A request the WebView answers — laying a page out, drawing a picture —
    // is matched to its answer by number.
    let asked = 0;
    const waiting = new Map<number, (message: FromView) => void>();
    const view: OpenView = {
      documentPath,
      documentUri: document.uri.toString(),
      post,
      reload: () => { panel.webview.html = page(panel.webview, this.context.extensionUri, true); },
      ask: (make, answer) => new Promise((resolve, reject) => {
        const id = ++asked;
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(t('vscode.noAnswer')));
        }, 120_000);
        waiting.set(id, message => {
          clearTimeout(timer);
          if (message.kind === answer) resolve(message as Extract<FromView, { kind: typeof answer }>);
          else reject(new Error(t('vscode.unexpected', { kind: message.kind })));
        });
        post(make(id));
      }),
    };
    this.views.set(panel, view);

    /**
     * What this extension has just written, by path.
     *
     * VS Code reports every change to a document, including the ones made
     * here. Sending those back would redraw the editor under the author's
     * hands — and lose the place — for a change it already knows about.
     */
    const applied = new Map<string, string>();

    /** A file of the workspace as text, by its path from the root; undefined when it is not there. */
    const readWorkspaceFile = async (path: string): Promise<Uint8Array | undefined> => {
      // A path out of the workspace is not read.
      if (path.split('/').includes('..') || path.startsWith('/')) return undefined;
      try {
        return await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, ...path.split('/')));
      } catch { return undefined; }
    };
    const readWorkspaceText = async (path: string): Promise<string | undefined> => {
      const bytes = await readWorkspaceFile(path);
      return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
    };
    /** A workbook, base64, as the screen is sent one. */
    const readWorkspaceBytes = async (path: string): Promise<string | undefined> => {
      const bytes = await readWorkspaceFile(path);
      return bytes === undefined ? undefined : base64Of(bytes);
    };

    /** Every file the document could refer to, read: what the screen is opened with. */
    const collect = async (): Promise<Pick<Extract<ToView, { kind: 'arrived' }>, 'files' | 'images' | 'workbooks'>> => {
      const files: Record<string, string> = {};
      // Read side by side: one at a time, each read waits a round trip.
      await inParallel(await vscode.workspace.findFiles(TEXT_FILES, excludeGlob()), READ_WIDTH, async uri => {
        try {
          files[pathOf(uri)] = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
        } catch { /* 読めないものは無いものとして扱う（診断は描画側が出す） */ }
      });
      // The other documents it takes in, and theirs: not every `.md` there is.
      const documents = await importedDocuments(documentPath, document.getText(), readWorkspaceText);
      for (const [path, text] of documents) files[path] = text;
      const images: Record<string, string> = {};
      for (const uri of await vscode.workspace.findFiles(IMAGE_FILES, excludeGlob())) {
        images[pathOf(uri)] = panel.webview.asWebviewUri(uri).toString();
      }
      // Only the workbooks a sheet is taken in from: a project's every `.xlsx`,
      // read whole and posted, is what made opening slow.
      const workbooks: Record<string, string> = {};
      const books = importedWorkbooks(new Map([...documents, [documentPath, document.getText()]]));
      await inParallel([...books], READ_WIDTH, async path => {
        const data = await readWorkspaceBytes(path);
        if (data !== undefined) workbooks[path] = data;
      });
      return { files, images, workbooks };
    };

    const open = async (): Promise<void> => {
      const { files, images, workbooks } = await collect();
      // The repository's settings: the headings its item tables are written with.
      const root = vscode.workspace.getWorkspaceFolder(document.uri)?.uri;
      let settings: unknown;
      if (root !== undefined) {
        try {
          settings = readSettings(new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, SETTINGS_FILE))));
        } catch { settings = undefined; }
      }
      post({
        kind: 'open',
        path: documentPath,
        source: document.getText(),
        files, images, workbooks,
        commitKey: commitKey(),
        colorScheme: colorScheme(),
        fullWidth: fullWidth(),
        locale: hostLocale(),
        ...(settings === undefined ? {} : { settings }),
        recentColours: this.context.globalState.get<string[]>(RECENT_COLOURS) ?? [],
      });
      await sendReviews();
      await sendTheme();
      const wanted = this.pendingEdit.get(document.uri.toString());
      if (wanted !== undefined) {
        this.pendingEdit.delete(document.uri.toString());
        post({ kind: 'edit-at', offset: wanted });
      }
    };

    /**
     * The workspace's own theme for this document, to the screen — so what is
     * edited looks as it will be printed. Nothing when it has none.
     */
    const sendTheme = async (): Promise<void> => {
      const raw = parseFrontmatter(document.getText());
      const name = typeof raw['theme'] === 'string' ? raw['theme'] : 'default';
      let css: string | undefined;
      for (const path of themePaths(name)) {
        try { css = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, ...path.split('/')))); break; } catch { /* 次の置き場所へ */ }
      }
      if (css !== undefined) {
        post({ kind: 'theme', css });
        return;
      }
      // The shipped theme is on the page already; its text goes too, so the
      // screen can make its dark colours from it.
      let shipped: string | undefined;
      try {
        shipped = new TextDecoder().decode(await vscode.workspace.fs.readFile(
          vscode.Uri.joinPath(this.context.extensionUri, 'media', 'theme.css')));
      } catch { /* 暗い画面の色が本文に付かないだけ */ }
      post(shipped === undefined ? { kind: 'theme' } : { kind: 'theme', shipped });
    };

    /** The review comments on this document, to the screen. */
    const sendReviews = async (): Promise<void> => {
      post({ kind: 'reviews', notes: await loadNotes(root, documentPath, document.getText()) });
    };
    /** The review file comments made here go into, once one was picked. */
    const reviewFile: { file?: string } = {};

    /**
     * A link out of the document: a web address opens in the browser, a path
     * is read from the document's folder — another document opens in this
     * editor, anything else as text. Any other kind of address is not opened.
     */
    const openLink = async (href: string): Promise<void> => {
      if (/^(https?:|mailto:)/i.test(href)) {
        await vscode.env.openExternal(vscode.Uri.parse(href));
        return;
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return;
      const bare = href.replace(/[?#].*$/, '');
      if (bare === '') return;
      let decoded = bare;
      try { decoded = decodeURIComponent(bare); } catch { /* as written */ }
      const uri = vscode.Uri.joinPath(document.uri, '..', ...decoded.split('/'));
      if (/\.md$/i.test(decoded)) {
        await vscode.commands.executeCommand('vscode.openWith', uri, SheetEditorProvider.viewType);
      } else {
        await vscode.window.showTextDocument(uri, { preview: false });
      }
    };

    const write = async (path: string, bytes: Uint8Array): Promise<void> => {
      const uri = vscode.Uri.joinPath(root, ...path.split('/'));
      await vscode.workspace.fs.writeFile(uri, bytes);
    };

    /**
     * Applies one edit to one file, as the range it was given.
     *
     * The whole text comes with the message and writing that would be simpler,
     * but then every edit is a whole-file change: the undo step would swallow
     * the file, and anybody else looking at the same buffer would have their
     * place taken away. A byte range is what the product promises, so a byte
     * range is what VS Code is handed.
     */
    const apply = async (change: Extract<FromView, { kind: 'change' }>): Promise<void> => {
      const uri = change.path === undefined
        ? document.uri
        : vscode.Uri.joinPath(root, ...change.path.split('/'));
      const target = change.path === undefined
        ? document
        : await vscode.workspace.openTextDocument(uri);
      const text = target.getText();
      // The range was measured on the file read as LF (protocol.ts); a CRLF
      // file has it further along, and takes the new text with CRLF too.
      const { span, text: written } = spanInFile(text, change);
      const from = unitsBefore(text, span.start);
      const to = unitsBefore(text, span.end);
      // Worked out and remembered *before* the edit is applied: VS Code
      // reports the change while `applyEdit` is still running, so a note made
      // afterwards is made too late — and the editor gets told to redraw
      // itself for the edit it just made, under the author's hands.
      const path = pathOf(uri);
      applied.set(path, text.slice(0, from) + written + text.slice(to));
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(target.positionAt(from), target.positionAt(to)), written);
      if (!await vscode.workspace.applyEdit(edit)) {
        applied.delete(path);
        void vscode.window.showErrorMessage(
          `DocPresenter: ${t('vscode.writeBackFailed', { description: change.description })}`);
        return;
      }
      // A file the author never opened should not be left unsaved: a dirty
      // buffer behind a figure they edited through a picture is a state they
      // cannot see. The document itself follows VS Code's own rules — its tab
      // is right there with the dot on it.
      if (change.path !== undefined) await target.save();
    };

    /**
     * Moves a figure's file and points every other document at it, as one
     * `WorkspaceEdit` — one step to undo, and nothing half done if it fails.
     * The document on screen is left out: its editor rewrites it with the
     * `change` that follows, as a byte range like every other edit.
     */
    const move = async (from: string, to: string): Promise<void> => {
      const at = (path: string): vscode.Uri => vscode.Uri.joinPath(root, ...path.split('/'));
      const edit = new vscode.WorkspaceEdit();
      edit.renameFile(at(from), at(to), { overwrite: false });
      // Reported like any rename; the document on screen is not to be rewritten twice.
      noteOwnMove(from, to, documentPath);
      const others: vscode.TextDocument[] = [];
      for (const uri of await vscode.workspace.findFiles('**/*.md', IGNORED)) {
        if (uri.toString() === document.uri.toString()) continue;
        const other = await vscode.workspace.openTextDocument(uri);
        const text = other.getText();
        let replacements;
        try { replacements = retargetImports(text, pathOf(uri), from, to); } catch { continue; }
        for (const one of replacements) {
          edit.replace(uri, new vscode.Range(
            other.positionAt(unitsBefore(text, one.span.start)),
            other.positionAt(unitsBefore(text, one.span.end))), one.text);
        }
        // One with unsaved work of the author's is left unsaved: saving it
        // would write their half-finished change along with ours.
        if (replacements.length > 0 && !other.isDirty) others.push(other);
      }
      if (!await vscode.workspace.applyEdit(edit)) {
        forgetOwnMove(from, to);
        void vscode.window.showErrorMessage(`DocPresenter: ${t('vscode.move.failed', { from, to })}`);
        await open();
        return;
      }
      // Written through, as an edit to a figure's own file is: the author is
      // looking at this document, not at the others that were brought along.
      for (const other of others) await other.save();
    };

    /**
     * Deletes a figure's file, to the bin — unless something else still uses
     * it: another document's `@import`, or a drawing's `use` / `items` / overlay
     * image. Then it is kept, the author is told by whom, and the screen gets
     * the file back.
     */
    const remove = async (path: string): Promise<void> => {
      const uri = vscode.Uri.joinPath(root, ...path.split('/'));
      const users: string[] = [];
      for (const one of await vscode.workspace.findFiles('**/*.{md,dgm}', IGNORED)) {
        if (one.toString() === document.uri.toString() || one.toString() === uri.toString()) continue;
        const text = (await vscode.workspace.openTextDocument(one)).getText();
        const at = pathOf(one);
        let named: boolean;
        if (at.toLowerCase().endsWith('.md')) {
          try { named = retargetImports(text, at, path, path).length > 0; } catch { named = false; }
        } else {
          named = [...text.matchAll(/^\s*(?:use|items|overlay)\s+"([^"]+)"/gm)]
            .some(found => inWorkspace(at, found[1]!) === path);
        }
        if (named) users.push(at);
      }
      if (users.length > 0) {
        void vscode.window.showWarningMessage(`DocPresenter: ${t('vscode.delete.kept', { path, users: users.join(', ') })}`);
        try {
          post({ kind: 'file', path, text: new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)) });
        } catch { /* 読めなければ戻すものも無い */ }
        return;
      }
      try {
        await vscode.workspace.fs.delete(uri, { useTrash: true });
      } catch {
        void vscode.window.showErrorMessage(`DocPresenter: ${t('vscode.delete.failed', { path })}`);
      }
    };

    // Messages that change files are handled one at a time, in the order they
    // were sent: a rename and the document edit after it touch the same lines.
    // Answers to the host's own questions are not queued — an export waits for
    // them, and queueing them behind it would wait for ever.
    let writing: Promise<void> = Promise.resolve();
    const inTurn = (work: () => Promise<void>): Promise<void> => {
      writing = writing.then(work, work);
      return writing;
    };

    /**
     * A change to a review file, in turn with the edits. Whatever becomes of
     * it — written, refused, or failed on the way — the screen is sent the
     * comments again: it waits for them, its buttons held, and without them
     * it would wait for good.
     */
    const reviewTurn = (work: () => Promise<string | undefined>): Promise<void> => inTurn(async () => {
      try {
        const refused = await work();
        if (refused !== undefined) void vscode.window.showWarningMessage(`DocPresenter: ${refused}`);
      } catch (error) {
        void vscode.window.showErrorMessage(`DocPresenter: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        // Read back failing too, the screen puts its buttons back by itself (review-ui.ts).
        try { await sendReviews(); } catch { /* 画面は自分でボタンを戻す */ }
      }
    });

    panel.webview.onDidReceiveMessage(async (message: FromView) => {
      try {
        if (message.kind === 'ready') { await open(); return; }
        if (message.kind === 'measured' || message.kind === 'pictured') {
          waiting.get(message.id)?.(message);
          waiting.delete(message.id);
          return;
        }
        if (message.kind === 'export') {
          await exportDocument(view, message.format, this.context, this.output);
          return;
        }
        // The toolbar's reload button: the same as the command.
        if (message.kind === 'reload') { view.reload?.(); return; }
        // Light or dark is the author's, not the document's: kept in the
        // user's settings, so every editor open — and every one opened later —
        // shows it, and the settings change tells them all.
        if (message.kind === 'color-scheme') {
          await vscode.workspace.getConfiguration('docpresenter')
            .update('colorScheme', message.scheme === 'auto' ? undefined : message.scheme, vscode.ConfigurationTarget.Global);
          return;
        }
        // So is the width the page is shown at.
        if (message.kind === 'full-width') {
          await vscode.workspace.getConfiguration('docpresenter')
            .update('screenFullWidth', message.on ? true : undefined, vscode.ConfigurationTarget.Global);
          return;
        }
        if (message.kind === 'open-external') {
          await openWithSystem(vscode.Uri.joinPath(root, ...message.path.split('/')));
          return;
        }
        // A document the screen found it takes in after it opened (an
        // `@import` just written): sent like a file changed on disk.
        if (message.kind === 'want') {
          if (/\.xlsx$/i.test(message.path)) {
            const data = await readWorkspaceBytes(message.path);
            if (data !== undefined) post({ kind: 'workbook', path: message.path, data });
            return;
          }
          const text = /\.md$/i.test(message.path) ? await readWorkspaceText(message.path) : undefined;
          if (text !== undefined) post({ kind: 'file', path: message.path, text });
          return;
        }
        if (message.kind === 'open-link') {
          await openLink(message.href);
          return;
        }
        if (message.kind === 'open-file') {
          await vscode.window.showTextDocument(vscode.Uri.joinPath(root, ...message.path.split('/')),
            { viewColumn: vscode.ViewColumn.Beside, preview: false });
          return;
        }
        if (message.kind === 'open-in-excel') {
          await vscode.commands.executeCommand('docpresenter.openInExcel', vscode.Uri.joinPath(root, ...message.path.split('/')));
          return;
        }
        if (message.kind === 'split-table') {
          await inTurn(() => splitTables(document.uri, message.line));
          return;
        }
        if (message.kind === 'table-excel') {
          const name = documentPath.replace(/^.*\//, '').replace(/\.md$/i, '');
          await tableToExcel(this.context.globalStorageUri, message.text, name);
          return;
        }
        if (message.kind === 'recent-colours') {
          await this.context.globalState.update(RECENT_COLOURS, message.colours);
          return;
        }
        if (message.kind === 'export-changes') {
          await exportChanges(view, this.context, this.output);
          return;
        }
        if (message.kind === 'change') { await inTurn(() => apply(message)); return; }
        // After the edits ahead of it, so what was being typed is in what is saved.
        if (message.kind === 'save') { await inTurn(async () => { if (document.isDirty) await document.save(); }); return; }
        if (message.kind === 'move') { await inTurn(() => move(message.from, message.to)); return; }
        if (message.kind === 'delete') { await inTurn(() => remove(message.path)); return; }
        if (message.kind === 'review-update') {
          await reviewTurn(() => updateNote(root, message.round, message.id, {
            ...(message.body === undefined ? {} : { body: message.body }),
            ...(message.status === undefined ? {} : { status: message.status }),
            ...(message.reply === undefined ? {} : { reply: message.reply }),
            ...(message.tags === undefined ? {} : { tags: message.tags }),
          }));
          return;
        }
        if (message.kind === 'review-delete') {
          await reviewTurn(() => deleteNote(root, message.round, message.id));
          return;
        }
        if (message.kind === 'review-add') {
          await reviewTurn(() => addNote(root, documentPath, message, reviewFile, documentNumberOf(document.getText())));
          return;
        }
        if (message.kind === 'create') {
          // In turn with the edits: the screen sends the new file and then
          // an edit to it, and the edit must find the file written.
          await inTurn(async () => {
            const bytes = message.bytes
              ? Uint8Array.from(message.bytes)
              : new TextEncoder().encode(message.text ?? '');
            await write(message.path, bytes);
            if (message.bytes) {
              const uri = vscode.Uri.joinPath(root, ...message.path.split('/'));
              post({ kind: 'image', path: message.path, url: freshUrl(panel.webview, uri) });
            }
          });
          return;
        }
        if (message.kind === 'error') {
          void vscode.window.showWarningMessage(`DocPresenter: ${message.message}`);
        }
      } catch (error) {
        void vscode.window.showErrorMessage(
          `DocPresenter: ${error instanceof Error ? error.message : String(error)}`);
      }
    });

    // Somebody else's change — a text editor on the same file, a git checkout,
    // a formatter. The editor is told, because what it is showing is now out
    // of date, and showing a file's old text is the one thing a tool like this
    // must never do.
    const watching = vscode.workspace.onDidChangeTextDocument(event => {
      const path = pathOf(event.document.uri);
      const text = event.document.getText();
      if (applied.get(path) === text) return;
      applied.delete(path);
      const relevant = event.document.uri.toString() === document.uri.toString()
        || /\.(dgm|table|mmd|ermlx|md)$/i.test(path);
      if (relevant) post({ kind: 'file', path, text });
    });

    // The caret in a drawing's text, open beside: the page shows the shape or
    // the line it is on. Which drawings this document has, the page knows.
    const caretMoved = vscode.window.onDidChangeTextEditorSelection(event => {
      const { document: text } = event.textEditor;
      const at = event.selections[0]?.active;
      if (!at || !/\.dgm$/i.test(text.uri.path)) return;
      const before = text.getText(new vscode.Range(new vscode.Position(0, 0), at));
      post({ kind: 'drawing-cursor', path: pathOf(text.uri), offset: byteLength(before.replace(/\r\n/g, '\n')) });
    });

    const settings = vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('docpresenter.commitKey') || event.affectsConfiguration('docpresenter.colorScheme')
        || event.affectsConfiguration('docpresenter.screenFullWidth')) {
        post({ kind: 'settings', commitKey: commitKey(), colorScheme: colorScheme(), fullWidth: fullWidth() });
      }
    });

    const reviews = watchReviews(() => { void sendReviews(); });
    // A theme saved, made or removed is on the screen at once.
    const themeWatcher = vscode.workspace.createFileSystemWatcher('**/themes/**/theme.css');
    const themeChanged = [themeWatcher.onDidChange, themeWatcher.onDidCreate, themeWatcher.onDidDelete]
      .map(on => on(() => { void sendTheme(); }));
    // A workbook saved in Excel is redrawn where a sheet of it is imported.
    const workbookWatcher = vscode.workspace.createFileSystemWatcher(WORKBOOK_FILES);
    const workbookChanged = [workbookWatcher.onDidChange, workbookWatcher.onDidCreate].map(on => on(async uri => {
      if (/(^|\/)~\$/.test(uri.path) || isExcluded(pathOf(uri))) return;
      try {
        post({ kind: 'workbook', path: pathOf(uri), data: base64Of(await vscode.workspace.fs.readFile(uri)) });
      } catch { /* 保存の途中。次の知らせで読む */ }
    }));

    // A file that appears — made, or the new name of one renamed in the
    // Explorer — is handed over as it lands. The documents that imported the
    // old name are rewritten to the new one, and without this the screen would
    // look for the new name among the files it was opened with and say it is
    // not there until it was opened again.
    const arrivals = vscode.workspace.createFileSystemWatcher('**/*.{dgm,table,mmd,ermlx,md,png,jpg,jpeg,gif,svg,webp}');
    const arrived = arrivals.onDidCreate(async uri => {
      const path = pathOf(uri);
      if (/(^|\/)(node_modules|\.git|out|dist)\//.test(path) || isExcluded(path)) return;
      try {
        if (/\.(png|jpe?g|gif|svg|webp)$/i.test(path)) {
          post({ kind: 'image', path, url: freshUrl(panel.webview, uri) });
          return;
        }
        post({ kind: 'file', path, text: new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)) });
      } catch { /* 書いている途中。変わったときにまた来る */ }
    });
    // A file written on disk by another program — an AI agent, a script, a
    // git command — that no text editor has open. A file open in VS Code is
    // reloaded by it and comes through the text-document watch above, unsaved
    // changes and all, so it is left to that.
    const rewritten = arrivals.onDidChange(async uri => {
      const path = pathOf(uri);
      if (/(^|\/)(node_modules|\.git|out|dist)\//.test(path) || isExcluded(path)) return;
      if (/\.(png|jpe?g|gif|svg|webp)$/i.test(path)) {
        post({ kind: 'image', path, url: freshUrl(panel.webview, uri) });
        return;
      }
      if (vscode.workspace.textDocuments.some(one => one.uri.toString() === uri.toString())) return;
      try {
        const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
        if (applied.get(path) === text) return;
        applied.delete(path);
        post({ kind: 'file', path, text });
      } catch { /* 書いている途中。書き終わればまた来る */ }
    });

    // A folder moved, renamed or copied in is reported as the folder alone, not
    // file by file, so the watches above never hear of what is in it. What it
    // brought is read; what went is let go of, by the folder's path.
    let bringing: ReturnType<typeof setTimeout> | undefined;
    const folderArrived = (): void => {
      clearTimeout(bringing);
      bringing = setTimeout(() => {
        void collect().then(found => post({ kind: 'arrived', ...found })).catch(() => { /* 次の知らせで読む */ });
      }, 200);
    };
    const leftOut = (path: string): boolean =>
      /(^|\/)(node_modules|\.git|out|dist)(\/|$)/.test(path) || isExcluded(path);
    const everything = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
    const folderCame = everything.onDidCreate(async uri => {
      const path = pathOf(uri);
      if (leftOut(path) || /\.(dgm|table|mmd|ermlx|md|xlsx|png|jpe?g|gif|svg|webp)$/i.test(path)) return;
      try {
        if (((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.Directory) !== 0) folderArrived();
      } catch { /* もう無い */ }
    });
    const gone = (uri: vscode.Uri): void => {
      const path = pathOf(uri);
      if (leftOut(path)) return;
      applied.delete(path);
      post({ kind: 'gone', path });
    };
    const wentAway = everything.onDidDelete(async uri => {
      // A program that saves by deleting and writing again: it is there.
      try { await vscode.workspace.fs.stat(uri); } catch { gone(uri); }
    });

    // Tables split out of a document, here or from the text editor: handed
    // over before the document that imports them is rewritten.
    const tablesMade = onTablesMade(tables => {
      for (const table of tables) post({ kind: 'file', path: table.path, text: table.text });
    });

    panel.onDidDispose(() => {
      tablesMade.dispose();
      arrived.dispose();
      rewritten.dispose();
      arrivals.dispose();
      clearTimeout(bringing);
      folderCame.dispose();
      wentAway.dispose();
      everything.dispose();
      reviews.dispose();
      for (const one of themeChanged) one.dispose();
      themeWatcher.dispose();
      for (const one of workbookChanged) one.dispose();
      workbookWatcher.dispose();
      watching.dispose();
      caretMoved.dispose();
      settings.dispose();
      this.views.delete(panel);
    });
  }
}

/**
 * A picture's address for the screen, new each time it is written. A picture
 * deleted and another written under the same name (a pasted screenshot is
 * always `image.png`) would otherwise have the same address, and the webview
 * would show the old picture from its cache.
 */
function freshUrl(webview: vscode.Webview, uri: vscode.Uri): string {
  return `${webview.asWebviewUri(uri).toString()}?v=${Date.now().toString(36)}`;
}

function commitKey(): 'ctrl-enter' | 'enter' | 'shift-enter' | 'alt-enter' {
  const written = vscode.workspace.getConfiguration('docpresenter').get<string>('commitKey');
  return written === 'enter' || written === 'shift-enter' || written === 'alt-enter'
    ? written : 'ctrl-enter';
}

/** Whether the page is shown as wide as the screen, the paper set aside. */
function fullWidth(): boolean {
  return vscode.workspace.getConfiguration('docpresenter').get<boolean>('screenFullWidth') === true;
}

function colorScheme(): ColorScheme {
  const written = vscode.workspace.getConfiguration('docpresenter').get<string>('colorScheme');
  return written === 'light' || written === 'dark' ? written : 'auto';
}

/** A document's frontmatter, or nothing when it has none or it cannot be read. */
function parseFrontmatter(source: string): Readonly<Record<string, unknown>> {
  try { return parseDocument(source).frontmatter.raw; } catch { return {}; }
}

/** The page the WebView loads: our own script, the theme, and nothing else. */
function page(webview: vscode.Webview, extensionUri: vscode.Uri, exportBar = true): string {
  const media = (name: string): vscode.Uri =>
    webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', name));
  // A nonce, so the only script that runs is the one shipped with the
  // extension. Pictures come from the workspace through webview URIs, and
  // fonts and styles from the extension — nothing reaches the network.
  const nonce = Array.from({ length: 32 }, () =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[
      Math.floor(Math.random() * 62)]).join('');
  return `<!doctype html>
<html lang="${hostLocale()}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource} data:; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${media('theme.css')}">
<style>
${PAGE_STYLE}
</style>
</head><body${onWeb ? ' data-web' : ''}>
${exportBar ? `<div class="dp-export" role="toolbar" aria-label="${t('vscode.exportBar')}">
  <span class="dp-modes" role="group" aria-label="${t('vscode.mode.group')}">
    <button type="button" data-mode="edit" aria-pressed="true">${t('vscode.mode.edit')}</button>
    <button type="button" data-mode="view" aria-pressed="false">${t('vscode.mode.view')}</button>
  </span>
  <label class="dp-marks" title="${t('vscode.mode.marksTitle')}"><input type="checkbox" checked> ${t('vscode.mode.marks')}</label>
  <button type="button" class="dp-panel-toggle" aria-pressed="true" title="${t('vscode.mode.panelTitle')}" hidden>${t('vscode.mode.panel')}</button>
  <span class="dp-minutes" role="group" aria-label="${t('vscode.minutes.badge')}" hidden>
    <span class="dp-minutes-badge" title="${t('vscode.minutes.badgeTitle')}">${t('vscode.minutes.badge')}</span>
    <button type="button" data-minutes="time" title="${t('vscode.minutes.timeTitle')}">${t('vscode.minutes.time')}</button>
    <button type="button" data-minutes="decision" title="${t('vscode.minutes.decisionTitle')}">${t('vscode.minutes.decision')}</button>
    <button type="button" data-minutes="action" title="${t('vscode.minutes.actionTitle')}">${t('vscode.minutes.action')}</button>
  </span>
  <span class="dp-bar-gap"></span>
  <button type="button" class="dp-width" aria-pressed="false"></button>
  <button type="button" class="dp-scheme" data-scheme="auto"></button>
  <button type="button" class="dp-reload" title="${t('vscode.reloadTitle')}" aria-label="${t('vscode.reloadTitle')}">↻</button>
  <span class="dp-export-label">${t('vscode.exportBar')}</span>
  <button type="button" data-format="html">HTML</button>
${onWeb ? '' : '  <button type="button" data-format="pdf">PDF</button>\n'}  <button type="button" data-format="pptx">PPTX</button>
${onWeb ? '' : `  <button type="button" class="dp-export-changes" title="${t('vscode.changes.buttonTitle')}">${t('vscode.changes.button')}</button>\n`}  <span class="dp-export-status" role="status" aria-live="polite"></span>
</div>` : ''}
<div class="dp-main"><div id="editor"></div><aside class="dp-review-panel" hidden></aside></div>
<script nonce="${nonce}" src="${media('webview.js')}"></script>
</body></html>`;
}

function plainPage(message: string): string {
  return `<!doctype html><html lang="${hostLocale()}"><head><meta charset="utf-8"></head>`
    + `<body style="font: 13px system-ui; padding: 2em; color: #3a4048">${message}</body></html>`;
}
