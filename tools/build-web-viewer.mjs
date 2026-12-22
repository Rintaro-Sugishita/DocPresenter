// Builds the web viewer for GitHub Pages: out/web/ holds the page, its script
// and the font subsetter, and nothing else. No server is involved: the page
// reads public repositories from GitHub itself (design/web-viewer.md).
//
//   npx tsc --build && node tools/build-web-viewer.mjs [--channel preview]
//
// `--channel preview` marks the page as the preview build (the latest main,
// published under /preview/ beside the release: .github/workflows/pages.yml).
//
// The page is published as view.html, the address design/web-viewer.md gives
// out for sharing, and again as index.html so the site's root opens it too.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { rolldown } from 'rolldown';
import { packageDir, packagesInOutputs, writeNotices } from './third-party-notices.mjs';

const OUT = 'out/web';
// Which build this is. Only "preview" changes anything: a mark in the corner.
const CHANNEL = (() => {
  const at = process.argv.indexOf('--channel');
  return at < 0 ? 'release' : process.argv[at + 1] ?? 'release';
})();
if (!['release', 'preview'].includes(CHANNEL)) throw new Error(`unknown --channel ${CHANNEL} (release or preview)`);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// The entry point. The language is picked the way every web shell picks it
// (tools/web-shell/locale.mjs).
const entry = `
import { startViewer } from '@docpresenter/app-web/viewer';
import { askLocale, languageSelect, startingLocale } from '../tools/web-shell/locale.mjs';

startViewer({
  window,
  fetch: (url, init) => fetch(url, init),
  shippedTheme: ${JSON.stringify(readFileSync('themes/default/theme.css', 'utf8'))},
  subsetterUrl: new URL('harfbuzz-subset.wasm', document.baseURI).toString(),
  locale: { start: startingLocale(), ask: askLocale, select: languageSelect },
});
`;
mkdirSync('out', { recursive: true });
writeFileSync('out/web-viewer-entry.js', entry);

// As ES modules, so the code a document may not need is split off: Mermaid is
// loaded only for a document that draws with it, and the PDF writer only when
// "Download PDF" is pressed (packages/app-web/src/viewer.ts).
const bundle = await rolldown({ input: 'out/web-viewer-entry.js', platform: 'browser' });
const bundleOut = await bundle.write({
  dir: OUT, format: 'es', minify: true,
  entryFileNames: 'viewer.js', chunkFileNames: 'chunks/[name]-[hash].js',
});
// A dependency holds U+FFFD as a literal character; written as an escape it
// means the same and is not taken for broken text on the way (as in
// tools/build-editor-demo.mjs).
const scripts = ['viewer.js', ...readdirSync(`${OUT}/chunks`).map(name => `chunks/${name}`)];
for (const file of scripts) {
  writeFileSync(`${OUT}/${file}`, readFileSync(`${OUT}/${file}`, 'utf8').split('\uFFFD').join('\\uFFFD'));
}

copyFileSync(createRequire(import.meta.url).resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'), `${OUT}/harfbuzz-subset.wasm`);

// The licences of everything the bundle and the subsetter carry, served next to them.
const notices = packagesInOutputs(bundleOut);
notices.add(packageDir('harfbuzzjs'));
writeNotices(`${OUT}/THIRD-PARTY-NOTICES.md`, notices, 'DocPresenter web viewer');

const page = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DocPresenter</title>
<style>
  /* The chrome around the document. The document's own theme is loaded before
     this sheet and styles body; the page takes body back and gives the theme's
     column to the document instead. */
  body.dpw { max-width: none; margin: 0; padding: 0; background: #fff; }
  .dpw-bar, .dpw-status, .dpw-notes, .dpw-form, .dpw-folder {
    font: 13px/1.6 system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
    color: #1c1f24;
  }
  .dpw-bar {
    position: sticky; top: 0; z-index: 20; display: flex; flex-wrap: wrap; align-items: center;
    gap: 6px 14px; padding: 8px 16px; background: #fbfbfc; border-bottom: 1px solid #c8ccd2;
  }
  .dpw-bar a { color: #1f5fa8; text-decoration: none; }
  .dpw-bar a:hover { text-decoration: underline; }
  .dpw-brand { font-weight: 700; color: #1c1f24 !important; }
  .dpw-crumb { overflow-wrap: anywhere; }
  .dpw-commit { font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #5a6270;
    background: #eef0f3; padding: 1px 6px; border-radius: 4px; }
  .dpw-spacer { flex: 1; }
  .dpw-bar button, .dpw-form button {
    font: inherit; padding: 3px 12px; cursor: pointer; border: 1px solid #c8ccd2;
    border-radius: 4px; background: #fff; color: #1c1f24;
  }
  .dpw-bar button:disabled { color: #9aa0a8; cursor: progress; }
  .dpw-language select, .dpw-scheme select { font: inherit; margin-left: 6px; }
  .dpw-status { padding: 8px 16px; color: #1f5fa8; border-bottom: 1px solid #e2e4e8; }
  .dpw-status[data-kind="busy"] { color: #5a6270; }
  .dpw-status[data-kind="refused"] { color: #b3261e; background: #fdf3f2; }
  .dpw-notes details { padding: 8px 16px; background: #fffaf0; border-bottom: 1px solid #ecdcb5; }
  .dpw-notes summary { cursor: pointer; color: #7a5300; }
  .dpw-notes ul { margin: 6px 0 0; padding-left: 1.4em; max-height: 12em; overflow: auto; }
  #dpw-doc, .dpw-doc { max-width: 48em; margin: 2em auto 4em; padding: 0 16px; }
  body.dpw-full .dpw-layout > .dpw-doc { max-width: none; margin-left: 0; margin-right: 0; padding: 0 24px; }
  .dpw-bar .dpw-width-toggle[aria-pressed="true"] { background: #e8eef7; border-color: #1f5fa8; }
  /* Heading numbers hang in the margin where there is one, so the structure
     reads down the left edge without indenting what is below a heading. */
  @media (min-width: 900px) {
    .dpw-doc :is(h2, h3, h4) { position: relative; }
    .dpw-doc :is(h2, h3, h4) > .dp-number:first-child {
      position: absolute; right: 100%; margin-right: 0.6em; white-space: nowrap;
    }
  }
  .dpw-form h1, .dpw-folder h1 { font-size: 20px; margin: 0 0 .6em; }
  .dpw-folder h2 { font-size: 15px; margin: 1.4em 0 .4em; }
  .dpw-folder ul { padding-left: 1.2em; }
  .dpw-folder a { color: #1f5fa8; }
  .dpw-form label { display: block; font-weight: 600; margin-top: 1.2em; }
  .dpw-row { display: flex; gap: 8px; margin-top: 6px; }
  .dpw-row input { flex: 1; min-width: 0; font: inherit; padding: 6px 8px; border: 1px solid #c8ccd2; border-radius: 4px; }
  .dpw-row button { background: #1f5fa8; color: #fff; border-color: #1f5fa8; padding: 6px 16px; }
  .dpw-hint { color: #5a6270; font-size: 12px; overflow-wrap: anywhere; }
  .dpw-form a { color: #1f5fa8; }
  .dpw-local { margin-top: 2.5em; padding-top: 1.5em; border-top: 1px solid #e2e4e8; }
  .dpw-local h2 { font-size: 16px; margin: 0 0 .4em; }
  .dpw-drop { flex: 1; min-width: 0; border: 2px dashed #c8ccd2; border-radius: 6px; padding: 6px 10px;
    display: flex; align-items: center; justify-content: center; text-align: center; color: #5a6270; }
  body.dpw-dragging::after { content: ''; position: fixed; inset: 0; z-index: 50; pointer-events: none;
    border: 4px dashed #1f5fa8; background: rgba(31, 95, 168, .06); }
  .dpw-doc > button.dpw-primary { font: 13px system-ui, sans-serif; margin-bottom: 1.5em; padding: 6px 16px; cursor: pointer;
    background: #1f5fa8; color: #fff; border: 1px solid #1f5fa8; border-radius: 4px; }
  .dpw-form button[type=button] { margin-top: 12px; }
  .dpw-form button.dpw-signin { display: block; background: #1f5fa8; color: #fff; border-color: #1f5fa8; padding: 6px 16px; }
  /* The file list, the document and the comments side by side. The panels
     stay in view under the bar while the document scrolls. */
  .dpw-layout { display: flex; align-items: flex-start; }
  .dpw-layout > .dpw-doc { flex: 1 1 auto; min-width: 0; }
  .dpw-side, .dpw-review {
    position: sticky; top: var(--dpw-bar, 45px); height: calc(100vh - var(--dpw-bar, 45px)); flex: none;
    box-sizing: border-box; display: flex; flex-direction: column; background: #fbfbfc; color: #1c1f24;
    font: 13px/1.5 system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
  }
  .dpw-side[hidden], .dpw-review[hidden] { display: none; }
  .dpw-side { border-right: 1px solid #c8ccd2; max-width: 60vw; }
  .dpw-review { border-left: 1px solid #c8ccd2; max-width: 60vw; overflow: auto; padding: 8px 12px 24px; }
  .dpw-side-head { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px 0 12px; font-weight: 600; }
  .dpw-side-close, .dpw-side-toggle { font: inherit; border: 1px solid transparent; background: none; cursor: pointer;
    border-radius: 4px; padding: 0 6px; color: #5a6270; }
  .dpw-side-close:hover { border-color: #c8ccd2; background: #fff; }
  .dpw-bar .dpw-side-toggle { padding: 1px 8px; border-color: #c8ccd2; background: #fff; color: #1c1f24; }
  .dpw-bar button[aria-pressed="true"] { background: #e3edf9; border-color: #1f5fa8; color: #1f5fa8; }
  .dpw-resize { position: absolute; top: 0; bottom: 0; width: 7px; cursor: col-resize; z-index: 3; }
  .dpw-resize-right { right: -4px; }
  /* The comments' edge stands beside them, in view as they are, and does not scroll with them. */
  .dpw-resize-left { position: sticky; top: var(--dpw-bar, 45px); bottom: auto; height: calc(100vh - var(--dpw-bar, 45px)); flex: none; margin: 0 -3px 0 -4px; }
  .dpw-resize-left:has(+ .dpw-review[hidden]) { display: none; }
  .dpw-resize:hover { background: rgba(31, 95, 168, .25); }
  body.dpw-resizing { cursor: col-resize; user-select: none; }
  /* The tree of files: folders that open and close, and a filter. */
  .dpw-tree { display: flex; flex-direction: column; min-height: 0; flex: 1; }
  .dpw-tree-tools { display: flex; gap: 4px; padding: 6px 8px; }
  .dpw-tree-filter { flex: 1; min-width: 0; font: inherit; padding: 3px 6px; border: 1px solid #c8ccd2; border-radius: 4px; background: #fff; color: inherit; }
  .dpw-tree-all { font: inherit; border: 1px solid #c8ccd2; background: #fff; color: #5a6270; border-radius: 4px; cursor: pointer; padding: 0 6px; }
  .dpw-tree-list { overflow: auto; flex: 1; padding: 0 6px 16px 4px; }
  .dpw-tree ul { list-style: none; margin: 0; padding-left: 14px; }
  .dpw-tree-list > ul { padding-left: 2px; }
  .dpw-tree-toggle { font: inherit; border: 0; background: none; cursor: pointer; padding: 1px 4px; color: inherit;
    text-align: left; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-radius: 3px; }
  .dpw-tree-toggle:hover, .dpw-tree-file a:hover { background: #eef0f3; }
  .dpw-tree-toggle::before { content: '▸'; display: inline-block; width: 1.1em; color: #5a6270; }
  .dpw-tree-folder[aria-expanded="true"] > .dpw-tree-toggle::before { content: '▾'; }
  /* The folder's icon, closed or open as the folder is. */
  .dpw-tree-icon { display: inline-block; width: 16px; height: 16px; margin-right: 4px; vertical-align: -3px;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M1.5 3.5h4.2l1.5 1.5h7.3v8.5h-13z' fill='%23dcb67a' stroke='%23b08a4a'/%3E%3C/svg%3E") center / 16px no-repeat; }
  .dpw-tree-folder[aria-expanded="true"] > .dpw-tree-toggle > .dpw-tree-icon { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M1.5 3.5h4.2l1.5 1.5h6.3v2' fill='none' stroke='%23b08a4a'/%3E%3Cpath d='M1.5 13.5v-10h4.2l1.5 1.5h6.3v2H4z' fill='%23dcb67a' stroke='%23b08a4a'/%3E%3Cpath d='M1.5 13.5L4 7h11l-2.5 6.5z' fill='%23e8c88f' stroke='%23b08a4a' stroke-linejoin='round'/%3E%3C/svg%3E"); }
  .dpw-tree-file a { display: block; padding: 1px 4px 1px calc(4px + 1.1em); color: #1f5fa8; text-decoration: none;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-radius: 3px; }
  /* A document is a page; a drawing is two boxes joined. Lined up with the folders' icons. */
  .dpw-tree-file a::before { content: ''; display: inline-block; width: 16px; height: 16px; margin-right: 4px; vertical-align: -3px;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 1.5h6l3 3v10h-9z' fill='%23fff' stroke='%234a72a8'/%3E%3Cpath d='M9.5 1.5v3h3' fill='%23dbe6f4' stroke='%234a72a8' stroke-linejoin='round'/%3E%3Cpath d='M5.5 7.5h5M5.5 9.5h5M5.5 11.5h3.5' stroke='%231f5fa8' stroke-linecap='round'/%3E%3C/svg%3E") center / 16px no-repeat; }
  .dpw-tree-file[data-kind="drawing"] a::before { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M5 5.5v3.5h6v1.5' fill='none' stroke='%233f7a35'/%3E%3Crect x='1.5' y='1.5' width='7' height='4' rx='1' fill='%23e3f0dc' stroke='%233f7a35'/%3E%3Crect x='7.5' y='10.5' width='7' height='4' rx='1' fill='%23e3f0dc' stroke='%233f7a35'/%3E%3C/svg%3E"); }
  .dpw-tree-current > a { background: #dde9f7; font-weight: 600; }
  .dpw-tree-none { color: #5a6270; padding: 0 8px; }
  .dpw-folder .dpw-tree { margin-top: 1em; }
  .dpw-folder .dpw-tree-tools { padding: 0 0 8px; max-width: 28em; }
  .dpw-folder .dpw-tree-list { overflow: visible; padding: 0; font-size: 14px; }
  /* A document of several sheets, a sheet at a time. */
  /* At the foot of the window, as the sheet tabs are in VS Code and in Excel, and
     there however short the sheet: a tabbed document fills the window's height
     and the tabs take what is left over (margin-top: auto), so they never move.
     The bar spans the document's pane; the sheets keep the column's width. */
  .dpw-layout > .dpw-doc.dpw-tabbed, #dpw-doc.dpw-tabbed { max-width: none; margin: 0; padding: 2em 0 0;
    display: flex; flex-direction: column; min-height: calc(100vh - var(--dpw-bar, 45px)); box-sizing: border-box; }
  .dpw-doc.dpw-tabbed > :not(.dpw-tabs) { box-sizing: border-box; width: min(48em, calc(100% - 32px)); margin-left: auto; margin-right: auto; }
  /* Full width: the sheets too, not only the pane they are in. */
  body.dpw-full .dpw-doc.dpw-tabbed > :not(.dpw-tabs) { width: calc(100% - 48px); }
  .dpw-tabs { position: sticky; bottom: 0; z-index: 5; display: flex; align-items: stretch; gap: 2px; overflow-x: auto;
    margin-top: auto; padding: 0 .5em; background: #e9ebef; border-top: 1px solid #c8ccd2;
    font: 13px/1.4 system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif; }
  .dpw-tab { font: inherit; flex: none; max-width: 16em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    border: 0; border-bottom: 2px solid transparent; background: transparent; color: #3a4048;
    padding: .55em .9em; cursor: pointer; }
  .dpw-tab:hover { background: #dfe2e7; }
  .dpw-tab[aria-selected="true"] { background: #fff; color: #1c1f24; font-weight: 600; border-bottom-color: #1f5fa8; }
  /* Comments: the panel, the marks on the page, and the card under the pointer. */
  .dpw-review h2 { font-size: 15px; margin: 4px 0; }
  .dpw-review h3 { font-size: 13px; margin: 1.2em 0 .3em; }
  .dpw-review textarea, .dpw-review input { font: inherit; width: 100%; box-sizing: border-box; border: 1px solid #c8ccd2;
    border-radius: 4px; padding: 4px 6px; background: #fff; color: inherit; }
  .dpw-review textarea { margin-top: 6px; resize: vertical; }
  .dpw-review button { font: inherit; padding: 2px 10px; border: 1px solid #c8ccd2; border-radius: 4px; background: #fff; color: #1c1f24; cursor: pointer; }
  .dpw-review button.dpw-primary { background: #1f5fa8; color: #fff; border-color: #1f5fa8; }
  .dpw-review-form { border: 1px solid #1f5fa8; border-radius: 6px; padding: 8px; margin-top: 10px; background: #fff; }
  .dpw-review-entry { border: 1px solid #e2e4e8; border-radius: 6px; padding: 6px 8px; margin: 6px 0; background: #fff; cursor: pointer; }
  .dpw-review-entry[data-status="resolved"], .dpw-review-entry[data-status="wontfix"] { opacity: .65; }
  .dpw-review-quote { margin: 0 0 4px; padding: 1px 6px; border-left: 3px solid #e0a800; color: #5a6270; font-size: 12px; overflow-wrap: anywhere; }
  .dpw-review-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 6px; }
  .dpw-review-tags, .dp-review-tags { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin: 4px 0; }
  .dpw-review .dpw-review-tag { padding: 0 8px; border-radius: 10px; font-size: 12px; }
  .dpw-review .dpw-review-tag[aria-pressed="true"] { background: #1f5fa8; color: #fff; border-color: #1f5fa8; }
  .dpw-review .dpw-review-tag-input { flex: 1; min-width: 8em; width: auto; padding: 1px 6px; font-size: 12px; }
  .dp-review-tag { font-size: 11px; padding: 0 7px; border-radius: 9px; background: #e3edf9; color: #1f5fa8; }
  .dp-review-tag-key { opacity: .7; }
  .dpw-review-float { position: fixed; z-index: 70; font: 12px system-ui, sans-serif; padding: 4px 12px; background: #1f5fa8;
    color: #fff; border: 0; border-radius: 14px; box-shadow: 0 2px 8px rgba(0, 0, 0, .25); cursor: pointer; }
  .dpw-review-float[hidden] { display: none; }
  mark.dp-review-mark { background: rgba(255, 196, 0, .32); color: inherit; border-bottom: 2px solid #e0a800; padding: 0; cursor: help; }
  mark.dp-review-mark[data-review-state="changed"] { background: rgba(255, 196, 0, .16); border-bottom-style: dashed; }
  mark.dp-review-mark.dp-review-lit { background: rgba(255, 196, 0, .62); }
  .dp-review-block { outline: 2px solid rgba(224, 168, 0, .8); outline-offset: 3px; cursor: help; }
  .dp-review-block.dp-review-lit { outline-color: #c27c00; outline-width: 3px; }
  .dp-diagram .dp-review-node > rect, .dp-diagram .dp-review-node > ellipse,
  .dp-diagram .dp-review-node > polygon, .dp-diagram .dp-review-node > path { stroke: #e0a800; stroke-width: 2.5px; }
  .dp-diagram .dp-review-node.dp-review-lit > * { stroke: #c27c00; stroke-width: 3.5px; }
  .dp-review-card { position: fixed; z-index: 60; max-width: 360px; box-sizing: border-box; background: #fff; color: #1f2329;
    border: 1px solid #d3d7dd; border-radius: 6px; box-shadow: 0 6px 20px rgba(0, 0, 0, .18); padding: 8px 10px;
    font: 12px/1.5 system-ui, sans-serif; pointer-events: none; }
  .dp-review-item + .dp-review-item { border-top: 1px solid #eceef1; margin-top: 6px; padding-top: 6px; }
  .dp-review-head { color: #6b7280; margin-bottom: 2px; }
  .dp-review-body { white-space: pre-wrap; overflow-wrap: anywhere; }
  .dp-review-changed { color: #8a5a00; margin-top: 4px; }
  .dp-review-reply { margin-top: 4px; padding-left: 8px; border-left: 3px solid #c3d3e6; color: #3a4048; white-space: pre-wrap; }
  /* Editing: the presenter's screen takes the whole place beside the file list. */
  /* The page itself does not scroll: the bar, the status and the notes take
     what they need, and the screen the rest, so its sheet tabs stay at the
     foot of the window whatever is shown above it. */
  body.dpw-editing { height: 100vh; height: 100dvh; display: flex; flex-direction: column; overflow: hidden; }
  body.dpw-editing > .dpw-bar, body.dpw-editing > .dpw-status, body.dpw-editing > .dpw-notes { flex: none; }
  body.dpw-editing > .dpw-layout { flex: 1 1 auto; min-height: 0; align-items: stretch; }
  body.dpw-editing .dpw-side { position: relative; top: 0; height: auto; }
  body.dpw-editing .dpw-layout > .dpw-doc { max-width: none; margin: 0; padding: 0;
    display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
  .dpw-editor { flex: 1 1 0; min-height: 0; position: relative; }
  /* The column a read document is set in is not the editor's: it takes the
     whole width, and shows the paper in it itself. */
  body.dpw-editing .dpw-doc.dpw-tabbed > .dpw-editor { width: auto; margin: 0; }
  .dpw-bar .dpw-edit-start, .dpw-bar .dpw-edit-save:not(:disabled) { background: #1f5fa8; color: #fff; border-color: #1f5fa8; }
  .dpw-edit-state { font-size: 12px; color: #5a6270; }
  .dpw-edit-state[data-dirty="true"] { color: #8a5a00; font-weight: 600; }
  .dpw-notes > button { margin: 8px 16px; font: 13px system-ui, sans-serif; padding: 4px 12px; cursor: pointer;
    border: 1px solid #c8ccd2; border-radius: 4px; background: #fff; color: #1c1f24; }
  /* On a phone the panels lie over the document instead of beside it. */
  @media (max-width: 700px) {
    .dpw-side, .dpw-review { position: fixed; z-index: 30; left: 0; width: 85vw !important; box-shadow: 0 0 24px rgba(0, 0, 0, .25); }
    .dpw-review { left: auto; right: 0; }
    .dpw-resize { display: none; }
  }
  /* The preview build says so, in a corner nothing else uses. */
  body[data-channel="preview"]::after {
    content: "プレビュー版 / Preview"; position: fixed; left: 8px; bottom: 8px; z-index: 50;
    padding: 2px 8px; border-radius: 3px; background: #b4561f; color: #fff;
    font: 12px system-ui, sans-serif; pointer-events: none; opacity: .9;
  }
  @media print {
    body[data-channel="preview"]::after { display: none; }
    .dpw-bar, .dpw-status, .dpw-notes, .dpw-side, .dpw-review, .dpw-resize, .dpw-tabs, .dpw-review-float { display: none; }
    section.dp-sheet[hidden], section.dp-front[hidden] { display: block !important; }
  }
</style>
</head><body${CHANNEL === 'preview' ? ' data-channel="preview"' : ''}>
<script type="module" src="viewer.js"></script>
</body></html>
`;
writeFileSync(`${OUT}/view.html`, page);
writeFileSync(`${OUT}/index.html`, page);
// What viewer.config.json may say, to copy and fill in: the hosts readers may
// sign in to instead of pasting a token (packages/app-web/src/signin.ts).
writeFileSync(`${OUT}/viewer.config.example.json`, `${JSON.stringify({
  signIn: [
    { origin: 'https://gitlab.com', type: 'gitlab', clientId: '<Application ID>' },
    { origin: 'https://codeberg.org', type: 'gitea', clientId: '<Client ID>' },
    { origin: 'https://dev.azure.com/<organization>', type: 'azure', clientId: '<Application (client) ID>', tenant: '<Directory (tenant) ID>' },
  ],
}, null, 2)}\n`);
// Keep Pages from running Jekyll over the output.
writeFileSync(`${OUT}/.nojekyll`, '');

const size = file => `${(readFileSync(`${OUT}/${file}`).length / 1024).toFixed(0)} KB`;
// What a page loads before anything is asked of it: viewer.js and what it imports itself.
const upFront = ['viewer.js', ...[...readFileSync(`${OUT}/viewer.js`, 'utf8').matchAll(/from\s*"\.\/(chunks\/[^"]+)"/g)].map(m => m[1])];
const bytes = files => files.reduce((sum, file) => sum + statSync(`${OUT}/${file}`).size, 0);
const kb = n => `${(n / 1024).toFixed(0)} KB`;
console.log(`${OUT}/ を生成: view.html / index.html ＋ 最初に読む ${upFront.length} 本（${kb(bytes(upFront))}）`
  + ` ＋ 必要なときに読む ${scripts.length - upFront.length} 本（${kb(bytes(scripts.filter(file => !upFront.includes(file))))}：Mermaid・PDF）`
  + ` ＋ harfbuzz-subset.wasm（${size('harfbuzz-subset.wasm')}）`);
