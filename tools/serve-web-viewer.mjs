// Serves the built web viewer (out/web) on this computer, for trying it out.
//
// The page cannot be opened as a file: its scripts load one another as
// modules, and it reads viewer.config.json beside it, neither of which a
// browser allows from file://. localhost also counts as a secure origin, so
// opening a folder on this computer works as it does on GitHub Pages
// (Chrome and Edge only).
//
//   node tools/serve-web-viewer.mjs [--port 8000] [--open]
//
// Nothing but out/web is served, and only to this computer (127.0.0.1).

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = resolve('out/web');
const argument = name => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const wantedPort = Number(argument('--port') ?? 8000);
const open = process.argv.includes('--open');

if (!existsSync(join(ROOT, 'view.html'))) {
  console.error('out/web/view.html がありません。先に npx tsc --build && node tools/build-web-viewer.mjs を実行してください');
  process.exit(1);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};

const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
  // Inside out/web only: a path that climbs out is not found.
  let file = normalize(join(ROOT, path));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) { response.writeHead(404).end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found'); return; }
  response.writeHead(200, {
    'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    // Always the build just made, never one the browser kept.
    'cache-control': 'no-store',
  });
  response.end(readFileSync(file));
});

/** Listens on the port asked for, or the next free one. */
function listen(port, triesLeft) {
  server.once('error', error => {
    if (error.code === 'EADDRINUSE' && triesLeft > 0) listen(port + 1, triesLeft - 1);
    else { console.error(error.message); process.exit(1); }
  });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${port}/view.html`;
    console.log(`Web 閲覧ページ: ${url}`);
    console.log('  GitHub の文書を見る: view.html?src=<GitHub 上のアドレス>');
    console.log('  止めるには Ctrl+C');
    if (open) openBrowser(url);
  });
}

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => undefined).unref();
  } catch { /* the address is printed; open it by hand */ }
}

listen(wantedPort, 20);
