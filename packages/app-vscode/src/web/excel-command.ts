// The web build's Excel: there is no Excel to open a workbook in from a
// browser worker, so the commands stay (a keybinding or the palette may still
// reach them) and say the feature is for the desktop app.
import * as vscode from 'vscode';
import type * as Desktop from '../excel-command.js';
import { sayDesktopOnly } from './unavailable.js';

export const registerExcel: typeof Desktop.registerExcel = () =>
  vscode.commands.registerCommand('docpresenter.openInExcel', sayDesktopOnly);

export const tableToExcel: typeof Desktop.tableToExcel = async () => { sayDesktopOnly(); };
