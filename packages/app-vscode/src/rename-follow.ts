// A file or a folder moved takes the paths that lead to it along.
//
// The editor's own "名前・題・ラベル" moves a file and rewrites every
// `@import` that names it in one step. A move made anywhere else — the
// Explorer, a drag between folders, the item table a renamed screen took with
// it — left the documents pointing at a file that was no longer there. Every
// document and drawing whose paths no longer lead where they did is
// rewritten: those that name what moved, and those that moved themselves,
// whose paths are written from where they sit.
//
// VS Code reports a folder as the folder alone, not file by file, so a path
// is followed through the folder it is under.

import * as vscode from 'vscode';
import { followedPath, followImports, movedPath, type Moved } from '@docpresenter/markdown';
import { unitsBefore } from './bytes.js';

const IGNORED = '**/{node_modules,out,dist,.git}/**';

const pathOf = (uri: vscode.Uri): string => vscode.workspace.asRelativePath(uri, false).split('\\').join('/');

/** A path out of the workspace: `asRelativePath` gives it back whole. */
const outside = (path: string): boolean => /^([a-z]:)?\//i.test(path);

interface Change { readonly start: number; readonly end: number; readonly text: string }

/** What to rewrite in one file, by position in its text. */
function changesIn(text: string, was: string, now: string, moves: readonly Moved[]): Change[] {
  if (/\.md$/i.test(now)) {
    if (!/@import|!\[/.test(text)) return [];
    try {
      return followImports(text, was, now, moves).map(one => ({
        start: unitsBefore(text, one.span.start), end: unitsBefore(text, one.span.end), text: one.text,
      }));
    } catch { return []; }
  }
  const changes: Change[] = [];
  const ownTable = `${was.split('/').pop()!.replace(/\.dgm$/i, '')}-items.table`;
  for (const found of text.matchAll(/^(\s*(use|items|overlay)\s+")([^"]+)"/gm)) {
    const written = found[3]!;
    // The table named after its screen comes along with it (rename-items.ts).
    if (found[2] === 'items' && was !== now && written === ownTable) continue;
    const path = followedPath(written, was, now, moves);
    if (path === undefined) continue;
    const start = found.index + found[1]!.length;
    changes.push({ start, end: start + written.length, text: path });
  }
  return changes;
}

/**
 * Rewrites the paths the moves broke. `skip` names documents left alone: the
 * one on screen, when its own editor made the move and rewrites it itself.
 */
export async function followRenames(
  files: readonly { oldUri: vscode.Uri; newUri: vscode.Uri }[], skip: ReadonlySet<string> = new Set(),
): Promise<void> {
  const moves = files
    .map(one => ({ from: pathOf(one.oldUri), to: pathOf(one.newUri) }))
    .filter(one => one.from !== one.to && !outside(one.from) && !outside(one.to));
  if (moves.length === 0) return;
  const back = moves.map(one => ({ from: one.to, to: one.from }));
  const edit = new vscode.WorkspaceEdit();
  const touched: vscode.TextDocument[] = [];
  for (const uri of await vscode.workspace.findFiles('**/*.{md,dgm}', IGNORED)) {
    const now = pathOf(uri);
    if (skip.has(now)) continue;
    const was = movedPath(now, back);
    try {
      // Read first, and opened only when there is something to rewrite: a
      // workspace may hold thousands of documents.
      const held = vscode.workspace.textDocuments.find(one => one.uri.toString() === uri.toString());
      const text = held?.getText() ?? new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
      if (changesIn(text, was, now, moves).length === 0) continue;
      const document = held ?? await vscode.workspace.openTextDocument(uri);
      for (const one of changesIn(document.getText(), was, now, moves)) {
        edit.replace(uri, new vscode.Range(document.positionAt(one.start), document.positionAt(one.end)), one.text);
      }
      // One with unsaved work of the author's is left unsaved.
      if (!document.isDirty) touched.push(document);
    } catch { /* 読めないものは元のまま */ }
  }
  if (edit.size === 0) return;
  if (!await vscode.workspace.applyEdit(edit)) return;
  for (const document of touched) await document.save();
}

/** Moves an editor made itself, and the document on its screen. */
const own = new Map<string, string>();
const keyOf = (from: string, to: string): string => `${from}\n${to}`;

export function noteOwnMove(from: string, to: string, document: string): void {
  own.set(keyOf(from, to), document);
}
export function forgetOwnMove(from: string, to: string): void {
  own.delete(keyOf(from, to));
}

export function registerRenameFollow(): vscode.Disposable {
  return vscode.workspace.onDidRenameFiles(event => {
    const skip = new Set<string>();
    for (const one of event.files) {
      const key = keyOf(pathOf(one.oldUri), pathOf(one.newUri));
      const document = own.get(key);
      if (document !== undefined) skip.add(document);
      own.delete(key);
    }
    void followRenames(event.files, skip).catch(() => { /* 追従できなければ元のまま */ });
  });
}
