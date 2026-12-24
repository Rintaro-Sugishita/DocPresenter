// The canvas's own chrome. It is not part of a theme: a theme styles the
// drawing, and the drawing must look the same on screen as it does in the
// PDF. Everything here sits over the picture, never in it.

export const DIAGRAM_STYLE = `
/* The canvas: direct manipulation of a diagram. Everything here is editor
   chrome drawn over the real drawing, never part of the output. */
.dp-canvas { font-family: system-ui, sans-serif; font-size: 13px; }
/* A see-through shape — a frame round a screen — is still picked by pressing
   inside it, as it was when it was filled. What lies on it is drawn after it,
   so a press on that still goes to that. */
.dp-canvas-stage .dp-node[style*="--dp-fill:none"] > :not(text) { pointer-events: visible; }
/* Ctrl held while dragging: the copy that will be left follows the pointer,
   drawn faint, and the shapes stay where they are. */
.dp-canvas-ghost { opacity: 0.55; pointer-events: none; }
/* Visible = False: drawn as nothing, as in the document, and not in the way
   of a press either. It keeps its room (an empty row of a stack); picked from
   the source or the item table, only the selection's outline shows where. */
.dp-canvas-stage .dp-unseen { opacity: 0; pointer-events: none; }
/* The notes, hidden all at once; a shape's own tooltip still reads its note. */
.dp-annotations-off .dp-annotation { display: none; }
.dp-canvas-stage .dp-annotation { cursor: move; }
.dp-canvas-stage .dp-annotation-dragging { opacity: .85; }
.dp-canvas-note { background: #fff8d6 !important; border: 1px solid #c9a227 !important; font-size: 12px !important; }
.dp-canvas-stage .dp-unseen * { pointer-events: none !important; }
.dp-canvas-copying, .dp-canvas-copying * { cursor: copy !important; }
.dp-canvas-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-bottom: 0.5em;
}
.dp-canvas-bar button {
  border: 1px solid #d3d7dd; background: #f7f8fa; color: #3a4048; cursor: pointer;
  padding: 0.3em 0.6em; border-radius: 3px; font: inherit; font-size: 12px;
}
.dp-canvas-bar button:hover { background: #eceef1; }
.dp-canvas-bar button:disabled { opacity: 0.4; cursor: default; }
.dp-canvas-where {
  color: #3a4048; font-size: 12px; font-variant-numeric: tabular-nums;
  min-width: 14em; padding: 0.2em 0.4em; background: #f2f3f5; border-radius: 3px;
}
.dp-canvas-name {
  font: inherit; font-size: 12px; font-family: ui-monospace, Consolas, monospace; color: #1c1f24;
  padding: 0.2em 0.4em; border: 1px solid #d3d7dd; border-radius: 3px; background: #fff; min-width: 6em;
}
.dp-canvas-name[hidden] { display: none; }
.dp-canvas-name:focus { outline: none; border-color: #1f5fa8; box-shadow: 0 0 0 2px #cfe0f5; }
.dp-canvas-hint { color: #8b929c; font-size: 11px; margin-left: auto; }
/* The alignment row. It appears with the selection that gives it a meaning. */
.dp-canvas-aligners { display: inline-flex; gap: 1px; align-items: center; }
/* A display rule beats the hidden attribute, so hidden has to be said again. */
.dp-canvas-aligners[hidden] { display: none; }
.dp-canvas-icon {
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid #d3d7dd; background: #f7f8fa; color: #3a4048; cursor: pointer;
  padding: 0.15em 0.25em; border-radius: 3px;
}
.dp-canvas-icon[hidden] { display: none; }
.dp-canvas-icon:hover { background: #eceef1; }
.dp-canvas-icon:disabled { opacity: 0.35; cursor: default; }
/* The look of the picked line. Same row, same buttons; what is on now is
   marked rather than disabled, because it is a state and not a dead end. */
.dp-canvas-liners { display: inline-flex; gap: 1px; align-items: center; }
/* 矢印の 4 つと太さの 3 つは別のことを決めるので、間を空ける。 */
.dp-canvas-liners .dp-canvas-icon:nth-child(5) { margin-left: 7px; }
.dp-canvas-liners[hidden] { display: none; }
.dp-canvas-on { background: #dce6f2; border-color: #9cb4d0; }
.dp-canvas-view { position: relative; }
.dp-canvas-banding .dp-canvas-stage, .dp-canvas-banding .dp-canvas-stage [data-node] { cursor: crosshair; }
.dp-canvas-band-button.dp-canvas-on { background: #1f5fa8; border-color: #1f5fa8; color: #fff; }
.dp-canvas-band-badge {
  position: absolute; top: 8px; left: 8px; z-index: 5; pointer-events: none;
  padding: 3px 10px; border-radius: 12px; font-size: 12px;
  background: #1f5fa8; color: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
}
.dp-canvas-band-badge[hidden] { display: none; }
/* Drawing a line: amber, as the shape it starts from is marked. */
.dp-canvas-connecting .dp-canvas-stage, .dp-canvas-connecting .dp-canvas-stage [data-node] { cursor: crosshair; }
.dp-canvas-connect-button.dp-canvas-on { background: #f59e0b; border-color: #d97706; color: #1c1f24; }
.dp-canvas-connect-badge { background: #f59e0b; color: #1c1f24; }
.dp-canvas-connect-from { fill: rgba(245, 158, 11, 0.12); stroke: #f59e0b; stroke-width: 2.5; pointer-events: none; }
.dp-canvas-connect-to { fill: rgba(31, 95, 168, 0.08); stroke: #1f5fa8; stroke-width: 2; pointer-events: none; }
.dp-canvas-step { cursor: pointer; }
.dp-canvas-step-plate { fill: #f0f2f5; stroke: #b6bcc5; stroke-width: 1; }
.dp-canvas-step:hover .dp-canvas-step-plate { fill: #dce6f2; stroke: #9cb4d0; }
.dp-canvas-step-number { fill: #5b636e; font-size: 11px; pointer-events: none; -webkit-user-select: none; user-select: none; }
.dp-canvas-step.dp-canvas-step-on .dp-canvas-step-plate { fill: #1f5fa8; stroke: #1f5fa8; }
.dp-canvas-step-on .dp-canvas-step-number { fill: #fff; }
.dp-canvas-steps-picked { fill: rgba(31, 95, 168, 0.08); stroke: #1f5fa8; stroke-opacity: 0.5; stroke-dasharray: 4 3; pointer-events: none; }
/* 一覧の行のボタン。行が選ばれているときだけ出る。 */
.dp-canvas-rows { display: inline-flex; gap: 1px; align-items: center; }
/* 深さの 2 つと状態の 2 つは別のことを決めるので、間を空ける。 */
.dp-canvas-rows .dp-canvas-icon:nth-child(3) { margin-left: 7px; }
.dp-canvas-rows .dp-canvas-icon:nth-child(5) { margin-left: 7px; }
.dp-canvas-rows[hidden] { display: none; }
/* 入れ物の中で落とす先。隙間に出る帯と、入れ替える相手への被せ。 */
.dp-canvas-drop { fill: #2f6fb5; opacity: 0.35; }
.dp-canvas-stage { outline: none; position: relative; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
/* The text box sits over the shape being renamed: an IME needs somewhere to
   compose from, the same reason the grid keeps one over the selected cell. */
/* The format bar over a label. The shared rule pins it to the top right of
   whatever it is in; over a drawing it is placed by hand instead. */
.dp-canvas-format { top: auto; right: auto; z-index: 4; }
.dp-canvas-text {
  position: absolute; box-sizing: border-box; font: inherit; font-size: 13px;
  text-align: center; border: 1.5px solid #1f5fa8; border-radius: 2px;
  background: #fff; color: #1c1f24; padding: 0 0.3em; min-width: 4em;
}
/* A label of several lines: as tall as the shape, the lines in the middle of it. */
.dp-canvas-text-lines { resize: none; overflow: auto; line-height: 1.35; padding: 0.3em; white-space: pre-wrap; }
/* 行の文字は左から始まるので、行の入力欄だけは中央寄せをやめる。 */
.dp-canvas-row-text { text-align: left; min-width: 2em; }
.dp-canvas-stage:focus-visible { box-shadow: 0 0 0 2px #cfe0f5; }
.dp-canvas-stage [data-node] { cursor: move; }
.dp-canvas-cell { fill: rgba(31, 95, 168, 0.08); stroke: #1f5fa8; stroke-dasharray: 5 3; stroke-width: 1.5; pointer-events: none; }
/* A group a swim made to put shapes side by side has no frame; pointed at, it
   shows where it is, faintly. */
.dp-group-bare:hover > rect.dp-hit { stroke: #b6bcc5 !important; stroke-opacity: 0.8; stroke-dasharray: 3 3 !important; }
.dp-canvas-outline {
  fill: rgba(31, 95, 168, 0.12); stroke: #1f5fa8; stroke-width: 1.5; pointer-events: none;
}
/* A locked shape: picked, but with no handles and a dashed outline. */
.dp-canvas-outline.dp-canvas-locked { stroke-dasharray: 4 3; fill: rgba(120, 120, 120, 0.10); stroke: #6b7280; }
.dp-canvas-handle { fill: #fff; stroke: #1f5fa8; stroke-width: 1.5; cursor: nwse-resize; }
.dp-canvas-handle-ne, .dp-canvas-handle-sw { cursor: nesw-resize; }
.dp-canvas-handle-n, .dp-canvas-handle-s { cursor: ns-resize; }
.dp-canvas-handle-e, .dp-canvas-handle-w { cursor: ew-resize; }
/* The edge between a form's labels and its inputs. */
.dp-canvas-column { fill: #1f5fa8; fill-opacity: .35; cursor: col-resize; }
.dp-canvas-column:hover { fill-opacity: .7; }
/* The picked row of a tree, a list or a menu. An outline and no fill: the row
   is still part of the picture, and the words under it have to stay readable. */
.dp-canvas-row {
  fill: none; stroke: #1f5fa8; stroke-width: 1.4; stroke-dasharray: 4 2;
  pointer-events: none;
}
/* Pink and dashed, so a guide never reads as part of the drawing. */
.dp-canvas-guide { stroke: #e0439b; stroke-width: 1; stroke-dasharray: 3 3; pointer-events: none; }
.dp-canvas-gap { fill: none; stroke: #e0439b; stroke-width: 1.4; pointer-events: none; }
/* What is fixed by hand, while it is asked for: teal for a place, purple for
   a size, grey for a lock, each with its word. */
.dp-canvas-fixed { fill: none; stroke-width: 2; pointer-events: none; }
.dp-canvas-fixed-tag { pointer-events: none; }
.dp-canvas-fixed-word { fill: #fff; stroke: none; font-family: system-ui, sans-serif; }
.dp-canvas-fixed.dp-canvas-fixed-place { stroke: #0f766e; }
.dp-canvas-fixed.dp-canvas-fixed-size { stroke: #7c3aed; }
.dp-canvas-fixed.dp-canvas-fixed-locked { stroke: #4b5563; }
.dp-canvas-fixed-place .dp-canvas-fixed-plate { fill: #0f766e; }
.dp-canvas-fixed-size .dp-canvas-fixed-plate { fill: #7c3aed; }
.dp-canvas-fixed-locked .dp-canvas-fixed-plate { fill: #4b5563; }
.dp-canvas-fixed-badge {
  position: absolute; bottom: 14px; left: 8px; z-index: 5; pointer-events: none;
  display: flex; gap: 4px; padding: 3px 6px; border-radius: 4px; font-size: 12px;
  background: #fff; color: #3a4048; border: 1px solid #d3d7dd; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}
.dp-canvas-fixed-badge[hidden] { display: none; }
.dp-canvas-fixed-badge > span { padding: 1px 6px; border-radius: 3px; color: #fff; }
.dp-canvas-fixed-badge > .dp-canvas-fixed-place { background: #0f766e; }
.dp-canvas-fixed-badge > .dp-canvas-fixed-size { background: #7c3aed; }
.dp-canvas-fixed-badge > .dp-canvas-fixed-locked { background: #4b5563; }
/* A drawing made only to be copied: laid out, so its looks can be read, and never seen. */
.dp-canvas-aside { position: absolute; left: -99999px; top: 0; pointer-events: none; }
/* The window a colour is mixed in. The colours themselves are set on the
   elements, so the dark screen leaves them as they are. */
.dp-colour-back { position: fixed; inset: 0; z-index: 30; display: grid; place-items: center; background: rgba(0, 0, 0, 0.18); }
.dp-colour {
  box-sizing: border-box; width: 300px; max-width: 96vw; max-height: 96vh; overflow: auto; padding: 14px;
  background: #fff; color: #1c1f24; border: 1px solid #d3d7dd; border-radius: 6px;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.25); font-family: system-ui, sans-serif; font-size: 12px;
}
.dp-colour-title { font-weight: 600; margin-bottom: 8px; }
.dp-colour-field { position: relative; height: 150px; border-radius: 3px; cursor: crosshair; touch-action: none; }
.dp-colour-field:focus-visible, .dp-colour button:focus-visible, .dp-colour input:focus-visible { outline: 2px solid #1f5fa8; outline-offset: 1px; }
.dp-colour-dot {
  position: absolute; width: 12px; height: 12px; margin: -6px 0 0 -6px; box-sizing: border-box; pointer-events: none;
  border: 2px solid rgba(255, 255, 255, 0.99); border-radius: 50%; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6);
}
.dp-colour-hue { -webkit-appearance: none; appearance: none; display: block; width: 100%; height: 12px; margin: 10px 0; border-radius: 6px; }
.dp-colour-hue::-webkit-slider-thumb {
  -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%; background: transparent;
  border: 3px solid rgba(255, 255, 255, 0.99); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6); cursor: ew-resize;
}
.dp-colour-numbers { display: flex; align-items: flex-end; gap: 6px; }
.dp-colour-sample { width: 32px; height: 26px; border: 1px solid #b6bcc5; border-radius: 3px; box-sizing: border-box; flex: none; }
.dp-colour-number { display: grid; gap: 2px; color: #5b636e; font-size: 11px; }
.dp-colour input:not(.dp-colour-hue) {
  font: inherit; font-size: 12px; box-sizing: border-box; height: 26px; padding: 0 4px;
  border: 1px solid #d3d7dd; border-radius: 3px; background: #fff; color: #1c1f24;
}
.dp-colour-hex { width: 68px; font-family: ui-monospace, Consolas, monospace !important; }
.dp-colour-hex[aria-invalid="true"] { border-color: #b3261e !important; }
.dp-colour-channel { width: 46px; }
.dp-colour-head { margin: 12px 0 4px; color: #5b636e; font-size: 11px; }
.dp-colour-swatches { display: flex; flex-wrap: wrap; gap: 4px; }
.dp-colour-swatch { width: 18px; height: 18px; padding: 0; border: 1px solid #b6bcc5; border-radius: 3px; cursor: pointer; }
.dp-colour-buttons { display: flex; justify-content: flex-end; gap: 6px; margin-top: 14px; }
.dp-colour-buttons button {
  font: inherit; padding: 0.35em 1em; border: 1px solid #d3d7dd; border-radius: 3px; background: #f7f8fa; color: #3a4048; cursor: pointer;
}
.dp-colour-buttons .dp-colour-done { background: #1f5fa8; border-color: #1f5fa8; color: #fff; }
/* The shape or line the caret is in, in the drawing's own file open beside. */
.dp-source-picked { fill: rgba(31, 95, 168, 0.12); stroke: #1f5fa8; stroke-width: 2; pointer-events: none; }
polyline.dp-source-picked { fill: none; stroke-width: 5; stroke-opacity: 0.45; }
.dp-canvas-edge-hover { fill: none; stroke: #1f5fa8; stroke-width: 4; opacity: 0.2; pointer-events: none; }
.dp-canvas-on-line, .dp-canvas-on-line [data-node] { cursor: pointer; }
.dp-canvas-on-picked { cursor: move; }
.dp-canvas-edge-picked {
  fill: none; stroke: #1f5fa8; stroke-width: 2.5; opacity: 0.45; pointer-events: none;
}
.dp-canvas-end { fill: #fff; stroke: #1f5fa8; stroke-width: 1.5; cursor: move; }
/* A corner of a line. Square, so it is not mistaken for an end. */
.dp-canvas-bend { fill: #fff; stroke: #1f5fa8; stroke-width: 1.5; cursor: move; }
/* Where a corner would go. Faint until the pointer is on it: it is an offer,
   not a part of the drawing. */
.dp-canvas-bend-new { fill: #fff; stroke: #1f5fa8; stroke-width: 1.2; opacity: 0.45; cursor: move; }
.dp-canvas-bend-new:hover { opacity: 1; }
.dp-canvas-rubber { stroke: #1f5fa8; stroke-width: 1.5; stroke-dasharray: 4 3; pointer-events: none; }

/* The rubber band: what a press on empty canvas draws to pick several shapes. */
.dp-canvas-band {
  fill: rgba(31, 95, 168, 0.08); stroke: #1f5fa8; stroke-width: 1;
  stroke-dasharray: 3 2; pointer-events: none;
}
/* Connections are re-routed when the shape lands, so they fade while it moves
   rather than trailing behind it. */
.dp-canvas-dragging .dp-edge { opacity: 0.25; }
/* A link that is not drawn (\`~~~\`) is shown faintly here only, so it can be
   picked and deleted. */
.dp-canvas .dp-line-invisible :is(polyline, .dp-edge-line) { stroke-dasharray: 2 4; opacity: 0.4; }
.dp-overlay-editing { outline: none; }
.dp-overlay-editing .dp-callout { cursor: move; }
.dp-overlay-editing .dp-callout.dp-picked { box-shadow: 0 0 0 2px #1f5fa8; }
/* The end of the leader line, so what a callout points at can be moved too. */
.dp-callout-handle {
  position: absolute; transform: translate(-50%, -50%);
  width: 9px; height: 9px; border-radius: 50%;
  background: #fff; border: 1.5px solid #1f5fa8; cursor: move;
}
`;
