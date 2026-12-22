// The styles of the editor's page around the document: the bar along the top
// (modes, comment marks, export) and the review panel beside the page.
// Apart from the page so that a check can lay the screen out exactly as VS Code does.

export const PAGE_STYLE = `
  html, body { height: 100%; margin: 0; padding: 0; max-width: none; background: #fff; }
  body { display: flex; flex-direction: column; }
  .dp-main { flex: 1; min-height: 0; display: flex; }
  #editor { flex: 1; min-width: 0; min-height: 0; }
  /* 編集と閲覧（レビュー）。閲覧では本文を選んで指摘を付け、横に一覧を出す。 */
  .dp-modes { display: inline-flex; border: 1px solid #c9ced6; border-radius: 4px; overflow: hidden; }
  .dp-modes button { border: 0 !important; border-radius: 0 !important; }
  .dp-modes button + button { border-left: 1px solid #c9ced6 !important; }
  .dp-modes button[aria-pressed="true"] { background: #1f5fa8 !important; color: #fff !important; }
  .dp-marks { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .dp-marks[hidden] { display: none; }
  .dp-export .dp-panel-toggle[aria-pressed="true"] { background: #eef3fa; border-color: #1f5fa8; color: #1f5fa8; }
  .dp-export .dp-panel-toggle[hidden] { display: none; }
  .dp-bar-gap { flex: 0 0 14px; }
  /* 議事録モード。書き足すボタンは編集中だけ。 */
  .dp-minutes { display: inline-flex; align-items: center; gap: 4px; margin-left: 8px; }
  .dp-minutes[hidden] { display: none; }
  .dp-minutes-badge { padding: 2px 8px; border-radius: 10px; background: #e7f0e3; color: #2f6b1f; font-weight: 600; cursor: default; }
  .dp-minutes[data-reading] button { display: none; }
  .dp-review-panel {
    flex: 0 0 280px; overflow: auto; border-left: 1px solid #e3e6ea; background: #fafbfc;
    font: 12px/1.5 system-ui, sans-serif; color: #1f2329; padding: 8px 10px; box-sizing: border-box;
  }
  .dp-review-panel { position: relative; }
  .dp-review-panel[hidden] { display: none; }
  /* The list's left edge, dragged to make it wider or narrower: beside the list and over its margin, so it does not scroll with it. */
  .dp-review-resize { flex: 0 0 6px; margin-right: -6px; position: relative; cursor: col-resize; z-index: 2; touch-action: none; }
  .dp-review-resize[hidden] { display: none; }
  .dp-review-resize:hover, body.dp-resizing .dp-review-resize { background: rgba(31, 95, 168, .25); }
  body.dp-resizing { cursor: col-resize; user-select: none; }
  /* Tags: shown on a comment, chosen on the form and in the list, and a way to narrow the list. */
  .dp-review-tags { display: flex; flex-wrap: wrap; gap: 3px; margin: 2px 0; }
  .dp-review-tag { padding: 0 6px; border-radius: 8px; background: #e8eef7; color: #1f4f8a; font-size: 11px; line-height: 16px; }
  .dp-review-tag-key { opacity: .7; }
  .dp-review-filter { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 8px; }
  .dp-review-filter button, .dp-review-tag-toggle {
    font: inherit; font-size: 11px; padding: 0 8px; line-height: 18px; border-radius: 9px;
    border: 1px solid #c9ced6; background: #fff; color: #3a4048; cursor: pointer;
  }
  .dp-review-filter button[aria-pressed="true"], .dp-review-tag-toggle[aria-pressed="true"] { background: #1f5fa8; border-color: #1f5fa8; color: #fff; }
  .dp-review-tag-row { display: flex; align-items: flex-start; gap: 6px; margin-top: 6px; color: #6b7280; }
  .dp-review-tag-picker { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; flex: 1; }
  .dp-review-form .dp-review-tag-picker { margin-top: 6px; }
  .dp-review-form .dp-review-tag-toggle { padding: 0 8px; border-radius: 9px; }
  .dp-review-tag-new { font: inherit; font-size: 11px; width: 8em; padding: 1px 4px; border: 1px solid #c9ced6; border-radius: 3px; }
  .dp-review-panel h2 { font-size: 13px; margin: 2px 0 8px; display: flex; align-items: center; }
  .dp-review-panel h2 > span { flex: 1; }
  .dp-review-close { font: 16px/1 system-ui, sans-serif; border: 0; background: none; color: #6b7280; cursor: pointer; padding: 0 4px; border-radius: 3px; }
  .dp-review-close:hover { background: #e3e6ea; color: #1f2329; }
  .dp-review-entry { padding: 6px 8px; border: 1px solid #e3e6ea; border-radius: 4px; background: #fff; margin-bottom: 6px; cursor: pointer; }
  .dp-review-entry:hover { border-color: #e0a800; }
  .dp-review-entry .dp-review-head { color: #6b7280; }
  .dp-review-entry .dp-review-note { color: #8a5a00; }
  .dp-review-entry[data-state="lost"] { opacity: .7; cursor: default; }
  .dp-review-controls { margin-top: 6px; padding-top: 6px; border-top: 1px dashed #e3e6ea; cursor: default; }
  .dp-review-status { display: flex; align-items: center; gap: 6px; color: #6b7280; }
  .dp-review-status select { font: inherit; padding: 1px 4px; }
  .dp-review-answer { margin-top: 6px; }
  .dp-review-answer .dp-review-reply { margin-bottom: 4px; padding-left: 8px; border-left: 3px solid #c3d3e6; white-space: pre-wrap; }
  .dp-review-answer textarea { width: 100%; box-sizing: border-box; min-height: 60px; font: inherit; padding: 4px; }
  .dp-review-answer button { font: inherit; padding: 2px 10px; border: 1px solid #c9ced6; border-radius: 3px; background: #fff; cursor: pointer; }
  .dp-review-answer .dp-review-buttons { display: flex; justify-content: flex-end; gap: 6px; margin-top: 4px; }
  .dp-review-confirm { margin-top: 6px; padding: 6px 8px; border: 1px solid #e6b3ae; border-radius: 4px; background: #fdf3f2; }
  .dp-review-confirm-ask { font-weight: 600; color: #1f2329; }
  .dp-review-confirm-detail { margin-top: 2px; color: #6b7280; font-size: 11px; }
  .dp-review-confirm .dp-review-buttons { display: flex; justify-content: flex-end; gap: 6px; margin-top: 6px; }
  .dp-review-confirm button { font: inherit; padding: 2px 10px; border: 1px solid #c9ced6; border-radius: 3px; background: #fff; color: #1f2329; cursor: pointer; }
  .dp-review-confirm .dp-review-confirm-yes { background: #b3261e; border-color: #b3261e; color: #fff; }
  .dp-review-controls .dp-review-delete { margin-top: 6px; background: none; border: none; padding: 0; color: #b3261e; text-decoration: underline; cursor: pointer; font-size: 11px; }
  .dp-review-controls .dp-review-fix { display: block; margin-top: 6px; background: none; border: none; padding: 0; color: inherit; text-decoration: underline; cursor: pointer; font-size: 11px; opacity: .85; }
  .dp-review-no-answer { margin: 4px 0 0; font-size: 11px; color: #b3261e; }
  .dp-review-fixing textarea { width: 100%; box-sizing: border-box; min-height: 4em; margin-top: 6px; font: inherit; }
  .dp-review-answer .dp-review-save { background: #1f5fa8; border-color: #1f5fa8; color: #fff; }
  .dp-review-add {
    position: fixed; z-index: 55; font: 12px system-ui, sans-serif; padding: 4px 10px; cursor: pointer;
    background: #1f5fa8; color: #fff; border: 0; border-radius: 4px; box-shadow: 0 2px 8px rgba(0,0,0,.2);
  }
  .dp-review-form {
    position: fixed; z-index: 56; width: 320px; background: #fff; border: 1px solid #d3d7dd; border-radius: 6px;
    box-shadow: 0 8px 24px rgba(0,0,0,.2); padding: 10px; font: 12px system-ui, sans-serif; box-sizing: border-box;
  }
  .dp-review-form textarea { width: 100%; box-sizing: border-box; min-height: 72px; font: inherit; padding: 6px; border: 1px solid #c9ced6; border-radius: 3px; }
  .dp-review-form .dp-review-on { color: #6b7280; margin-bottom: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dp-review-form .dp-review-buttons { display: flex; justify-content: flex-end; gap: 6px; margin-top: 8px; }
  .dp-review-form button { font: inherit; padding: 3px 12px; border-radius: 4px; border: 1px solid #c9ced6; background: #fff; cursor: pointer; }
  .dp-review-form button[type="submit"] { background: #1f5fa8; border-color: #1f5fa8; color: #fff; }
  @keyframes dp-review-flash { from { background: rgba(255, 196, 0, .9); } }
  .dp-review-flash { animation: dp-review-flash 1.2s ease-out; }
  /* 書き出しのボタン。編集画面の飾りであって、文書には出ない。 */
  .dp-export {
    flex: none; display: flex; align-items: center; gap: 6px; padding: 6px 12px;
    border-bottom: 1px solid #e3e6ea; background: #f7f8fa;
    font: 12px system-ui, sans-serif; color: #3a4048;
  }
  .dp-export-label { margin-right: 2px; }
  .dp-export button {
    font: inherit; padding: 3px 12px; border: 1px solid #c9ced6; border-radius: 4px;
    background: #fff; color: #1c1f24; cursor: pointer;
  }
  .dp-export button:hover:not(:disabled) { background: #eef3fa; border-color: #1f5fa8; }
  .dp-export button:focus-visible { outline: 2px solid #1f5fa8; outline-offset: 1px; }
  .dp-export .dp-scheme, .dp-export .dp-width { white-space: nowrap; }
  .dp-export .dp-width[aria-pressed="true"] { background: #e8f0fb; border-color: #1f5fa8; }
  .dp-export .dp-reload { font-size: 14px; line-height: 1; padding: 2px 7px; margin-right: 6px; }
  .dp-export button:disabled { color: #a7aeb8; cursor: default; }
  /* One line, cut short before any button gives up its room: the bar keeps its height. */
  .dp-export-status {
    margin-left: 8px; color: #5a6270; flex: 0 99999 auto; min-width: 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
`;
