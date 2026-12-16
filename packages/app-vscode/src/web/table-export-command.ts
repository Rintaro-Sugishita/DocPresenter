// The web build's table export: it writes files beside the workspace with
// Node and asks git what is ignored, neither of which a browser worker has.
import * as vscode from 'vscode';
import type * as Desktop from '../table-export-command.js';
import { sayDesktopOnly } from './unavailable.js';

export const registerTableExport: typeof Desktop.registerTableExport = () => vscode.Disposable.from(
  vscode.commands.registerCommand('docpresenter.exportTables', sayDesktopOnly),
  vscode.commands.registerCommand('docpresenter.exportAllTables', sayDesktopOnly),
);
