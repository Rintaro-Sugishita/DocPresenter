// "Set this folder up for DocPresenter": asks for the first document's name and
// title, writes what `planScaffold` lays out, and opens the document. A folder
// that already has documents is not asked: what this version ships and the
// folder lacks is added, and the guide and specs are brought up to date.

import * as vscode from 'vscode';
import {
  ICONS_PATH, SETTINGS_PATH, TEAM_THEME, TEMPLATE_DOCUMENT, TEMPLATE_MINUTES, TEMPLATE_REVISION, documentPaths, planScaffold, type Shipped,
} from '@docpresenter/build';
import { hostLocale, t } from './l10n.js';
import { SheetEditorProvider } from './sheet-editor.js';
import { nameMessage, numbersInUse, pickNumber, withoutExtension } from './document-command.js';
import { outDirOf } from './workspace-files.js';

/** The format specs the extension ships beside the guide, in `media/init/spec/`. */
const SPECS = ['dgm.md', 'table.md', 'inline-text.md', 'table.schema.json'];

export async function initWorkspace(context: vscode.ExtensionContext): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    void vscode.window.showErrorMessage(`DocPresenter: ${t('vscode.noFolder')}`);
    return;
  }

  // Documents there already: the folder was set up before, and is brought
  // up to date without a first document nobody asked for.
  const firstDocument = (await numbersInUse()).size === 0;
  const answers = firstDocument ? await firstDocumentAnswers() : { title: '', name: 'design', number: '' };
  if (answers === undefined) return;
  const { title, name, number } = answers;
  const paths = documentPaths(undefined, name);

  const at = (path: string): vscode.Uri => vscode.Uri.joinPath(folder.uri, ...path.split('/'));
  const read = async (uri: vscode.Uri): Promise<string | undefined> => {
    try { return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)); } catch { return undefined; }
  };
  const media = (name: string): vscode.Uri => vscode.Uri.joinPath(context.extensionUri, 'media', 'init', name);

  const guide = await read(media('guide.md'));
  if (guide === undefined) {
    void vscode.window.showErrorMessage(`DocPresenter: ${t('vscode.init.noGuide')}`);
    return;
  }
  const specs: Record<string, string> = {};
  for (const spec of SPECS) {
    const text = await read(media(`spec/${spec}`));
    if (text !== undefined) specs[spec] = text;
  }
  // The shipped theme, copied into the folder for the team to make its own.
  const theme = await read(vscode.Uri.joinPath(context.extensionUri, 'media', 'theme.css'));
  const shipped: Shipped = { guide, specs, theme };

  // Every path the plan might touch, read once, so the plan itself stays a
  // function of what is there.
  const candidates = [
    paths.document, paths.revision, 'docs/assets/.gitkeep', 'shared/glossary.table',
    '.docpresenter/guide.md', ...SPECS.map(spec => `.docpresenter/spec/${spec}`),
    TEMPLATE_DOCUMENT, TEMPLATE_REVISION, TEMPLATE_MINUTES, TEAM_THEME, SETTINGS_PATH, ICONS_PATH,
    'CLAUDE.md', 'AGENTS.md', '.gitignore',
  ];
  const existing = new Map<string, string>();
  for (const path of candidates) {
    const text = await read(at(path));
    if (text !== undefined) existing.set(path, text);
  }

  const plan = planScaffold({
    name, title, number,
    today: localDate(new Date()), outDir: outDirOf(), locale: hostLocale(),
  }, shipped, path => existing.get(path));

  const own = new Set([paths.document, paths.revision]);
  const files = plan.files.filter(file => firstDocument || !own.has(file.path));
  const kept = plan.kept.filter(path => firstDocument || !own.has(path));
  for (const file of files) {
    const text = file.mode === 'append' ? `${existing.get(file.path) ?? ''}${file.text}` : file.text;
    await vscode.workspace.fs.writeFile(at(file.path), new TextEncoder().encode(text));
  }

  const made = files.filter(file => file.mode === 'create').length;
  const added = files.filter(file => file.mode === 'append').map(file => file.path);
  const updated = files.filter(file => file.mode === 'replace').map(file => file.path);
  const list = t('vscode.init.list');
  const said = [
    t('vscode.init.made', { count: made }),
    ...(updated.length > 0 ? [t('vscode.init.updated', { paths: updated.join(list) })] : []),
    ...(added.length > 0 ? [t('vscode.init.appended', { paths: added.join(list) })] : []),
    ...(kept.length > 0
      ? [t('vscode.init.kept', { count: kept.length, paths: kept.join(list) })] : []),
  ].join(t('vscode.init.join'));
  void vscode.window.showInformationMessage(`DocPresenter: ${said}`);

  if (firstDocument) {
    await vscode.commands.executeCommand('vscode.openWith', at(plan.document), SheetEditorProvider.viewType);
  }
}

/** The first document's title, file name and number, asked in turn; nothing when the author gives up. */
async function firstDocumentAnswers(): Promise<{ title: string; name: string; number: string } | undefined> {
  const title = await vscode.window.showInputBox({
    title: t('vscode.init.step', { step: 1 }),
    prompt: t('vscode.init.title'),
    placeHolder: t('vscode.init.titleExample'),
    validateInput: value => value.trim() === '' ? t('vscode.init.titleEmpty') : undefined,
  });
  if (title === undefined) return undefined;
  const typed = await vscode.window.showInputBox({
    title: t('vscode.init.step', { step: 2 }),
    prompt: t('vscode.init.name'),
    value: 'design',
    validateInput: value => nameMessage(withoutExtension(value, 'md')),
  });
  if (typed === undefined) return undefined;
  // Every document has a number, and no two share one: review comments are
  // tied to it (document-command.ts).
  const number = await pickNumber(t('vscode.init.step', { step: 3 }));
  if (number === undefined) return undefined;
  return { title: title.trim(), name: withoutExtension(typed, 'md'), number };
}

/** Today as the author's calendar has it, not UTC's. */
function localDate(now: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
