// Takes the two DocPresenter extensions out of this PC's VS Code and puts the
// given .vsix files in, even when the version has not changed.
//
//   node tools/reinstall-vscode.mjs <docpresenter-diagram.vsix> <docpresenter.vsix>
//
// `code --install-extension --force` over the same version is not enough on
// its own: an extension uninstalled while VS Code was running stays in its
// folder, listed in `.obsolete`, and VS Code deletes that folder at its next
// start — the new copy, since it has the same name. So the old folders and
// their `.obsolete` entries are removed here before installing.
//
// Run by `tools\package-vscode.bat reinstall` after packaging.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const [diagramVsix, documentVsix] = process.argv.slice(2);
if (!diagramVsix || !documentVsix || !existsSync(diagramVsix) || !existsSync(documentVsix)) {
  console.error('[ERROR] usage: node tools/reinstall-vscode.mjs <docpresenter-diagram.vsix> <docpresenter.vsix>');
  process.exit(1);
}

// The document extension first: its pack names the diagram extension.
const IDS = ['rintaro-sugishita.docpresenter', 'rintaro-sugishita.docpresenter-diagram'];
/** A folder of one of them: the id, a hyphen, a version — so `docpresenter-` is not `docpresenter-diagram-`. */
const ownFolder = name => IDS.some(id => new RegExp(`^${id.replace(/\./g, '\\.')}-\\d`).test(name));

const code = args => {
  // `code` is a .cmd on Windows, which only cmd runs.
  if (process.platform === 'win32') execFileSync('cmd', ['/d', '/c', 'code', ...args], { stdio: 'inherit' });
  else execFileSync('code', args, { stdio: 'inherit' });
};

const running = (() => {
  try {
    if (process.platform !== 'win32') return false;
    return /^Code\.exe/im.test(execFileSync('tasklist', ['/fi', 'imagename eq Code.exe'], { encoding: 'utf8' }));
  } catch { return false; }
})();

console.log('=== Uninstall ===');
for (const id of IDS) {
  try { code(['--uninstall-extension', id]); } catch { console.log(`  (${id} was not installed)`); }
}

const folder = process.env.VSCODE_EXTENSIONS ?? join(homedir(), '.vscode', 'extensions');
console.log(`=== Clean up what is left in ${folder} ===`);
if (existsSync(folder)) {
  for (const name of readdirSync(folder)) {
    if (!ownFolder(name)) continue;
    try {
      rmSync(join(folder, name), { recursive: true, force: true });
      console.log(`  removed ${name}`);
    } catch (error) {
      console.log(`  could not remove ${name} (${error.code ?? error.message}): close VS Code and run this again`);
    }
  }
  // Marked for deletion at VS Code's next start: unmarked, or the new copy goes.
  const obsolete = join(folder, '.obsolete');
  if (existsSync(obsolete)) {
    try {
      const marks = JSON.parse(readFileSync(obsolete, 'utf8'));
      const kept = Object.fromEntries(Object.entries(marks).filter(([name]) => !ownFolder(name)));
      if (Object.keys(kept).length !== Object.keys(marks).length) {
        writeFileSync(obsolete, JSON.stringify(kept));
        console.log('  unmarked them in .obsolete');
      }
    } catch { /* 読めない .obsolete は VS Code に任せる */ }
  }
}

console.log('=== Install: the diagram extension first, then the one whose pack names it ===');
code(['--install-extension', diagramVsix, '--force']);
code(['--install-extension', documentVsix, '--force']);

console.log('');
console.log(running
  ? 'Installed. VS Code is open: run "Developer: Reload Window" (Ctrl+R in the Command Palette) in each window.'
  : 'Installed. Start VS Code to use the new build.');
