// Checks that the web builds of both extensions start where VS Code for the
// Web starts them: a browser worker with no Node in it.
//
// Each media/extension-web.js is run in a fresh V8 context holding only what
// a worker has (no `process`, no `Buffer`, no Node modules), with `require`
// answering `vscode` alone, by a stand-in that records what is registered.
// Then `activate` is called, and every command package.json contributes must
// have been registered: a command left unregistered fails silently in the
// palette, and a module that reached for Node throws here first.
//
// Usage: node tools/check-vscode-web.mjs   (after tools/build-vscode.mjs)

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let failures = 0;
// What the extension starts without waiting for (a first scan of the folder)
// fails later, as a rejection nobody awaited: that is a failure too.
const late = [];
process.on('unhandledRejection', error => { late.push(error); });
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

/**
 * A `vscode` that answers anything: every property is another stand-in,
 * every call returns one (thenable, so an awaited call settles), and the
 * calls that register a command or a provider are written down.
 */
function fakeVscode() {
  const commands = new Set();
  const providers = [];
  const make = path => {
    const target = function () {};
    return new Proxy(target, {
      get(_, key) {
        if (key === 'then') {
          if (!path.endsWith('()')) return undefined;
          // A search finds nothing; anything else answers nothing.
          return done => done(path === 'vscode.workspace.findFiles()' ? [] : undefined);
        }
        if (key === Symbol.toPrimitive) return () => path;
        if (key === Symbol.iterator) return function* () {};
        if (typeof key === 'symbol') return undefined;
        if (path === 'vscode.env' && key === 'language') return 'ja';
        if (path === 'vscode.env' && key === 'uiKind') return 2;
        if (path === 'vscode.UIKind') return { Desktop: 1, Web: 2 }[key];
        // One folder open, as on vscode.dev with a repository: what registers only with a folder does.
        if (path === 'vscode.workspace' && key === 'workspaceFolders') {
          return [{ uri: make('vscode.Uri.folder'), name: 'workspace', index: 0 }];
        }
        if (path === 'vscode.workspace' && key === 'textDocuments') return [];
        return make(`${path}.${String(key)}`);
      },
      apply(_, __, args) {
        if (/^vscode\.commands\.register(TextEditor)?Command$/.test(path)) commands.add(args[0]);
        if (/^vscode\.window\.register\w+Provider$/.test(path)) providers.push(`${path.slice(14)} ${args[0]}`);
        return make(`${path}()`);
      },
      construct() { return make(`new ${path}`); },
    });
  };
  return { api: make('vscode'), commands, providers };
}

/** What a dedicated worker has, near enough: the web platform, and no Node. */
function workerGlobals() {
  const pick = [
    'TextEncoder', 'TextDecoder', 'URL', 'URLSearchParams', 'fetch', 'Request', 'Response', 'Headers',
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'structuredClone',
    'btoa', 'atob', 'crypto', 'WebAssembly', 'Blob', 'AbortController', 'console', 'performance',
  ];
  const globals = Object.fromEntries(pick.map(name => [name, globalThis[name]]));
  return globals;
}

for (const extension of ['packages/app-vscode', 'packages/app-vscode-diagram']) {
  const manifest = JSON.parse(readFileSync(`${extension}/package.json`, 'utf8'));
  check(typeof manifest.browser === 'string', `${extension}: package.json names a browser entry`);
  if (typeof manifest.browser !== 'string') continue;
  const file = `${extension}/${manifest.browser.replace(/^\.\//, '')}`;
  const code = readFileSync(file, 'utf8');
  const fake = fakeVscode();
  const asked = [];
  const module = { exports: {} };
  const context = vm.createContext({
    ...workerGlobals(),
    module, exports: module.exports,
    require: name => {
      if (name === 'vscode') return fake.api;
      asked.push(name);
      throw new Error(`no module ${name} in a worker`);
    },
  });
  context.self = context;
  context.globalThis = context;
  let started;
  try {
    vm.runInContext(code, context, { filename: file });
    const activated = module.exports.activate?.(fake.api.ExtensionContext);
    await activated;
    started = true;
  } catch (error) {
    started = false;
    console.log(`    ${error?.stack ?? error}`);
  }
  check(started && asked.length === 0, `${extension}: activates with no Node${asked.length ? ` (asked for ${asked.join(', ')})` : ''}`);
  const contributed = (manifest.contributes?.commands ?? []).map(one => one.command);
  // Commands VS Code itself answers for a custom editor, if any, are not ours to register.
  const missing = contributed.filter(command => !fake.commands.has(command));
  check(missing.length === 0, `${extension}: every contributed command is registered${missing.length ? ` (missing ${missing.join(', ')})` : ` (${contributed.length})`}`);
  check(fake.providers.length > 0 || extension.endsWith('diagram'), `${extension}: providers ${fake.providers.join(', ') || 'none'}`);
}

await new Promise(done => setTimeout(done, 1500));
check(late.length === 0, `nothing failed after activation${late.length ? `: ${late.map(one => one?.stack ?? one).join('\n')}` : ''}`);
console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
