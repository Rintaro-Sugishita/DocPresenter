// What a command that needs the machine says in VS Code for the Web.
import * as vscode from 'vscode';
import { t } from '../l10n.js';

/** Says the feature is for the desktop app, and does nothing else. */
export function sayDesktopOnly(): void {
  void vscode.window.showInformationMessage(`DocPresenter: ${t('vscode.web.desktopOnly')}`);
}
