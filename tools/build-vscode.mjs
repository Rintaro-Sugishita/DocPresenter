// Builds the two VS Code extensions: DocPresenter into packages/app-vscode/media,
// and DocPresenter Diagram into packages/app-vscode-diagram/media.
//
// Two bundles, because the extension is two programs. The host half runs in
// Node inside VS Code and must not carry the editor's screen; the WebView half
// runs in Chromium and must not carry anything of VS Code's. `vscode` itself is
// never bundled — the editor provides it at run time.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { rolldown } from 'rolldown';
import { mermaidScript } from './mermaid-script.mjs';
import { packageDir, packagesInOutputs, writeNotices } from './third-party-notices.mjs';

const OUT = 'packages/app-vscode/media';
mkdirSync(OUT, { recursive: true });

const host = await rolldown({
  input: 'packages/app-vscode/dist/extension.js',
  platform: 'node',
  external: ['vscode'],
});
const hostOut = await host.write({ file: `${OUT}/extension.cjs`, format: 'cjs' });

// The same host for VS Code for the Web (vscode.dev, github.dev), whose
// extension host is a browser worker: no Node, no git, no Excel, no system
// fonts. The modules that need the machine are swapped for the ones in
// src/web/, which say the feature is for the desktop; everything else is the
// same code. `browser` in package.json names this file.
const WEB_SWAPS = ['platform', 'git', 'open-file', 'pdf-fonts', 'excel-command', 'changes-command', 'table-export-command'];
const webHost = await rolldown({
  input: 'packages/app-vscode/dist/extension.js',
  platform: 'browser',
  external: ['vscode'],
  plugins: [webSwaps('packages/app-vscode/dist', WEB_SWAPS)],
});
const webHostOut = await webHost.write({ file: `${OUT}/extension-web.js`, format: 'cjs', minify: true, codeSplitting: false });
assertNoNode(`${OUT}/extension-web.js`);

const view = await rolldown({
  input: 'packages/app-vscode/dist/webview/entry.js',
  platform: 'browser',
});
// Minified: the screen carries Mermaid, which is several megabytes as written.
const viewOut = await view.write({ file: `${OUT}/webview.js`, format: 'iife', minify: true, codeSplitting: false });

// The panel a batch export lays its pages out in. Only the answering half of
// the screen: Mermaid and the measuring, no editor.
const exporter = await rolldown({
  input: 'packages/app-vscode/dist/webview/exporter.js',
  platform: 'browser',
});
const exporterOut = await exporter.write({ file: `${OUT}/exporter.js`, format: 'iife', minify: true, codeSplitting: false });

// What an exported HTML page carries to draw its own Mermaid blocks, packed.
writeFileSync(`${OUT}/mermaid-page.js`, await mermaidScript());

// The subsetter the PDF's fonts are cut with. The extension reads it at run
// time; it is WebAssembly, which no bundle can inline.
copyFileSync(createRequire(import.meta.url).resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'),
  `${OUT}/harfbuzz-subset.wasm`);

// The theme the documents are rendered with. The extension ships the product's
// own; a workspace with its own theme is the next step, as in the build.
copyFileSync('themes/default/theme.css', `${OUT}/theme.css`);

// What "set this folder up" writes into a workspace: the guide an agent writes
// by, and the format specs it points to — the same files as spec/, not copies.
mkdirSync(`${OUT}/init/spec`, { recursive: true });
copyFileSync('packages/app-vscode/templates/guide.md', `${OUT}/init/guide.md`);
for (const spec of ['dgm.md', 'table.md', 'inline-text.md', 'table.schema.json']) copyFileSync(`spec/${spec}`, `${OUT}/init/spec/${spec}`);

// The licences of everything the bundles carry, and of the subsetter. The
// Mermaid page script is built from the same Mermaid the screen carries.
const notices = packagesInOutputs(hostOut, webHostOut, viewOut, exporterOut);
notices.add(packageDir('harfbuzzjs'));
writeNotices(`${OUT}/THIRD-PARTY-NOTICES.md`, notices, 'DocPresenter for VS Code');

console.log(`${OUT}/extension.cjs ＋ extension-web.js ＋ webview.js ＋ theme.css ＋ exporter.js ＋ mermaid-page.js ＋ harfbuzz-subset.wasm ＋ init/ ＋ THIRD-PARTY-NOTICES.md を生成`);

// DocPresenter Diagram: the .dgm language, the canvas and SVG. Built from the
// drawing package alone — nothing of the document side goes in, which is what
// lets it stand as an extension of its own.
const DIAGRAM_OUT = 'packages/app-vscode-diagram/media';
mkdirSync(DIAGRAM_OUT, { recursive: true });
const diagramHost = await rolldown({
  input: 'packages/app-vscode-diagram/dist/extension.js',
  platform: 'node',
  external: ['vscode'],
});
const diagramHostOut = await diagramHost.write({ file: `${DIAGRAM_OUT}/extension.cjs`, format: 'cjs' });
// The drawing side needs nothing of the machine: the web host is the same code.
const diagramWebHost = await rolldown({
  input: 'packages/app-vscode-diagram/dist/extension.js',
  platform: 'browser',
  external: ['vscode'],
});
const diagramWebHostOut = await diagramWebHost.write({ file: `${DIAGRAM_OUT}/extension-web.js`, format: 'cjs', minify: true, codeSplitting: false });
assertNoNode(`${DIAGRAM_OUT}/extension-web.js`);
const canvas = await rolldown({
  input: 'packages/app-vscode-diagram/dist/webview/canvas.js',
  platform: 'browser',
});
const canvasOut = await canvas.write({ file: `${DIAGRAM_OUT}/canvas.js`, format: 'iife', minify: true, codeSplitting: false });
// The theme's drawing rules go inside every SVG it exports.
copyFileSync('themes/default/theme.css', `${DIAGRAM_OUT}/theme.css`);
writeNotices(`${DIAGRAM_OUT}/THIRD-PARTY-NOTICES.md`, packagesInOutputs(diagramHostOut, diagramWebHostOut, canvasOut), 'DocPresenter Diagram for VS Code');
console.log(`${DIAGRAM_OUT}/extension.cjs ＋ extension-web.js ＋ canvas.js ＋ theme.css ＋ THIRD-PARTY-NOTICES.md を生成`);

/**
 * Resolves `./name.js` imported from the extension's own modules to
 * `./web/name.js`, for each name listed: the web build's stand-ins.
 */
function webSwaps(dist, names) {
  const root = resolve(dist);
  const wanted = new Set(names.map(name => `./${name}.js`));
  return {
    name: 'docpresenter-web-swaps',
    resolveId(source, importer) {
      if (!importer || !wanted.has(source)) return null;
      const from = dirname(resolve(importer));
      if (from !== root) return null;
      const swapped = resolve(root, 'web', source.slice(2));
      if (!existsSync(swapped)) throw new Error(`web build: ${swapped} is missing`);
      return swapped;
    },
  };
}

/**
 * Fails the build when a web host still asks for a Node module: VS Code for
 * the Web would load it and stop at the first `require` it cannot answer.
 */
function assertNoNode(file) {
  const asked = new Set();
  for (const found of readFileSync(file, 'utf8').matchAll(/\brequire\("([^"]+)"\)/g)) {
    // The bundler writes its own requires with double quotes; one in single
    // quotes is a library's error message (iconv-lite names itself in one).
    if (found[1] !== 'vscode') asked.add(found[1]);
  }
  if (asked.size > 0) throw new Error(`${file} needs ${[...asked].join(', ')}, which VS Code for the Web does not have`);
}
