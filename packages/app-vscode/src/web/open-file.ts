// The web build's "open with the system": a browser has no programs to hand a
// file to, so the file is shown in the Explorer, where it can be downloaded.
import * as vscode from 'vscode';
import type * as Desktop from '../open-file.js';

export const openWithSystem: typeof Desktop.openWithSystem = file =>
  vscode.commands.executeCommand('revealInExplorer', file).then(() => true, () => false);

/** The web has no file manager: the file is shown in VS Code's Explorer instead. */
export const revealFile: typeof Desktop.revealFile = file => vscode.commands.executeCommand('revealInExplorer', file);
