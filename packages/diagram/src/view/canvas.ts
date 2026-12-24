// Direct manipulation of a diagram. The drawing on screen is the drawing the
// renderer produces — the editor adds an outline, a handle and the guides, and
// nothing else — so what is dragged is what a reader will see.
//
// A drag is not a new kind of state: it ends as one pin, which is one line of
// the layout section. Automatic layout keeps the rest, which is the whole point
// of the three-layer model: the mouse is for the exceptions.

import { edgeLabelBox, layOutDiagram, type Box } from '../layout.js';
import { containerOf, dropInto, rowRoles } from '../arrange.js';
import type { DiagramFile, Item, Node as DiagramNode, ShapeKind } from '../model.js';
import { drawnRoutes, renderDiagram } from '../draw/render.js';
import { roundedPath } from '../draw/geometry.js';
import { isIconPath, stencilArt, stencilParts } from '../draw/stencil.js';
import {
  askForPicture, canvasNow, carriesPicture, expectPaste, fitPicture, listenOn, pictureIn, readPicture, sizeOfPicture,
  type BroughtPicture, type PicturePlace,
} from './bring-picture.js';
import { DEFAULT_GROUPS, DEFAULT_LIBRARY } from '../default-parts.js';
import { parseDiagram } from '../parse.js';
import { withParts } from '../parts.js';
import {
  applyEdit, attachZoom, BASE_MESSAGES, DEFAULT_LOCALE, described, describeError, enableLongPress,
  type Edit, type Locale, type Phrase,
} from '@docpresenter/base';
import {
  addLane, addToCell, canInsertStepAt, cellOf, insertRow, insertStepIn, insertSteps, isBlankStep, moveToCell, removeRow,
  removeSteps, removeStepIn, stepsEmpty, type CellAt,
} from '../swim-edits.js';
import { hasNotes, noteOf, noteOffsetValue, noteValue } from '../note.js';
import { DIAGRAM_MESSAGES, dgm } from '../messages.js';
import {
  addNode, bendEdge, canUnpin, editBetween, withLibrary, connectNodes, disconnectNodes, groupMembers, groupNodes, groupsToJoin, joinGroup, leaveGroup, parentGroup,
  nextShapeId, pinNode, pinNodes, restack, setDrawingRoute, setLineRoute, setLocked, sizeNode, addZone, nextZoneId, reconnect, removeNodes, setContainerCells, setItems, rowsPart, setStackFlow,
  putIntoContainer, setNodePart, setNodeShape, setNodeStyle, setNodeText, unpinNode,
  connectorOf, CONNECTORS, setConnector, setEdgeLabel, renameNode, moveToOrigin,
  DiagramEditError, type Connector,
} from '../edits.js';
import {
  followLabel, isLeftOut, itemOfShape, itemShapes, linkItemTable, newItemTable, renameItemId, setItemCell, syncItemTable,
} from '../items.js';
import {
  addTableColumn, addTableRow, isEmptyTable, makeTable, removeTableColumn, removeTableRow, renameColumn,
  setColumnPart, setRowRole, setScroll, tableOf, type RowRole,
} from '../table.js';
import { stackNodes } from '../stack-up.js';
import { LEVEL_SIDES, levelOf, levelSideOf } from '../gauge.js';
import { straightenLines } from '../straighten.js';
import { duplicateInSwim, duplicateNodes, type Copied } from '../copy.js';
import { equalSpacing, type Gap } from '../spacing.js';
import { fixedOf } from '../fixed.js';
import { coloursIn, recentColours, rememberColour } from '../colours.js';
import { openColourPicker } from './colour-picker.js';
import { copyDrawing } from './copy-picture.js';
import { checkState, isDisabled, isHidden, setEnabled, setVisible, toggleCheck } from '../states.js';
import {
  addField, addLabel, fieldOf, fieldShapes, formOf, isLabelForm, setLabelColumn, setLabelSide, type AddedField,
} from '../fields.js';
import { isCommit, toggleInline, type CommitKey, type InlineMark } from '@docpresenter/base';
import { createMenu, createToolbar, type MenuItem } from '@docpresenter/base';
import { alignIcon, lineIcon, partIcon, rowIcon, shapeIcon } from './shape-icon.js';
import { isAcross, isListing, rowBoxes, rowTextAt, type Listing } from '../draw/listing.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
/**
 * The row of a listing that was picked, kept per document.
 *
 * Every edit builds the canvas again, and the selection the host remembers is
 * a list of shapes — it has no room for "the third row of the tree". Keeping it
 * here means pressing "add a row" twice adds two rows, which is what anybody
 * pressing it twice meant.
 */
const rowPicks = new WeakMap<Document, { id: string; index: number }>();
/**
 * A shape whose words are to be written as soon as the canvas is back — the
 * label of an input just added. The canvas is built again after every edit,
 * so "and now type its name" has to outlive the one that made it.
 */
const textPicks = new WeakMap<Document, string>();
/** Whether the notes are hidden, kept per document: every edit builds the canvas again. */
const notesHidden = new WeakMap<Document, boolean>();
/** Whether what is fixed by hand is marked, per document: an aid while editing, never part of the drawing. */
const fixedShown = new WeakMap<Document, boolean>();
/**
 * How far the drawing is zoomed, kept per document for the same reason: every
 * edit builds the canvas again, and an edit is no reason to zoom back out.
 * A host that keeps it itself passes `zoom` and `onZoom` instead.
 */
const zoomPicks = new WeakMap<Document, number | undefined>();
/** The room an editor leaves left of a swim, for its steps' numbers. */
const STEP_ROOM = 28;

/** Whether a drag draws a band wherever it starts, per document: it outlives the redraw an edit makes. */
const bandModes = new WeakMap<Document, boolean>();
/**
 * The last thing added, to add again with F4: the same part, the same shape,
 * another row. Kept per document, outside any one canvas — every edit builds
 * the canvas again, and "again" is about the one before.
 */
type Repeat =
  | { readonly kind: 'part'; readonly name: string; readonly labelled: boolean }
  | { readonly kind: 'shape'; readonly shape: ShapeKind; readonly icon?: string | undefined; readonly text?: string | undefined }
  | { readonly kind: 'zone' }
  | { readonly kind: 'tableRow' }
  | { readonly kind: 'tableColumn' }
  | { readonly kind: 'row' };
const repeats = new WeakMap<Document, Repeat>();
/** How a picture is put on the canvas a stage belongs to. */
const pictureTargets = new WeakMap<
  HTMLElement, (path: string, own: { width: number; height: number } | undefined, place: PicturePlace) => void
>();
/** The kinds of item that are inputs, and so come with a label. */
const INPUTS = new Set(['入力', 'input']);
/** A shape that draws itself from rows, and the rows it draws. */
interface Held {
  readonly icon: Listing;
  readonly items: readonly Item[];
  /** A group of radio buttons laid side by side. */
  readonly across: boolean;
}
/** How far a shape's edge may be from another's to be pulled into line. */
const SNAP = 5;
/** What a free coordinate is rounded to, so a diff shows round numbers. */
const GRID = 4;
/** A press this short of a move is a selection, not a drag. */
const THRESHOLD = 3;
/**
 * The same where the layout engine places the shape: a drag there writes a
 * pin, and the shape is no longer placed for the author. A hand that shook on
 * a click must not decide that, so it takes a move nobody makes by accident —
 * and one let go this near to where it began has not moved either.
 */
const UNPINNED_THRESHOLD = 14;
const MIN_SIZE = 16;
/** The connectors by what they look like: the name of each one's words and picture. */
const CONNECTOR_NAMES = {
  '-->': 'arrow-end', '--': 'arrow-none', '<-->': 'arrow-both', '-.->': 'dashed-end', '<-.->': 'dashed-both',
} as const satisfies Record<Connector, string>;

/** An empty cell of a grid. */
const EMPTY = '.';


/**
 * The shapes on offer. Fewer than the notation has: a palette is a set of
 * choices someone has to make every time, and the ones left out (`group`, and
 * the stadium's near-twin) are either not a shape you draw or are one keystroke
 * away in the source.
 */
const PALETTE = [
  'rect',
  'round-rect',
  'stadium',
  'ellipse',
  'diamond',
  'cylinder',
  'note',
  'text',
  // A line on its own. Not a connection: it divides a screen or points at a
  // part of it, and neither of those joins two shapes together.
  'line',
  // The flowchart set. Kept together at the end, after the shapes that get
  // used in any kind of drawing: the ones most flowcharts use here, the rest
  // one step in (MORE_FLOW).
  'parallelogram',
  'manual-input',
  'display',
  'hexagon',
  'loop-start',
  'loop-end',
  'subroutine',
  'document',
  'gauge',
] as const satisfies readonly ShapeKind[];

/** A shape the menus offer: every kind but a group, which is made by grouping. */
type PaletteShape = Exclude<ShapeKind, 'group'>;

/** The rest of the flowchart set (JIS X 0121), offered one step in. */
const MORE_FLOW = [
  'documents',
  'manual',
  'off-page',
  'annotation',
  'parallel',
  'delay',
  'collate',
  'extract',
  'merge',
  'sort',
  'trapezoid',
] as const satisfies readonly ShapeKind[];

export interface CanvasOptions {
  readonly owner: Document;
  readonly file: DiagramFile;
  /** The `.dgm` text. Edits are byte ranges in it. */
  readonly source: string;
  /** The shapes picked, in the order they were picked. */
  readonly selected: readonly string[];
  /** The connection picked, as `from->to`. A line or shapes, never both. */
  readonly selectedEdge: string | undefined;
  /** Runs one edit; the caller re-renders and mounts the canvas again. */
  readonly apply: (
    make: () => Edit, selected: readonly string[], edge?: string | undefined,
  ) => void;
  /** Remembers the selection without writing anything. */
  readonly select: (ids: readonly string[], edge?: string | undefined) => void;
  readonly showSource: () => void;
  /**
   * Opens the drawing's own file in a text editor beside this one. When
   * given, the source button offers it alongside the text shown here.
   */
  readonly openSourceFile?: (() => void) | undefined;
  /**
   * More lines for the menu about the drawing as a whole, from the host —
   * where the screen's item table is shown beside the canvas, say.
   */
  readonly drawingMenu?: (() => readonly MenuItem[]) | undefined;
  readonly close: () => void;
  readonly onError?: (message: string) => void;
  /** Which language the bar, the menus and the hints speak. */
  readonly locale?: Locale | undefined;
  /**
   * The text of the table the drawing's `items` line names, when the host can
   * write to it. An edit to it carries that table's path, as written in the
   * drawing; without it the canvas offers nothing that writes the table.
   */
  readonly itemSource?: string | undefined;
  /**
   * How a screen with no item table gets one: the name it would have (beside
   * the drawing, as its `items` line writes it) and how the host makes the
   * file. `create` returns why it could not, or undefined; a table already
   * there under that name is kept, not written over. Without it the canvas
   * does not offer to make one.
   */
  readonly newItemTable?: {
    readonly path: string;
    readonly create: (text: string) => string | undefined;
  } | undefined;
  /** The zoom to start at (1 is the drawing's own size); undefined fits it to the page. */
  readonly zoom?: number | undefined;
  /** Told when the zoom changes. Without it the canvas keeps the zoom itself, per document. */
  readonly onZoom?: ((scale: number | undefined) => void) | undefined;
  /**
   * Where a picture a shape points at (`icon: ./images/logo.png`) is to be
   * had, as the drawing writes it. Without it, or for a picture it does not
   * know, the picture is drawn as its name.
   */
  readonly picture?: ((path: string) => string | undefined) | undefined;
  /**
   * Asks the author for a picture — a file dialog, say — and answers with its
   * path as the drawing writes it, or undefined when they changed their mind.
   * Without it the canvas does not offer to choose one.
   */
  readonly pickPicture?: (() => Promise<string | undefined>) | undefined;
  /**
   * Writes a picture pasted or dropped on the canvas to a file, and answers
   * with its path as the drawing writes it — `picture` knowing it by then — or
   * undefined when it could not. Without it the canvas takes no pictures.
   */
  readonly createPicture?: ((picture: BroughtPicture) => Promise<string | undefined>) | undefined;
  /**
   * Names a picture of the repository as one of its icons (`.docpresenter/icons.yml`),
   * asking the author which picture and what name; answers with the name.
   * Without it the canvas offers no way to add one.
   */
  readonly registerIcon?: (() => Promise<string | undefined>) | undefined;
  /** Names every picture of a folder as an icon at once, the author choosing which. */
  readonly registerIconFolder?: (() => Promise<void>) | undefined;
  /**
   * Which Enter is done with a label being typed; every other Enter breaks
   * its line. The same setting the document editor follows. Ctrl+Enter when
   * nobody says.
   */
  readonly commitKey?: CommitKey | undefined;
}

export interface Canvas {
  readonly element: HTMLElement;
  /**
   * Takes the keyboard. The caller calls this after putting the element on the
   * page: focusing a node that is not in the document yet does nothing, and a
   * redraw that lost the focus would swallow the next arrow key.
   */
  focus(): void;
}

/**
 * What Ctrl+C took, kept outside any one canvas: the canvas is built again
 * after every edit, and a copy that went with it could never be pasted.
 */
let clipboard: Copied | undefined;
/** How many times the copy has been pasted, so each paste lands a step further on rather than on the last. */
let pastes = 0;
/** How far a paste lands from what was copied. */
const PASTE_STEP = 20;

/** The resize handles: a name, and where each sits as -1, 0 or 1 across and down. */
const HANDLES: readonly (readonly [string, -1 | 0 | 1, -1 | 0 | 1])[] = [
  ['nw', -1, -1], ['n', 0, -1], ['ne', 1, -1], ['e', 1, 0],
  ['se', 1, 1], ['s', 0, 1], ['sw', -1, 1], ['w', -1, 0],
];

/** Which sides a handle moves. A handle with no name is the old corner one. */
function sidesOf(name: string | null | undefined): { across: -1 | 0 | 1; down: -1 | 0 | 1 } {
  const found = HANDLES.find(([one]) => one === name);
  return found ? { across: found[1], down: found[2] } : { across: 1, down: 1 };
}

export function createCanvas(options: CanvasOptions): Canvas {
  const { owner, file, source } = options;
  const locale = options.locale ?? DEFAULT_LOCALE;
  const t = DIAGRAM_MESSAGES.in(locale);
  /** What the bar says when nothing in particular is picked. */
  const HINT = t('diagram.canvas.hint');
  // A swim's steps are numbered down its left (paintSteps), in room the
  // editor leaves there: the file and what is exported have none.
  const laid = layOutDiagram(file, locale, { left: file.grid ? STEP_ROOM : 0 });
  /** The connections as they are drawn: a line to a picture meets the picture, not the box round it and its name. */
  const routes = drawnRoutes(file, laid);
  // A finger has no right button: a long press opens the same menus.
  enableLongPress(owner);
  // The selection is a list rather than one id: grouping and moving several
  // shapes at once both need to know what was picked, in what order.
  let picked = options.selected.filter(id => laid.boxes.has(id));
  const primary = (): string | undefined => picked[picked.length - 1];
  const nameOf = (edge: { from: string; to: string }): string => `${edge.from}->${edge.to}`;
  /** The connection picked, if it is a connection that is picked. */
  let line = routes.some(r => nameOf(r.edge) === options.selectedEdge)
    ? options.selectedEdge : undefined;
  const lineOf = (name: string | undefined) =>
    routes.find(r => nameOf(r.edge) === name);

  /**
   * Which rows a shape holds, if it is a tree, a list, a menu or a group of
   * radio buttons. A shape that only shows one of those pictures offers rows
   * when the drawing's parts have the part drawn with it — its first row
   * writes it as that part — and none otherwise: the format has nowhere else
   * to keep them.
   */
  /**
   * What the rows are called in the menus and on the buttons: a group of
   * radio buttons holds choices, everything else rows.
   */
  const rowWords = (icon: string | undefined) => {
    const choices = icon === 'ui/radios';
    return {
      edit: t(choices ? 'diagram.canvas.editChoiceText' : 'diagram.canvas.editRowText'),
      below: t(choices ? 'diagram.canvas.addChoiceBelow' : 'diagram.canvas.addRowBelow'),
      first: t(choices ? 'diagram.canvas.addFirstChoice' : 'diagram.canvas.addFirstRow'),
      last: t(choices ? 'diagram.canvas.addLastChoice' : 'diagram.canvas.addLastRow'),
      drop: t(choices ? 'diagram.canvas.dropChoice' : 'diagram.canvas.dropRow'),
      hint: t(choices ? 'diagram.canvas.choiceHint' : 'diagram.canvas.rowHint'),
      fresh: t(choices ? 'diagram.new.choice' : 'diagram.new.item'),
    };
  };
  const listingOf = (id: string | undefined): Held | undefined => {
    if (id === undefined || rowsPart(file, id) === undefined) return undefined;
    const node = file.nodes.find(one => one.id === id);
    const icon = file.style.get(id)?.get('icon');
    return node && isListing(icon) ? { icon, items: node.items, across: isAcross(file.style.get(id)) } : undefined;
  };
  /**
   * The row picked before the last edit, if that row is still there. A row
   * that is no longer drawn — the list was shortened, or a branch above it was
   * closed — is not picked either: the buttons would be acting on something
   * nobody can see.
   */
  let row = ((): { id: string; index: number } | undefined => {
    const kept = rowPicks.get(owner);
    const held = listingOf(kept?.id);
    const box = kept && laid.boxes.get(kept.id);
    if (!kept || !held || !box || !picked.includes(kept.id)) return undefined;
    return rowBoxes(held.icon, box, held.items, held.across)[kept.index] ? kept : undefined;
  })();
  /** The listing being worked on, whether or not one of its rows is picked. */
  const listingNow = (): { id: string; held: Held } | undefined => {
    const id = row?.id ?? (picked.length === 1 ? picked[0] : undefined);
    const held = listingOf(id);
    return id !== undefined && held ? { id, held } : undefined;
  };
  const pickRow = (next: { id: string; index: number } | undefined): void => {
    row = next;
    if (next) rowPicks.set(owner, next); else rowPicks.delete(owner);
  };

  // Declared up here because the bar is built before the code below runs, and
  // a `let` reached early is an error rather than an empty box.
  let where: HTMLElement | undefined;
  let naming: HTMLInputElement | undefined;
  /** The line the pointer is near, shown before it is pressed. */
  let hovered: string | undefined;
  let release: HTMLButtonElement | undefined;
  let aligners: HTMLElement | undefined;
  let liners: HTMLElement | undefined;
  let hint: HTMLElement | undefined;
  let spreaders: readonly HTMLButtonElement[] = [];
  let lookButtons: readonly HTMLButtonElement[] = [];
  let rowButtons: readonly HTMLButtonElement[] = [];
  let rows: HTMLElement | undefined;

  const root = element('div', 'dp-canvas');
  const stage = element('div', 'dp-canvas-stage');
  stage.tabIndex = 0;
  const pictureOf = options.picture;
  stage.innerHTML = renderDiagram(file, pictureOf ? path => pictureOf(path) ?? path : undefined, undefined, locale, true, laid);
  const svg = stage.querySelector('svg');
  const bar = createBar();
  // The stage scrolls inside its own frame once it is zoomed past the page,
  // and the zoom buttons sit on the frame's corner, out of the scroll.
  const view = element('div', 'dp-canvas-view');
  const scroller = element('div', 'dp-canvas-scroll');
  scroller.append(stage);
  view.append(scroller);
  // Area selection, said where the drawing is: the button alone is easy to
  // miss once the pointer is over the shapes.
  const bandBadge = element('div', 'dp-canvas-band-badge');
  bandBadge.textContent = t('diagram.canvas.bandModeOn');
  view.append(bandBadge);
  const connectBadge = element('div', 'dp-canvas-band-badge dp-canvas-connect-badge');
  connectBadge.hidden = true;
  view.append(connectBadge);
  const fixedBadge = element('div', 'dp-canvas-fixed-badge');
  fixedBadge.hidden = true;
  view.append(fixedBadge);
  root.append(bar, view);
  showBandMode();
  showFixed();

  /** Shows whether the fixed shapes are marked: the button pressed, and what the marks mean with how many there are. */
  function showFixed(): void {
    const on = fixedShown.get(owner) === true;
    const button = root.querySelector('.dp-canvas-fixed-button');
    button?.classList.toggle('dp-canvas-on', on);
    button?.setAttribute('aria-pressed', String(on));
    fixedBadge.hidden = !on;
    if (!on) return;
    const all = [...laid.boxes.keys()].map(id => fixedOf(file, id)).filter(one => one !== undefined);
    const kinds = (['place', 'size', 'locked'] as const).filter(kind => all.some(one => one[kind]));
    fixedBadge.replaceChildren(...kinds.map(kind => {
      const one = element('span', `dp-canvas-fixed-${kind}`);
      one.textContent = t(`diagram.canvas.fixed.${kind}Count`, { count: all.filter(fixed => fixed[kind]).length });
      return one;
    }));
    if (kinds.length === 0) fixedBadge.textContent = t('diagram.canvas.fixed.none');
  }

  function toggleFixed(): void {
    fixedShown.set(owner, fixedShown.get(owner) !== true);
    showFixed();
    paint();
  }

  /** Shows whether area selection is on: the button pressed, a badge, a crosshair. */
  function showBandMode(): void {
    const on = bandModes.get(owner) === true;
    root.classList.toggle('dp-canvas-banding', on);
    bandBadge.hidden = !on;
    root.querySelector('.dp-canvas-band-button')?.classList.toggle('dp-canvas-on', on);
    root.querySelector('.dp-canvas-band-button')?.setAttribute('aria-pressed', String(on));
  }

  function element(tag: string, className: string): HTMLElement {
    const node = owner.createElement(tag);
    node.className = className;
    return node;
  }

  function shape(tag: string, className: string): SVGElement {
    const node = owner.createElementNS(SVG_NS, tag) as SVGElement;
    node.setAttribute('class', className);
    return node;
  }

  if (!svg) return { element: root, focus: () => stage.focus({ preventScroll: true }) };
  // A local the narrowing survives into: the handlers below are declarations,
  // and a declaration's body does not inherit the check above.
  const drawing = svg;

  // The handles live inside the SVG, so they are in the drawing's own
  // coordinates and scale with it. Nothing here is ever written to a file.
  const overlay = shape('g', 'dp-canvas-overlay');
  drawing.append(overlay);

  // A drag moves shapes here, so only Space with a drag, or the middle
  // button, pans. The handles are drawn to a size on screen, so a new zoom
  // draws them again.
  attachZoom(view, scroller, () => drawing, {
    locale,
    initial: options.onZoom ? options.zoom : (options.zoom ?? zoomPicks.get(owner)),
    onChange: next => {
      if (options.onZoom) options.onZoom(next); else zoomPicks.set(owner, next);
      paint();
    },
  });

  /**
   * The steps of a swim picked from the numbers down its left: rows `from` to
   * `to`, and the one the pick began at, which Shift and a drag reach from.
   */
  let stepPick: { anchor: number; from: number; to: number } | undefined;
  /** Whether a press on a step's number is being dragged down or up the numbers. */
  let stepping = false;

  /**
   * A swim's steps numbered down its left, on the edge of the first lane: the
   * editor's alone, never the file's. A number is pressed to pick its step,
   * dragged or Shift-pressed to pick several; the steps picked are washed
   * across the lanes.
   */
  function paintSteps(): void {
    const cells = laid.cells;
    if (!cells || cells.rows.length === 0) return;
    const left = cells.columns[0]?.start ?? 0;
    const right = cells.columns[cells.columns.length - 1]?.end ?? left;
    if (stepPick) {
      const top = cells.rows[stepPick.from]?.start;
      const bottom = cells.rows[stepPick.to]?.end;
      if (top !== undefined && bottom !== undefined) {
        const wash = shape('rect', 'dp-canvas-steps-picked');
        place(wash, { x: left, y: top, width: right - left, height: bottom - top, z: 0, lines: [] });
        overlay.append(wash);
      }
    }
    // In the room left for them, clear of anything drawn: a line round the
    // lanes runs left of them too.
    const x = 10;
    cells.rows.forEach((row, r) => {
      const on = stepPick !== undefined && r >= stepPick.from && r <= stepPick.to;
      const tab = shape('g', on ? 'dp-canvas-step dp-canvas-step-on' : 'dp-canvas-step');
      tab.setAttribute('data-step', String(r));
      const height = Math.max(12, Math.min(20, row.end - row.start - 4));
      const middle = (row.start + row.end) / 2;
      const plate = shape('rect', 'dp-canvas-step-plate');
      plate.setAttribute('x', String(x));
      plate.setAttribute('y', String(middle - height / 2));
      plate.setAttribute('width', '24');
      plate.setAttribute('height', String(height));
      plate.setAttribute('rx', '4');
      const number = shape('text', 'dp-canvas-step-number');
      number.setAttribute('x', String(x + 12));
      number.setAttribute('y', String(middle));
      number.setAttribute('text-anchor', 'middle');
      number.setAttribute('dominant-baseline', 'central');
      number.textContent = String(r + 1);
      const title = shape('title', 'dp-canvas-step-title');
      title.textContent = t('diagram.canvas.stepTitle', { n: r + 1 });
      tab.append(title, plate, number);
      overlay.append(tab);
    });
  }

  /** The row of a swim a height on the drawing is in, the first or last for one above or below them all. */
  function rowAtY(y: number): number | undefined {
    const rows = laid.cells?.rows;
    if (!rows || rows.length === 0) return undefined;
    if (y < rows[0]!.start) return 0;
    const found = rows.findIndex(one => y >= one.start && y < one.end);
    return found >= 0 ? found : rows.length - 1;
  }

  /** Picks the steps from the one the pick began at to `row`. */
  function reachStep(anchor: number, row: number): void {
    stepPick = { anchor, from: Math.min(anchor, row), to: Math.max(anchor, row) };
    paint();
  }

  /** Screen pixels per drawing unit: the SVG may be shown smaller than it is. */
  function scale(): number {
    const width = drawing.getBoundingClientRect().width;
    return width > 0 && laid.width > 0 ? width / laid.width : 1;
  }

  const boxOf = (id: string | undefined): Box | undefined =>
    id === undefined ? undefined : laid.boxes.get(id);

  // --- 選択と目印 --------------------------------------------------------

  interface Preview {
    readonly box: Box;
    readonly guides: readonly { readonly axis: 'x' | 'y'; readonly at: number }[];
    /** Gaps between shapes that are now the same, each drawn at `at` across its axis. */
    readonly gaps?: readonly (Gap & { readonly axis: 'x' | 'y'; readonly at: number })[];
  }
  /** Where the last right click landed, on screen: the cell a swim's menu acts on. */
  let menuPoint: { x: number; y: number } | undefined;
  let preview: Preview | undefined;

  function paint(): void {
    overlay.replaceChildren();
    paintSteps();
    if (fixedShown.get(owner) === true) paintFixed();

    if (band) {
      const rect = shape('rect', 'dp-canvas-band');
      place(rect, bandBox());
      overlay.append(rect);
    }

    const near = lineOf(hovered);
    if (near) {
      const mark = shape('polyline', 'dp-canvas-edge-hover');
      mark.setAttribute('points', points(near.points));
      overlay.append(mark);
    }

    const chosen = lineOf(line);
    if (chosen) {
      const path = livePath(chosen.points);
      const mark = shape('polyline', 'dp-canvas-edge-picked');
      mark.setAttribute('points', points(path));
      overlay.append(mark);

      // A hollow circle in the middle of every segment. Dragging the line
      // anywhere bends it, but nothing on screen said so; a handle does.
      for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i]!;
        const b = path[i + 1]!;
        if (Math.hypot(b.x - a.x, b.y - a.y) < 40 / scale()) continue;
        const spot = shape('circle', 'dp-canvas-bend-new');
        spot.setAttribute('cx', String((a.x + b.x) / 2));
        spot.setAttribute('cy', String((a.y + b.y) / 2));
        spot.setAttribute('r', String(4.5 / scale()));
        spot.setAttribute('data-segment', String(i));
        overlay.append(spot);
      }

      // A square for every corner the line turns through: drag one to move it,
      // drop it back on the straight line to take it out.
      for (let i = 1; i + 1 < path.length; i++) {
        const corner = path[i]!;
        const size = 7 / scale();
        const handle = shape('rect', 'dp-canvas-bend');
        handle.setAttribute('x', String(corner.x - size / 2));
        handle.setAttribute('y', String(corner.y - size / 2));
        handle.setAttribute('width', String(size));
        handle.setAttribute('height', String(size));
        handle.setAttribute('data-bend', String(i - 1));
        overlay.append(handle);
      }
      // The two ends are draggable: that is how a line is re-attached.
      const ends = [path[0], path[path.length - 1]];
      ends.forEach((at, index) => {
        if (!at) return;
        const end = shape('circle', 'dp-canvas-end');
        end.setAttribute('cx', String(reaching && index === (reaching.end === 'from' ? 0 : 1)
          ? reaching.at.x : at.x));
        end.setAttribute('cy', String(reaching && index === (reaching.end === 'from' ? 0 : 1)
          ? reaching.at.y : at.y));
        end.setAttribute('r', String(5 / scale()));
        end.setAttribute('data-end', index === 0 ? 'from' : 'to');
        overlay.append(end);
      });
      if (reaching) {
        const rubber = shape('line', 'dp-canvas-rubber');
        const fixed = reaching.end === 'from' ? path[path.length - 1]! : path[0]!;
        rubber.setAttribute('x1', String(fixed.x));
        rubber.setAttribute('y1', String(fixed.y));
        rubber.setAttribute('x2', String(reaching.at.x));
        rubber.setAttribute('y2', String(reaching.at.y));
        overlay.append(rubber);
      }
    }

    // Drawing a line: the shape it starts from, the one it would go to, and
    // the line as it would run to the pointer.
    if (connectOn) {
      const from = boxOf(connecting);
      const to = connectAt ? connectable(connectAt.target, connectAt) : undefined;
      for (const [box, name] of [[from, 'dp-canvas-connect-from'], [boxOf(to), 'dp-canvas-connect-to']] as const) {
        if (!box || (name === 'dp-canvas-connect-to' && to === connecting)) continue;
        const mark = shape('rect', name);
        place(mark, thick(box));
        overlay.append(mark);
      }
      if (from && connectAt && to !== connecting) {
        const rubber = shape('line', 'dp-canvas-rubber');
        rubber.setAttribute('x1', String(from.x + from.width / 2));
        rubber.setAttribute('y1', String(from.y + from.height / 2));
        rubber.setAttribute('x2', String(connectAt.x));
        rubber.setAttribute('y2', String(connectAt.y));
        overlay.append(rubber);
      }
    }

    // In a swim, the cell a dragged shape would land in.
    if (file.grid && drag?.kind === 'move' && drag.moved && drag.id !== '' && !band) {
      const box = laid.boxes.get(drag.id);
      const target = box ? cellAt({ x: box.x + box.width / 2 + drag.by.x, y: box.y + box.height / 2 + drag.by.y }) : undefined;
      const area = target ? cellBox(target) : undefined;
      if (area) {
        const mark = shape('rect', 'dp-canvas-cell');
        place(mark, area);
        overlay.append(mark);
      }
    }

    for (const id of picked) {
      const box = id === (drag?.id || primary()) ? preview?.box ?? boxOf(id) : shifted(id);
      if (!box) continue;
      // Every picked shape is washed over, not merely outlined: with several
      // picked, an outline alone is a thin line among many other thin lines.
      const outline = shape('rect', isLocked(id) ? 'dp-canvas-outline dp-canvas-locked' : 'dp-canvas-outline');
      place(outline, thick(box));
      overlay.append(outline);
    }

    // The handles sit on the shape pressed last, or on the last of the others
    // that can take them. With several picked in a free drawing, pulling one
    // pulls every unlocked one by as much; a locked shape has none.
    const handled = handleOwner();
    const box = preview?.box ?? boxOf(handled);
    if (box && handled !== undefined) {
      // The handle is drawn at a fixed size on screen, so it stays grabbable on
      // a drawing the pane had to shrink.
      // One on every corner and every side, so a shape can grow towards
      // whichever side has room — not only down and to the right.
      const size = 9 / scale();
      for (const [name, across, down] of HANDLES) {
        const handle = shape('rect', `dp-canvas-handle dp-canvas-handle-${name}`);
        handle.setAttribute('data-handle', name);
        handle.setAttribute('x', String(box.x + (box.width * (across + 1)) / 2 - size / 2));
        handle.setAttribute('y', String(box.y + (box.height * (down + 1)) / 2 - size / 2));
        handle.setAttribute('width', String(size));
        handle.setAttribute('height', String(size));
        overlay.append(handle);
      }
    }

    // The edge between a form's labels and its inputs: drag it for a width,
    // double-click it to fit the longest label.
    const column = labelColumn();
    if (column) {
      const edge = shape('rect', 'dp-canvas-column');
      const size = 6 / scale();
      place(edge, {
        x: (sizing?.at ?? column.edge) - size / 2, y: column.top, width: size, height: column.height,
        z: 0, lines: [],
      } as Box);
      const title = owner.createElementNS(SVG_NS, 'title');
      title.textContent = t('diagram.canvas.labelColumn');
      edge.append(title);
      overlay.append(edge);
    }

    const held = listingOf(row?.id);
    const listBox = boxOf(row?.id);
    if (row && held && listBox) {
      const one = rowBoxes(held.icon, listBox, held.items, held.across)[row.index];
      if (one) {
        const mark = shape('rect', 'dp-canvas-row');
        place(mark, one);
        overlay.append(mark);
      }
    }

    if (dropping) {
      const mark = shape('rect', 'dp-canvas-drop');
      place(mark, dropping.mark);
      overlay.append(mark);
    }

    for (const guide of preview?.guides ?? []) {
      const line = shape('line', 'dp-canvas-guide');
      line.setAttribute('x1', String(guide.axis === 'x' ? guide.at : 0));
      line.setAttribute('x2', String(guide.axis === 'x' ? guide.at : laid.width));
      line.setAttribute('y1', String(guide.axis === 'y' ? guide.at : 0));
      line.setAttribute('y2', String(guide.axis === 'y' ? guide.at : laid.height));
      overlay.append(line);
    }

    // The gaps that are equal: a bar from shape to shape with a tick at each end.
    const tick = 5 / scale();
    for (const { axis, from, to, at } of preview?.gaps ?? []) {
      const mark = shape('path', 'dp-canvas-gap');
      const spot = (along: number, across: number): string => (axis === 'x' ? `${along} ${across}` : `${across} ${along}`);
      mark.setAttribute('d', `M${spot(from, at)} L${spot(to, at)}`
        + ` M${spot(from, at - tick)} L${spot(from, at + tick)} M${spot(to, at - tick)} L${spot(to, at + tick)}`);
      overlay.append(mark);
    }
  }

  /**
   * Marks the shapes an author fixed by hand: an outline, and a tag that says
   * which — place, size, locked — in words, so the colour is not the only sign.
   */
  function paintFixed(): void {
    const unit = 1 / scale();
    for (const [id] of laid.boxes) {
      const fixed = fixedOf(file, id);
      const box = shifted(id);
      if (!fixed || !box) continue;
      const kinds = (['place', 'size', 'locked'] as const).filter(kind => fixed[kind]);
      const mark = shape('rect', `dp-canvas-fixed dp-canvas-fixed-${kinds[0]}`);
      place(mark, thick(box));
      overlay.append(mark);
      let x = box.x;
      for (const kind of kinds) {
        const word = t(`diagram.canvas.fixed.${kind}`);
        // Wide letters are as wide as they are tall; the others about half.
        const width = ([...word].reduce((sum, char) => sum + (char > '\u2e7f' ? 10 : 6), 0) + 8) * unit;
        const tag = shape('g', `dp-canvas-fixed-tag dp-canvas-fixed-${kind}`);
        const plate = shape('rect', 'dp-canvas-fixed-plate');
        place(plate, { x, y: box.y - 15 * unit, width, height: 14 * unit, z: 0, lines: [] });
        plate.setAttribute('rx', String(2 * unit));
        const text = shape('text', 'dp-canvas-fixed-word');
        text.setAttribute('x', String(x + width / 2));
        text.setAttribute('y', String(box.y - 8 * unit));
        text.setAttribute('font-size', String(10 * unit));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dominant-baseline', 'central');
        text.textContent = word;
        tag.append(plate, text);
        overlay.append(tag);
        x += width + 2 * unit;
      }
    }
  }

  /**
   * The picked line as it is right now: the route it was laid out on, with the
   * corner being dragged moved to where the pointer is, or a new corner put in
   * where the line was grabbed.
   */
  function livePath(
    laidPoints: readonly { x: number; y: number }[],
  ): { x: number; y: number }[] {
    const path = laidPoints.map(p => ({ x: p.x, y: p.y }));
    if (!bending) return path;
    const at = { x: bending.at.x, y: bending.at.y };
    if (bending.fresh) path.splice(bending.index + 1, 0, at);
    else path[bending.index + 1] = at;
    return path;
  }

  function points(list: readonly { x: number; y: number }[]): string {
    return list.map(p => `${p.x},${p.y}`).join(' ');
  }

  /**
   * A line of the drawing itself — one that joins nothing — nearest the
   * pointer, if one is near enough. Found by distance for the same reason a
   * connection is, below.
   */
  function ruleAt(at: { x: number; y: number }): { id: string; distance: number } | undefined {
    const near = 6 / scale();
    let best: { id: string; distance: number } | undefined;
    for (const node of file.nodes) {
      if (node.shape !== 'line') continue;
      const box = laid.boxes.get(node.id);
      if (!box) continue;
      const up = file.style.get(node.id)?.get('slope') === 'up';
      const from = { x: box.x, y: up ? box.y + box.height : box.y };
      const to = { x: box.x + box.width, y: up ? box.y : box.y + box.height };
      const distance = toSegment(at, from, to);
      if (distance <= near && (!best || distance < best.distance)) {
        best = { id: node.id, distance };
      }
    }
    return best;
  }

  /**
   * The connection under a point, if one is near enough. Lines are found by
   * distance rather than by a wide invisible shape over them: an invisible
   * shape would have to sit above the drawing, and would then take the presses
   * meant for whatever it crosses.
   *
   * A connection's label is the connection too. It is moved off the line to
   * keep clear of the shapes, so being near the line does not cover it.
   */
  function edgeAt(at: { x: number; y: number }): { name: string; distance: number } | undefined {
    const near = 6 / scale();
    let best: { name: string; distance: number } | undefined;
    for (const route of routes) {
      const plate = edgeLabelBox(route);
      if (plate && at.x >= plate.x && at.x <= plate.x + plate.width && at.y >= plate.y && at.y <= plate.y + plate.height) {
        return { name: nameOf(route.edge), distance: 0 };
      }
    }
    for (const route of routes) {
      for (let i = 0; i + 1 < route.points.length; i++) {
        const distance = toSegment(at, route.points[i]!, route.points[i + 1]!);
        if (distance <= near && (!best || distance < best.distance)) {
          best = { name: nameOf(route.edge), distance };
        }
      }
    }
    return best;
  }

  /**
   * What the pointer means where it is not on a shape: the nearer of the
   * drawing's own lines and the connections. They cross — a line marking a
   * boundary is drawn across the connections that pass through it — so at the
   * crossing the one being pointed at is the one nearer the pointer.
   */
  function nearest(at: { x: number; y: number }): { rule?: string; line?: string } {
    const rule = ruleAt(at);
    const edge = edgeAt(at);
    if (rule && (!edge || rule.distance <= edge.distance)) return { rule: rule.id };
    return edge ? { line: edge.name } : {};
  }

  /**
   * What a press is on: a shape, or the line or rule nearest it. A group's
   * frame lies under the lines that cross it, and a line is one pixel wide:
   * on a frame, a press near a line is on the line, or no line in a group
   * could be picked at all — only by hitting its one pixel.
   */
  function underPointer(event: MouseEvent): { shape?: string; rule?: string; line?: string } {
    const target = event.target as Element | null;
    // A note's balloon is its shape's: pressing it picks the shape.
    const shape = (target?.closest('[data-node]') ?? target?.closest('.dp-annotation'))
      ?.getAttribute(target?.closest('[data-node]') ? 'data-node' : 'data-annotation') ?? undefined;
    const node = shape === undefined ? undefined : file.nodes.find(one => one.id === shape);
    // Inside the box of what is picked, a press on something behind it — the
    // frame of the screen the stack sits on — is a press on what is picked.
    const held = pickedAt(pointOn(event));
    if (held !== undefined && shape !== undefined && shape !== held && pickedHolder(shape) !== held) {
      const nearLine = nearest(pointOn(event));
      return nearLine.line !== undefined ? nearLine : { shape: held };
    }
    if (shape !== undefined && node?.shape !== 'group') return { shape };
    const near = nearest(pointOn(event));
    if (near.line !== undefined || near.rule !== undefined) return near;
    if (shape !== undefined) return { shape };
    // The empty part of a picked container — a stack between its members — is
    // the container: it draws nothing there to be pressed, but it is there.
    return held === undefined ? {} : { shape: held };
  }

  /** The picked shape whose box holds the point, the innermost first. */
  function pickedAt(at: { x: number; y: number }): string | undefined {
    for (const id of [...picked].reverse()) {
      // A locked frame picked behind the others does not take their presses:
      // it cannot be dragged, and what is on it can.
      if (isLocked(id)) continue;
      const box = laid.boxes.get(id);
      if (box && at.x >= box.x && at.x <= box.x + box.width && at.y >= box.y && at.y <= box.y + box.height) return id;
    }
    return undefined;
  }

  /** Which segment of a path a point is nearest to, counted from zero. */
  function segmentAt(path: readonly { x: number; y: number }[], at: { x: number; y: number }): number {
    let best = 0;
    let distance = Infinity;
    for (let i = 0; i + 1 < path.length; i++) {
      const found = toSegment(at, path[i]!, path[i + 1]!);
      if (found < distance) { distance = found; best = i; }
    }
    return best;
  }

  /**
   * Pulls a corner into line with the points on either side of it. A drawing of
   * a system is drawn with right angles; the alternative is a line that misses
   * being square by two pixels, which is worse than no corner at all.
   */
  function square(
    at: { x: number; y: number },
    before: { x: number; y: number }, after: { x: number; y: number },
  ): { x: number; y: number } {
    const near = SNAP;
    const x = Math.abs(at.x - before.x) <= near ? before.x
      : Math.abs(at.x - after.x) <= near ? after.x : round(at.x);
    const y = Math.abs(at.y - before.y) <= near ? before.y
      : Math.abs(at.y - after.y) <= near ? after.y : round(at.y);
    return { x, y };
  }

  /** Distance from a point to a segment. */
  function toSegment(
    p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number },
  ): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
    return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
  }

  /** Where a press landed, in the coordinates the laid-out boxes use. */
  function pointOn(event: MouseEvent): { x: number; y: number } {
    const rect = drawing.getBoundingClientRect();
    const factor = scale();
    return { x: (event.clientX - rect.left) / factor, y: (event.clientY - rect.top) / factor };
  }

  /**
   * A box with enough of it to see. A line's box is flat, and a wash over
   * nothing is a wash nobody sees — so the mark, not the line, is given room.
   */
  function thick(box: Box): Box {
    const least = 5 / scale();
    const grow = (size: number): number => Math.max(size, least);
    return {
      ...box,
      x: box.x - (grow(box.width) - box.width) / 2,
      y: box.y - (grow(box.height) - box.height) / 2,
      width: grow(box.width), height: grow(box.height),
    };
  }

  function place(node: SVGElement, box: Box): void {
    node.setAttribute('x', String(box.x));
    node.setAttribute('y', String(box.y));
    node.setAttribute('width', String(box.width));
    node.setAttribute('height', String(box.height));
  }

  /** Where a shape is being shown while the selection is dragged. */
  function shifted(id: string): Box | undefined {
    const box = boxOf(id);
    if (box && drag?.moved && drag.kind === 'resize' && drag.along?.includes(id)) return resizedAlong(box, drag);
    if (!box || !drag?.moved || !moving.has(id)) return box;
    return { ...box, x: box.x + drag.by.x, y: box.y + drag.by.y };
  }

  /**
   * Another picked shape, resized by as much as the one under the pointer:
   * the same sides pulled the same distance, each from its own corner — as
   * PowerPoint does with several shapes picked.
   */
  function resizedAlong(box: Box, current: Drag): Box {
    const size = current.size;
    if (!size) return box;
    const sides = current.sides ?? { across: 1, down: 1 };
    const width = sides.across === 0 ? box.width : Math.max(MIN_SIZE, round(box.width + size.width - current.box.width));
    const height = sides.down === 0 ? box.height : Math.max(MIN_SIZE, round(box.height + size.height - current.box.height));
    return {
      ...box,
      x: sides.across < 0 ? box.x + box.width - width : box.x,
      y: sides.down < 0 ? box.y + box.height - height : box.y,
      width, height,
    };
  }

  /**
   * Whether the editor leaves a shape where it is: its pin says `lock`, or it
   * is a lane — a band the swim lays out from its lanes and its flow, whose
   * size and place nobody sets by hand.
   */
  function isLocked(id: string): boolean {
    return file.layout.get(id)?.locked === true || file.nodes.some(n => n.id === id && n.lane === true);
  }

  /**
   * The shape the resize handles sit on: the one pressed last when it can be
   * resized, and otherwise — several picked, the last a locked one, a line or
   * a lane — the last picked that can, so that a selection made by dragging
   * round it, in whatever order, still has handles to pull.
   */
  function handleOwner(): string | undefined {
    const last = primary();
    if (last === undefined) return undefined;
    if (picked.length === 1) return isLocked(last) ? undefined : last;
    if (file.mode !== 'free') return undefined;
    const able = resizable();
    return able.includes(last) ? last : able[able.length - 1];
  }

  /** Which picked shapes a resize from the handles changes: the unlocked ones a pin places. */
  function resizable(): string[] {
    const held = containerOf(file);
    return picked.filter(id => !isLocked(id)
      && file.nodes.find(n => n.id === id)?.shape !== 'line'
      && (picked.length === 1 || file.layout.has(id) || !held.has(id)));
  }

  function bandBox(): Box {
    const from = band?.from ?? { x: 0, y: 0 };
    const to = band?.to ?? from;
    return {
      x: Math.min(from.x, to.x), y: Math.min(from.y, to.y),
      width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y),
      z: 0, lines: [],
    };
  }

  function pick(ids: readonly string[]): void {
    if (line === undefined && ids.length === picked.length
      && ids.every((id, i) => picked[i] === id)) return;
    if (row && !ids.includes(row.id)) pickRow(undefined);
    picked = [...ids];
    line = undefined;
    options.select(picked, undefined);
    describe();
    paint();
  }

  /** Picking a line unpicks the shapes: an operation acts on one or the other. */
  function pickLine(name: string | undefined): void {
    line = name;
    picked = [];
    options.select([], name);
    describe();
    paint();
  }

  /** Shift adds to the selection and takes away again, as a list does. */
  function toggle(id: string): void {
    pick(picked.includes(id) ? picked.filter(other => other !== id) : [...picked, id]);
  }

  // --- ドラッグ ----------------------------------------------------------

  interface Drag {
    readonly kind: 'move' | 'resize';
    readonly from: { x: number; y: number };
    readonly pointerId: number;
    /** The shape under the pointer: the one that snaps and resizes. */
    readonly id: string;
    readonly box: Box;
    moved: boolean;
    /** How far everything being dragged has moved, in the drawing's units. */
    by: { x: number; y: number };
    size: { width: number; height: number } | undefined;
    /** Ctrl was held when the press began: letting go leaves a copy there and the shapes where they were. */
    copy?: boolean;
    /** The shape actually under the press, when the press took hold of what holds it. */
    under?: string | undefined;
    /** While copying, what follows the pointer: a drawn copy of each shape, the shapes themselves staying put. */
    ghosts?: Map<string, Element> | undefined;
    /** Which sides a resize moves: -1 the left or top, 1 the right or bottom, 0 neither. */
    sides?: { across: -1 | 0 | 1; down: -1 | 0 | 1 };
    /** Where the shape's corner is after a resize from the left or the top. */
    corner?: { x: number; y: number };
    /** The other picked shapes a resize changes by as much, each from its own corner. */
    along?: readonly string[];
  }
  let drag: Drag | undefined;
  /** What moves with the pointer: the picked shapes and what they contain. */
  let moving = new Set<string>();
  /** The edge of a form's label column being dragged, where the pointer has it. */
  let sizing: { form: string; left: number; at: number } | undefined;
  /** The field or form row a press took hold of, when it was one. */
  let unit: { id: string; row: boolean } | undefined;
  /** The rubber band, in the drawing's coordinates. */
  let band: { from: { x: number; y: number }; to: { x: number; y: number } } | undefined;
  /** In area selection, the shape the band started on: a click there picks it. */
  let bandStart: string | undefined;
  const bandMode = (): boolean => bandModes.get(owner) === true;

  /**
   * What holds a shape, for Alt+press: its container, or the group it is in.
   * Pressed again on the same spot, one further out — the holder of what is
   * picked, when that is already one of the shape's holders.
   */
  function holderOf(id: string): string | undefined {
    const held = containerOf(file);
    const up = (one: string): string | undefined => {
      const container = held.get(one);
      if (container !== undefined && laid.boxes.has(container)) return container;
      return file.nodes.find(node => node.shape === 'group' && node.children.includes(one))?.id;
    };
    const chain: string[] = [];
    for (let one = up(id), depth = 0; one !== undefined && depth < 32; one = up(one), depth++) chain.push(one);
    if (chain.length === 0) return undefined;
    const at = picked.length === 1 ? chain.indexOf(picked[0]!) : -1;
    return chain[Math.min(at + 1, chain.length - 1)];
  }
  /**
   * Where the shape being dragged would land inside its own container. Set
   * while the pointer is still inside it; letting go anywhere else means the
   * shape is leaving the arrangement, which is a pin.
   */
  let dropping: { container: string; cells: string[][]; mark: Box; into: boolean } | undefined;
  /** An end of the picked line being dragged onto another shape. */
  let reaching: { end: 'from' | 'to'; at: { x: number; y: number } } | undefined;
  /**
   * A corner of the picked line being dragged. `index` counts the corners the
   * file holds, so 0 is the first one after the shape the line leaves.
   */
  let bending: { index: number; at: { x: number; y: number }; fresh: boolean } | undefined;

  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    // The text box and its bar sit over the drawing but are not part of it.
    if (target?.closest('.dp-canvas-text, .dp-format-bar')) return;
    // Drawing a line, a press is one of its two ends and nothing else: no
    // drag, no handle and no line under the pointer comes before it.
    if (connectOn) {
      event.stopPropagation();
      stage.focus({ preventScroll: true });
      connectPress(connectable(target, pointOn(event)), event.timeStamp);
      return;
    }
    // A note's balloon is dragged on its own, to put it a little elsewhere.
    const balloon = target?.closest<SVGGElement>('.dp-annotation');
    const noted = balloon?.getAttribute('data-annotation');
    if (balloon && noted) {
      event.stopPropagation();
      event.preventDefault();
      stage.focus({ preventScroll: true });
      dragNote(balloon, noted, event);
      return;
    }
    // A step's number: the step is picked, and a drag along the numbers, or
    // Shift, picks those between. What is picked among the shapes stays: a
    // lane picked first is how the steps are kept to that lane.
    const onStep = target?.closest('.dp-canvas-step')?.getAttribute('data-step');
    if (onStep !== undefined && onStep !== null) {
      event.stopPropagation();
      event.preventDefault();
      stage.focus({ preventScroll: true });
      const row = Number(onStep);
      reachStep(event.shiftKey && stepPick ? stepPick.anchor : row, row);
      stepping = true;
      stage.setPointerCapture(event.pointerId);
      return;
    }
    // Pressed anywhere else, the steps picked are let go.
    if (stepPick !== undefined && !event.shiftKey) { stepPick = undefined; paint(); }
    const onHandle = target?.closest('.dp-canvas-handle') != null && picked.length >= 1;
    const onEnd = target?.closest('.dp-canvas-end')?.getAttribute('data-end');
    const onColumn = target?.closest('.dp-canvas-column') != null ? labelColumn() : undefined;
    if (onColumn) {
      event.stopPropagation();
      stage.focus({ preventScroll: true });
      sizing = { form: onColumn.form, left: onColumn.left, at: onColumn.edge };
      drag = {
        kind: 'move', from: { x: event.clientX, y: event.clientY },
        pointerId: event.pointerId, id: '', box: bandBox(), moved: false,
        by: { x: 0, y: 0 }, size: undefined,
      };
      return;
    }
    // A shape under the pointer wins; only then is a line looked for.
    const under: { shape?: string | undefined; rule?: string; line?: string } = onHandle ? { shape: handleOwner() } : underPointer(event);
    // Alt reaches past a shape to what holds it — a stack whose members cover
    // it has no other place to be pressed — and, pressed again, past that.
    const climbed = !onHandle && event.altKey && under.shape !== undefined ? holderOf(under.shape) : undefined;
    // A press on something inside what is picked — a member of the stack that
    // was picked with Alt or from the text — takes hold of what is picked, so
    // the stack is dragged rather than the member under the pointer. Letting go
    // without moving picks the member after all.
    const kept = !onHandle && !event.altKey && !event.shiftKey && under.shape !== undefined
      ? pickedHolder(under.shape) : undefined;
    const id = climbed ?? kept ?? under.shape ?? under.rule;
    const onLine = under.line;

    if (onEnd === 'from' || onEnd === 'to') {
      event.stopPropagation();
      stage.focus({ preventScroll: true });
      reaching = { end: onEnd, at: pointOn(event) };
      drag = {
        kind: 'move', from: { x: event.clientX, y: event.clientY },
        pointerId: event.pointerId, id: '', box: bandBox(), moved: false,
        by: { x: 0, y: 0 }, size: undefined,
      };
      return;
    }
    const onSegment = target?.closest('.dp-canvas-bend-new')?.getAttribute('data-segment');
    if (onSegment !== undefined && onSegment !== null) {
      event.stopPropagation();
      stage.focus({ preventScroll: true });
      bending = { index: Number(onSegment), at: pointOn(event), fresh: true };
      drag = {
        kind: 'move', from: { x: event.clientX, y: event.clientY },
        pointerId: event.pointerId, id: '', box: bandBox(), moved: false,
        by: { x: 0, y: 0 }, size: undefined,
      };
      return;
    }
    const onBend = target?.closest('.dp-canvas-bend')?.getAttribute('data-bend');
    if (onBend !== undefined && onBend !== null) {
      event.stopPropagation();
      stage.focus({ preventScroll: true });
      bending = { index: Number(onBend), at: pointOn(event), fresh: false };
      drag = {
        kind: 'move', from: { x: event.clientX, y: event.clientY },
        pointerId: event.pointerId, id: '', box: bandBox(), moved: false,
        by: { x: 0, y: 0 }, size: undefined,
      };
      return;
    }
    // Area selection: a drag picks what it surrounds wherever it starts, even
    // on a frame that covers the whole screen — which is where it is needed.
    if (bandMode() && !onHandle && !event.shiftKey) {
      event.stopPropagation();
      stage.focus({ preventScroll: true });
      band = { from: pointOn(event), to: pointOn(event) };
      bandStart = id ?? undefined;
      drag = {
        kind: 'move', from: { x: event.clientX, y: event.clientY },
        pointerId: event.pointerId, id: '', box: bandBox(), moved: false,
        by: { x: 0, y: 0 }, size: undefined,
      };
      return;
    }
    if (onLine !== undefined) {
      event.stopPropagation();
      stage.focus({ preventScroll: true });
      // A line is picked first and bent second: a drag that both selected and
      // bent would put a corner in every time someone reached for the line.
      if (onLine !== line) { pickLine(onLine); return; }
      const route = lineOf(onLine);
      if (!route) return;
      bending = { index: segmentAt(route.points, pointOn(event)), at: pointOn(event), fresh: true };
      drag = {
        kind: 'move', from: { x: event.clientX, y: event.clientY },
        pointerId: event.pointerId, id: '', box: bandBox(), moved: false,
        by: { x: 0, y: 0 }, size: undefined,
      };
      return;
    }

    // The press belongs to the canvas, not to the page behind it — but the
    // default is cancelled on the mouse event below rather than here:
    // cancelling a pointerdown also cancels the click and the double click the
    // browser would have made from it, and renaming a shape is a double click.
    event.stopPropagation();
    stage.focus({ preventScroll: true });

    if (id === undefined || id === null) {
      if (!event.shiftKey) pick([]);
      // An empty press starts a rubber band. Nothing is selected until it is
      // let go, so a stray click still just clears the selection.
      band = { from: pointOn(event), to: pointOn(event) };
      drag = {
        kind: 'move', from: { x: event.clientX, y: event.clientY },
        pointerId: event.pointerId, id: '', box: bandBox(), moved: false,
        by: { x: 0, y: 0 }, size: undefined,
      };
      return;
    }
    if (event.shiftKey) { toggle(id); return; }
    // Pressing something already picked keeps the rest of the selection: that
    // is how a group of shapes is dragged as one.
    // Where the press landed, read before anything is picked: picking changes
    // what the bar above the drawing holds, the bar's height moves the drawing
    // down the page, and a point worked out after that is a point off by the
    // difference — which, for a row of a tree, is a different row.
    const at = pointOn(event);
    if (!picked.includes(id)) pick([id]);
    // A press inside a tree or a list is also a press on one of its rows. The
    // shape stays picked — it still moves and resizes — and the row becomes
    // what the row buttons act on.
    const onRow = rowAt(id, at);
    pickRow(onRow === undefined ? undefined : { id, index: onRow });
    describe();

    // A label and its input are moved as one: pressing either drags the
    // field that holds them, or the row of the form they are on.
    const whole = onHandle ? undefined : unitOf(id);
    unit = whole ? { id: whole.id, row: whole.id === id } : undefined;
    const box = boxOf(whole?.id ?? id);
    if (!box) return;
    moving = whole ? new Set(whole.shapes) : movingSet();
    if (moving.size === 0) {
      // A locked shape is picked and stays put — a swim's lanes are all there
      // is to press on — so a drag from it picks what it surrounds, as a drag
      // from empty paper does. Let go without moving, the shape stays picked.
      if (picked.every(one => isLocked(one))) {
        if (hint) hint.textContent = t('diagram.canvas.locked', { id });
        band = { from: at, to: at };
        bandStart = id;
        drag = {
          kind: 'move', from: { x: event.clientX, y: event.clientY },
          pointerId: event.pointerId, id: '', box: bandBox(), moved: false,
          by: { x: 0, y: 0 }, size: undefined,
        };
        return;
      }
      options.onError?.(t('diagram.edit.empty', { id }));
      return;
    }
    drag = {
      kind: onHandle ? 'resize' : 'move',
      from: { x: event.clientX, y: event.clientY },
      pointerId: event.pointerId,
      id: whole?.id ?? id, box, moved: false,
      by: { x: 0, y: 0 }, size: undefined,
      copy: !onHandle && (event.ctrlKey || event.metaKey) && (file.mode === 'free' || file.grid !== undefined),
      ...(onHandle ? { sides: sidesOf(target?.closest('.dp-canvas-handle')?.getAttribute('data-handle')) } : {}),
      ...(onHandle && picked.length > 1 ? { along: resizable().filter(one => one !== (whole?.id ?? id)) } : {}),
      ...(kept !== undefined ? { under: under.shape } : {}),
    };
  });

  /** The picked shape that holds `id`, however deep, when one does. */
  function pickedHolder(id: string): string | undefined {
    if (picked.includes(id)) return undefined;
    const held = containerOf(file);
    const up = (one: string): string | undefined => held.get(one)
      ?? file.nodes.find(node => node.shape === 'group' && node.children.includes(one))?.id;
    for (let one = up(id), depth = 0; one !== undefined && depth < 64; one = up(one), depth++) {
      if (picked.includes(one)) return one;
    }
    return undefined;
  }

  /**
   * What one press moves when it is on a field: the field's stack and all it
   * holds — or, on a form with its labels on the left, the whole row. Undefined for anything else, which moves as
   * itself.
   */
  function unitOf(id: string): { id: string; shapes: readonly string[] } | undefined {
    if (picked.length !== 1 || file.mode !== 'free') return undefined;
    const row = formRow(id);
    if (row) return { id, shapes: [...new Set(row.grid.cells[row.row]!.filter(cell => cell !== '.'))] };
    const field = fieldOf(file, id);
    if (!field || field.kind === 'left' || field.container === id) return undefined;
    const container = file.containers.get(field.container)!;
    return { id: field.container, shapes: [field.container, ...container.cells.flat()] };
  }

  /**
   * The form with its labels on the left that what is picked belongs to, and
   * where the edge of its label column is: the right of its labels, half a gap
   * on. Undefined when one thing in such a form is not what is picked.
   */
  function labelColumn(): { form: string; left: number; edge: number; top: number; height: number } | undefined {
    const id = primary();
    if (id === undefined || picked.length !== 1 || file.mode !== 'free') return undefined;
    const own = file.containers.get(id);
    const grid = own && isLabelForm(file, own) ? own : formRow(id)?.grid;
    const area = grid === undefined ? undefined : laid.boxes.get(grid.id);
    if (!grid || !area) return undefined;
    const labels = grid.cells
      .filter(cells => cells.length > 1 && cells[0] !== '.' && cells[0] !== cells[1])
      .map(cells => laid.boxes.get(cells[0]!)).filter(one => one !== undefined);
    const left = area.x + grid.pad;
    const width = labels.length > 0 ? Math.max(...labels.map(one => one.x + one.width)) - left : 0;
    return { form: grid.id, left, edge: left + width + grid.gap.x / 2, top: area.y, height: area.height };
  }

  /** The row of a form with its labels on the left that a shape is on. */
  function formRow(id: string): { grid: NonNullable<ReturnType<typeof file.containers.get>>; row: number } | undefined {
    const grid = file.containers.get(containerOf(file).get(id) ?? '');
    if (!grid || !isLabelForm(file, grid)) return undefined;
    const row = grid.cells.findIndex(cells => cells.includes(id));
    return row < 0 ? undefined : { grid, row };
  }

  /**
   * What a drag moves on screen: everything picked, and everything a picked
   * group contains. A group's box is computed from its contents, so moving the
   * box without the contents would move nothing at all.
   */
  function movingSet(): Set<string> {
    const ids = new Set<string>();
    for (const id of picked) {
      // A locked shape stays where it is, and what it holds with it.
      if (isLocked(id)) continue;
      const node = file.nodes.find(n => n.id === id);
      if (node?.shape === 'group') {
        for (const child of groupMembers(file, id)) ids.add(child);
        // A group the author pinned keeps its own line; one that is computed
        // from its contents follows them without being written down.
        if (file.layout.has(id)) ids.add(id);
        else if (groupMembers(file, id).length > 0) ids.add(id);
        continue;
      }
      ids.add(id);
      // What a container holds follows it on screen; the container's pin is
      // all that is written, and it places them again where it lands.
      for (const member of heldDeep(id)) ids.add(member);
    }
    return ids;
  }

  /** Everything a container holds, at any depth. */
  function heldDeep(id: string): string[] {
    const out: string[] = [];
    const visit = (at: string, depth: number): void => {
      const container = file.containers.get(at);
      if (!container || depth > 32) return;
      for (const member of container.cells.flat()) {
        if (member === EMPTY || out.includes(member) || member === at) continue;
        out.push(member);
        visit(member, depth + 1);
      }
    };
    visit(id, 0);
    return out;
  }

  /** What a drag writes: the moved shapes, minus the groups that are computed. */
  function pinnedSet(): string[] {
    const held = containerOf(file);
    return [...moving].filter(id => {
      const node = file.nodes.find(n => n.id === id);
      // A member of a container that moves is placed by it, not pinned.
      if (held.has(id) && moving.has(held.get(id)!) && !file.layout.has(id)) return false;
      return node?.shape !== 'group' || file.layout.has(id);
    });
  }

  /** Whether letting the drag go would pin a shape the layout engine places now. */
  function wouldPin(): boolean {
    return file.mode !== 'free' && pinnedSet().some(id => !file.layout.has(id));
  }

  /**
   * Whether the drag leaves a copy, as Ctrl says now. A copy being made shows
   * the shapes where they are and a drawn copy of them following the pointer;
   * a plain move shows the shapes themselves following it. Switching moves
   * whatever is following the pointer over to the other.
   */
  function copying(current: Drag, on: boolean, force = false): void {
    // Only shapes are copied: a band, a bend or a line's end being dragged is not.
    if (current.kind !== 'move' || current.id === '' || (file.mode !== 'free' && !file.grid) || moving.size === 0) return;
    if (!force && (current.copy ?? false) === on) return;
    current.copy = on;
    if (!current.moved) return;
    owner.addEventListener('keydown', ctrlDuringDrag, true);
    owner.addEventListener('keyup', ctrlDuringDrag, true);
    const shift = current.by.x !== 0 || current.by.y !== 0
      ? `translate(${current.by.x}, ${current.by.y})` : undefined;
    if (on) {
      current.ghosts ??= new Map();
      for (const id of moving) {
        const node = drawing.querySelector(`[data-node="${cssEscape(id)}"]`);
        if (!node || current.ghosts.has(id)) continue;
        node.removeAttribute('transform');
        const ghost = node.cloneNode(true) as Element;
        ghost.removeAttribute('data-node');
        ghost.classList.add('dp-canvas-ghost');
        if (shift) ghost.setAttribute('transform', shift);
        node.parentNode?.append(ghost);
        current.ghosts.set(id, ghost);
      }
      stage.classList.add('dp-canvas-copying');
    } else {
      for (const [id, ghost] of current.ghosts ?? []) {
        ghost.remove();
        const node = drawing.querySelector(`[data-node="${cssEscape(id)}"]`);
        if (shift) node?.setAttribute('transform', shift);
      }
      current.ghosts = undefined;
      stage.classList.remove('dp-canvas-copying');
    }
  }

  /** Ctrl pressed or let go with the pointer still: the drag turns into a copy, or back. */
  function ctrlDuringDrag(event: KeyboardEvent): void {
    if (event.key !== 'Control' && event.key !== 'Meta') return;
    if (drag) copying(drag, event.ctrlKey || event.metaKey);
  }

  stage.addEventListener('pointermove', event => {
    if (connectOn) {
      connectAt = { ...pointOn(event), target: event.target as Element | null };
      paint();
      return;
    }
    if (stepping && stepPick) {
      const row = rowAtY(pointOn(event).y);
      const end = stepPick.anchor === stepPick.from ? stepPick.to : stepPick.from;
      if (row !== undefined && row !== end) reachStep(stepPick.anchor, row);
      return;
    }
    const current = drag;
    if (!current) {
      // Where a press would pick a line is shown as the pointer gets there:
      // a line is thin, and "near enough" is otherwise a guess.
      const under = event.buttons === 0 ? underPointer(event) : {};
      const near = under.line;
      const next = near !== line ? near : undefined;
      // Over the empty part of what is picked, the pointer says it can be moved.
      stage.classList.toggle('dp-canvas-on-picked', under.shape !== undefined && picked.includes(under.shape));
      if (next !== hovered) {
        hovered = next;
        stage.classList.toggle('dp-canvas-on-line', near !== undefined);
        paint();
      }
      return;
    }
    const factor = scale();
    const dx = (event.clientX - current.from.x) / factor;
    const dy = (event.clientY - current.from.y) / factor;
    if (!current.moved) {
      const far = current.id !== '' && wouldPin() ? UNPINNED_THRESHOLD : THRESHOLD;
      if (Math.hypot(dx, dy) * factor < far) return;
    }
    if (!current.moved) {
      // Captured only once the press has become a drag. Capturing on the press
      // itself would retarget the click the browser makes from it, and a double
      // click that lands on the canvas instead of the shape renames nothing.
      stage.setPointerCapture(current.pointerId);
      current.moved = true;
      copying(current, current.copy ?? false, true);
    }
    // Ctrl may be pressed or let go at any time before the drop, as in
    // PowerPoint and Excel: held as it is let go, a copy is left.
    copying(current, event.ctrlKey || event.metaKey);

    if (bending) {
      const route = lineOf(line);
      if (route) {
        const path = route.points;
        const before = bending.fresh ? path[bending.index]! : path[bending.index]!;
        const after = bending.fresh ? path[bending.index + 1]! : path[bending.index + 2]!;
        bending = { ...bending, at: square(pointOn(event), before, after) };
        // The drawn line follows too, so what is being made is what is seen.
        const drawn = drawing.querySelector(`[data-edge="${cssEscape(line ?? '')}"] :is(polyline, .dp-edge-line)`);
        if (drawn?.tagName === 'path') drawn.setAttribute('d', roundedPath(livePath(path)));
        else drawn?.setAttribute('points', points(livePath(path)));
      }
      paint();
      return;
    }
    if (reaching) {
      reaching = { end: reaching.end, at: pointOn(event) };
      paint();
      return;
    }
    if (sizing) {
      sizing = { ...sizing, at: Math.max(sizing.left + 16, pointOn(event).x) };
      paint();
      return;
    }
    if (band) {
      band = { from: band.from, to: pointOn(event) };
      paint();
      return;
    }

    drawing.classList.add('dp-canvas-dragging');
    const box = current.box;
    if (current.kind === 'move') {
      // Only the shape under the pointer snaps; the others keep their offsets
      // from it, so a selection that was aligned stays aligned.
      const snapped = snap(box.x + dx, box.y + dy, box.width, box.height, moving);
      current.by = { x: snapped.x - box.x, y: snapped.y - box.y };
      preview = { box: { ...box, x: snapped.x, y: snapped.y }, guides: snapped.guides, gaps: snapped.gaps };
      for (const id of moving) {
        const node = current.ghosts?.get(id) ?? drawing.querySelector(`[data-node="${cssEscape(id)}"]`);
        // The shapes follow the pointer; their connections are re-routed when
        // they land, which is why they fade rather than stretch.
        node?.setAttribute('transform', `translate(${current.by.x}, ${current.by.y})`);
      }
      dropping = landing(current.id, pointOn(event));
    } else {
      // A line is allowed to be flat — that is what a horizontal rule is — so
      // the floor every other shape has would make one impossible to draw.
      const flat = file.nodes.find(n => n.id === primary())?.shape === 'line';
      const least = flat ? 0 : MIN_SIZE;
      const sides = current.sides ?? { across: 1, down: 1 };
      // A side pulled left or up moves the corner with it and grows the other
      // way; the side across from it stays where it was.
      let width = sides.across === 0 ? box.width : Math.max(least, round(box.width + dx * sides.across));
      let height = sides.down === 0 ? box.height : Math.max(least, round(box.height + dy * sides.down));
      // The side being pulled lines up with another shape's edge, the way a
      // moved shape does — so two boxes can be made to end at the same line.
      const guides: { axis: 'x' | 'y'; at: number }[] = [];
      const others = [...laid.boxes].filter(([one]) => one !== current.id && !moving.has(one)).map(([, other]) => other);
      const pull = (edge: number, axis: 'x' | 'y'): number => {
        let best: number | undefined;
        for (const other of others) {
          const start = axis === 'x' ? other.x : other.y;
          const size = axis === 'x' ? other.width : other.height;
          for (const candidate of [start, start + size]) {
            if (Math.abs(candidate - edge) <= SNAP && (best === undefined || Math.abs(candidate - edge) < Math.abs(best - edge))) {
              best = candidate;
            }
          }
        }
        if (best === undefined) return edge;
        guides.push({ axis, at: best });
        return best;
      };
      if (sides.across > 0) width = Math.max(least, pull(box.x + width, 'x') - box.x);
      if (sides.across < 0) width = Math.max(least, box.x + box.width - pull(box.x + box.width - width, 'x'));
      if (sides.down > 0) height = Math.max(least, pull(box.y + height, 'y') - box.y);
      if (sides.down < 0) height = Math.max(least, box.y + box.height - pull(box.y + box.height - height, 'y'));
      const x = sides.across < 0 ? box.x + box.width - width : box.x;
      const y = sides.down < 0 ? box.y + box.height - height : box.y;
      current.size = { width, height };
      current.corner = { x, y };
      preview = { box: { ...box, x, y, width, height }, guides };
    }
    describe();
    paint();
  });

  const finish = (event: PointerEvent): void => {
    const current = drag;
    if (!current) return;
    if (event.type === 'pointerup' && current.kind === 'move' && current.id !== '' && current.moved
      && (file.mode === 'free' || file.grid !== undefined) && moving.size > 0) {
      current.copy = event.ctrlKey || event.metaKey;
    }
    drag = undefined;
    owner.removeEventListener('keydown', ctrlDuringDrag, true);
    owner.removeEventListener('keyup', ctrlDuringDrag, true);
    // Taken now so that every way out of this clears it: a mark left behind
    // would say the next drag lands where the last one would have.
    const landed = dropping;
    dropping = undefined;
    drawing.classList.remove('dp-canvas-dragging');
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
    for (const ghost of current.ghosts?.values() ?? []) ghost.remove();
    stage.classList.remove('dp-canvas-copying');

    if (sizing) {
      const done = sizing;
      sizing = undefined;
      // A press that did not move is half of a double click: drawing the edge
      // again now would put the second half on another element, and the
      // browser makes no double click of that.
      if (!current.moved) return;
      const form = file.containers.get(done.form);
      const width = done.at - done.left - (form?.gap.x ?? 0) / 2;
      options.apply(() => setLabelColumn(file, source, done.form, width), [...picked]);
      return;
    }

    if (bending) {
      const which = bending;
      const route = lineOf(line);
      bending = undefined;
      // Nothing moved, so nothing is redrawn: repainting here would replace the
      // handle under the pointer, and the browser makes no double click out of
      // two presses on two different elements.
      if (!route || !current.moved) return;
      const edge = route.edge;
      const path = route.points.map(p => ({ x: p.x, y: p.y }));
      if (which.fresh) path.splice(which.index + 1, 0, which.at);
      else path[which.index + 1] = which.at;
      // A corner dropped back onto the straight line between its neighbours is
      // a corner nobody wants: the gesture that made it takes it away again.
      const corners = path.slice(1, -1).filter((corner, i) => {
        const before = path[i]!;
        const after = path[i + 2]!;
        return toSegment(corner, before, after) > 6 / scale();
      });
      options.apply(
        () => bendEdge(file, source, edge.from, edge.to,
          corners.map(p => ({ x: p.x - laid.origin.x, y: p.y - laid.origin.y }))),
        [], nameOf(edge),
      );
      return;
    }

    if (reaching) {
      const end = reaching.end;
      const at = reaching.at;
      reaching = undefined;
      const chosen = lineOf(line);
      if (!chosen || !current.moved) return;
      // Whatever shape the end was let go over is the new end. Let go over
      // nothing and the line stays as it was.
      const onto = [...laid.boxes].find(([, box]) =>
        at.x >= box.x && at.x <= box.x + box.width
        && at.y >= box.y && at.y <= box.y + box.height)?.[0];
      if (onto === undefined) { paint(); return; }
      const edge = { from: chosen.edge.from, to: chosen.edge.to };
      const ends = end === 'from' ? { from: onto } : { to: onto };
      options.apply(
        () => reconnect(file, source, edge, ends), [],
        end === 'from' ? `${onto}->${edge.to}` : `${edge.from}->${onto}`,
      );
      return;
    }

    if (band) {
      const box = bandBox();
      const inside = band.to.x !== band.from.x || band.to.y !== band.from.y
        ? [...laid.boxes].filter(([, other]) => within(other, box)).map(([id]) => id)
        : [];
      band = undefined;
      const started = bandStart;
      bandStart = undefined;
      // A click in area selection is still a click: it picks what it was on.
      if (!current.moved && started !== undefined) { pick([started]); return; }
      // A field caught by the band is picked as the field, so the next step —
      // moving them, stacking them — acts on fields and not on their halves.
      // A lane round what was caught is not caught with it.
      if (started !== undefined && inside.length > 1) {
        const lanes = new Set(file.nodes.filter(n => n.lane === true).map(n => n.id));
        const shapes = inside.filter(one => !lanes.has(one));
        if (shapes.length > 0) inside.splice(0, inside.length, ...shapes);
      }
      if (inside.length > 0) pick(file.mode === 'free' ? wholes(inside) : inside); else paint();
      return;
    }

    if (!current.moved) {
      // A press on something already picked keeps the selection, so that a
      // selection can be dragged as one. Letting go without moving means it
      // was a click after all: the selection comes down to what was clicked.
      if (current.under !== undefined) pick([current.under]);
      else if (current.id !== '' && picked.length > 1) pick([current.id]);
      preview = undefined;
      paint();
      return;
    }
    if (current.kind === 'resize') {
      const box = current.box;
      const size = current.size;
      const id = current.id;
      if (!size) { preview = undefined; paint(); return; }
      // A shape a container arranges keeps its place there: only how big it
      // is is written. A pin would take it out of the container and leave an
      // empty cell where it was.
      if (containerOf(file).has(id) && !file.layout.has(id)) {
        options.apply(() => sizeNode(file, source, id, size), [id]);
        return;
      }
      const corner = current.corner ?? box;
      if (current.along && current.along.length > 0) {
        const pins = new Map([[id, { x: corner.x - laid.origin.x, y: corner.y - laid.origin.y, ...size }]]);
        for (const one of current.along) {
          const before = laid.boxes.get(one);
          if (!before) continue;
          const after = resizedAlong(before, current);
          pins.set(one, { x: after.x - laid.origin.x, y: after.y - laid.origin.y, width: after.width, height: after.height });
        }
        options.apply(() => ({ ...pinNodes(file, source, pins), ...described(dgm('diagram.did.resizeAll')) }), [...picked]);
        return;
      }
      options.apply(() => pinNode(file, source, id, {
        x: corner.x - laid.origin.x, y: corner.y - laid.origin.y, ...size,
      }), [id]);
      return;
    }
    // Brought back to where it was picked up: the author thought better of it,
    // and the layout engine goes on placing it.
    if (!current.copy && wouldPin() && Math.hypot(current.by.x, current.by.y) * scale() < UNPINNED_THRESHOLD) {
      preview = undefined;
      drawing.querySelectorAll('[data-node][transform]').forEach(node => node.removeAttribute('transform'));
      describe();
      paint();
      return;
    }
    // Dropped inside its own container: the arrangement changes and nothing
    // gets a coordinate. One block of the file is rewritten.
    if (landed) {
      const id = current.id;
      options.apply(
        () => (landed.into
          ? putIntoContainer(file, source, landed.container, landed.cells, id)
          : setContainerCells(file, source, landed.container, landed.cells)),
        // What was pressed stays picked, though its field is what moved.
        picked.length === 1 ? [...picked] : [id],
      );
      return;
    }

    // In a swim a shape let go in another cell moves there; let go in its own
    // cell, it is pinned where it was let go, as a nudge within the cell.
    if (file.grid && !current.copy) {
      const box = laid.boxes.get(current.id);
      const target = box ? cellAt({ x: box.x + box.width / 2 + current.by.x, y: box.y + box.height / 2 + current.by.y }) : undefined;
      const from = cellOf(file, current.id);
      if (target && (!from || from.row !== target.row || from.column !== target.column)) {
        // A shape in a group at a step moves alone, out of it; the group moves
        // when it is what was picked.
        const steps = wholes(picked).filter(one => file.nodes.find(n => n.id === one)?.lane !== true);
        options.apply(() => moveToCell(file, source, steps, target), [...picked]);
        return;
      }
    }

    // The redraw that follows builds the canvas again, so the preview is left
    // in place: taking it off first would show the shapes jumping back.
    const by = current.by;
    // Ctrl held: the shapes stay, and a copy of them lands where they were let go.
    // In a swim that is a cell: the copies keep their steps and lanes apart
    // as the pressed shape's moves from its cell to the one it was let go in.
    if (current.copy && file.grid) {
      const box = laid.boxes.get(current.id);
      const target = box ? cellAt({ x: box.x + box.width / 2 + by.x, y: box.y + box.height / 2 + by.y }) : undefined;
      const from = cellOf(file, current.id);
      if (!target || !from) { preview = undefined; paint(); return; }
      paste(snapshot(wholes(picked)), by, { row: target.row - from.row, column: target.column - from.column });
      return;
    }
    if (current.copy) {
      paste(snapshot(unit ? [unit.id] : wholes(picked)), by);
      return;
    }
    // A row of a form belongs in the form: let go outside it, it stays. A
    // field let go anywhere else is pinned there as one — its stack, not the
    // label and the input one by one.
    if (unit?.row) { preview = undefined; paint(); return; }
    const pinned = unit ? [unit.id] : pinnedSet();
    const pins = new Map(pinned.map(id => {
      const box = laid.boxes.get(id)!;
      return [id, { x: box.x - laid.origin.x + by.x, y: box.y - laid.origin.y + by.y }];
    }));
    options.apply(() => pinNodes(file, source, pins), picked);
  };
  // Letting go of the step numbers ends picking steps, and nothing else.
  const endStepping = (event: PointerEvent): void => {
    if (!stepping) return;
    stepping = false;
    event.stopImmediatePropagation();
  };
  stage.addEventListener('pointerup', endStepping);
  stage.addEventListener('pointercancel', endStepping);
  stage.addEventListener('pointerup', finish);
  stage.addEventListener('pointercancel', finish);

  /** True when a box is wholly inside the rubber band. */
  function within(box: Box, area: Box): boolean {
    return box.x >= area.x && box.y >= area.y
      && box.x + box.width <= area.x + area.width
      && box.y + box.height <= area.y + area.height;
  }

  // Keeps the browser from moving the focus or starting a text selection,
  // while leaving click and double click to be made as usual.
  stage.addEventListener('mousedown', event => {
    if ((event.target as Element | null)?.closest('.dp-canvas-text, .dp-format-bar')) return;
    event.preventDefault();
    event.stopPropagation();
  });

  stage.addEventListener('dblclick', event => {
    if (connectOn) { event.preventDefault(); return; }
    const target = event.target as Element | null;
    // The label column's edge, double-clicked: as wide as the longest label.
    const column = target?.closest('.dp-canvas-column') != null ? labelColumn() : undefined;
    if (column) {
      event.preventDefault();
      options.apply(() => setLabelColumn(file, source, column.form, 'auto'), [...picked]);
      return;
    }
    // Double clicking a corner takes it out. Dragging it back onto the line
    // does too, but that asks someone to aim at a line that is not drawn any
    // more — the corner is where the line goes now.
    const corner = target?.closest('.dp-canvas-bend')?.getAttribute('data-bend');
    if (corner !== undefined && corner !== null) {
      event.preventDefault();
      dropCorner(Number(corner));
      return;
    }
    // A note double-clicked: its words.
    const balloon = target?.closest('.dp-annotation')?.getAttribute('data-annotation');
    if (balloon) {
      event.preventDefault();
      beginNote(balloon);
      return;
    }
    const under = underPointer(event);
    // A line double-clicked: its words.
    if (under.line !== undefined) {
      event.preventDefault();
      beginLineText(under.line);
      return;
    }
    const id = under.shape;
    if (id === undefined) return;
    event.preventDefault();
    // A tree holds rows rather than one label, so a double click on a row is
    // about that row. Which row is the one under the pointer, not the one that
    // happened to be picked: people aim at what they want to change.
    const onRow = rowAt(id, pointOn(event));
    if (onRow !== undefined) { beginRow(id, onRow); return; }
    beginText(id);
  });

  /** Removes one corner from the picked line, or all of them. */
  function dropCorner(index: number | 'all'): void {
    const chosen = lineOf(line);
    if (!chosen) return;
    const edge = chosen.edge;
    const corners = [...file.bends.get(nameOf(edge))?.points ?? []];
    if (corners.length === 0) return;
    const left = index === 'all' ? [] : corners.filter((_, i) => i !== index);
    options.apply(
      () => bendEdge(file, source, edge.from, edge.to, left), [], nameOf(edge),
    );
  }

  /**
   * Pulls an edge, a centre or a midline into line with another shape's. This
   * is what makes a drawn screen look drawn rather than sprinkled; a coordinate
   * that lines up with nothing falls back to a round number.
   *
   * Inside a frame, an edge is also pulled to the mirror of another shape's
   * margin: a left edge as far in from the frame's left as some shape's right
   * edge is from the frame's right, and so on for each side. A screen laid out
   * by hand is balanced by that — a button at the left kept as far from its
   * edge as the one at the right is from the other. Both lines are shown, the
   * one lined up to and the margin it mirrors.
   *
   * And a place where the gaps between shapes come out equal pulls too, when
   * it is nearer than anything to line up with (spacing.ts).
   */
  function snap(
    x: number, y: number, width: number, height: number, ignore: ReadonlySet<string>,
  ): { x: number; y: number; guides: { axis: 'x' | 'y'; at: number }[]; gaps: NonNullable<Preview['gaps']> } {
    // Shapes moving with the pointer are not something to line up against.
    const others = [...laid.boxes].filter(([id]) => !ignore.has(id)).map(([, box]) => box);
    const guides: { axis: 'x' | 'y'; at: number }[] = [];
    // The frame the shape is being put in: the smallest other box round its middle.
    const middle = { x: x + width / 2, y: y + height / 2 };
    const frame = others
      .filter(box => middle.x > box.x && middle.x < box.x + box.width && middle.y > box.y && middle.y < box.y + box.height
        && box.width > width && box.height > height)
      .sort((a, b) => a.width * a.height - b.width * b.height)[0];
    // What else is in that frame: the margins there are to mirror.
    const inFrame = frame === undefined ? [] : others.filter(box => box !== frame
      && box.x >= frame.x && box.y >= frame.y && box.x + box.width <= frame.x + frame.width
      && box.y + box.height <= frame.y + frame.height);

    const axis = (
      start: number, size: number, edgesOf: (box: Box) => [number, number, number],
      which: 'x' | 'y',
    ): number => {
      const mine: [number, number, number] = [start, start + size / 2, start + size];
      let best: { at: number; delta: number; also?: number } | undefined;
      const consider = (own: number, edge: number, also?: number): void => {
        const delta = edge - own;
        if (Math.abs(delta) <= SNAP && (!best || Math.abs(delta) < Math.abs(best.delta))) {
          best = also === undefined ? { at: edge, delta } : { at: edge, delta, also };
        }
      };
      for (const box of others) {
        const theirs = edgesOf(box);
        // An edge lines up with an edge and a centre with a centre. Letting a
        // left edge stick to the middle of a checkbox is a line nobody drew.
        for (const edge of [theirs[0], theirs[2]]) consider(mine[0], edge);
        consider(mine[1], theirs[1]);
        for (const edge of [theirs[0], theirs[2]]) consider(mine[2], edge);
      }
      if (frame !== undefined) {
        const [from, , to] = edgesOf(frame);
        for (const box of inFrame) {
          const [near, , far] = edgesOf(box);
          // My near side as far in as its far side is from the frame's far side, and the other way about.
          consider(mine[0], from + (to - far), far);
          consider(mine[2], to - (near - from), near);
        }
      }
      const even = equalSpacing({ x, y, width, height }, others, which, SNAP);
      if (even && (!best || Math.abs(even.start - start) < Math.abs((best as { delta: number }).delta))) return round(even.start);
      if (!best) return round(start);
      const found: { at: number; delta: number; also?: number } = best;
      guides.push({ axis: which, at: found.at });
      if (found.also !== undefined) guides.push({ axis: which, at: found.also });
      return start + found.delta;
    };

    const at = {
      x: axis(x, width, box => [box.x, box.x + box.width / 2, box.x + box.width], 'x'),
      y: axis(y, height, box => [box.y, box.y + box.height / 2, box.y + box.height], 'y'),
    };
    // Asked again where it landed: lined up with something, its gaps may be equal as well.
    const gaps = (['x', 'y'] as const).flatMap(which =>
      (equalSpacing({ ...at, width, height }, others, which, 1)?.gaps ?? []).map(gap => ({
        ...gap, axis: which, at: which === 'x' ? at.y + height / 2 : at.x + width / 2,
      })));
    return { ...at, guides, gaps };
  }

  // --- 図形の追加・削除・書き換え ----------------------------------------
  //
  // These are edits to the semantics layer, which is the layer a person writes
  // by hand. They live in a context menu for the same reason the grid's row and
  // column operations do: they are used now and then, and putting them in the
  // bar would push out what is used constantly.

  const menu = createMenu(owner);
  /**
   * Drawing a line, by the steps ErCreator draws a relation with: the button,
   * the shape the line leaves, the shape it goes to. A press on the
   * background, Esc or the button again leaves without drawing one.
   */
  let connectOn = false;
  /** The shape the line starts from, once it is pressed. */
  let connecting: string | undefined;
  /** When it was pressed: the second half of a double click is not the other end. */
  let connectSince = 0;
  /** Where the pointer is while a line is drawn, in the drawing's coordinates. */
  let connectAt: { x: number; y: number; target: Element | null } | undefined;

  function setConnect(on: boolean, from?: string): void {
    connectOn = on;
    connecting = on ? from : undefined;
    connectSince = 0;
    connectAt = undefined;
    hovered = undefined;
    if (on) {
      bandModes.set(owner, false);
      showBandMode();
      pick([]);
      stage.focus({ preventScroll: true });
    }
    root.classList.toggle('dp-canvas-connecting', on);
    connectBadge.hidden = !on;
    connectBadge.textContent = connecting === undefined
      ? t('diagram.canvas.connectStart') : t('diagram.canvas.connectFrom', { id: connecting });
    const button = root.querySelector('.dp-canvas-connect-button');
    button?.classList.toggle('dp-canvas-on', on);
    button?.setAttribute('aria-pressed', String(on));
    describe();
    paint();
  }

  /** A press while a line is drawn: its start, its end, or — on nothing — the end of drawing it. */
  function connectPress(id: string | undefined, at: number): void {
    if (id === undefined) { setConnect(false); return; }
    if (connecting === undefined) {
      setConnect(true, id);
      connectSince = at;
      return;
    }
    // The same shape again is a line back to itself, but not by a double click.
    if (id === connecting && at - connectSince < 500) return;
    const from = connecting;
    setConnect(false);
    options.apply(() => connectNodes(file, source, from, id), [id]);
  }

  /**
   * The shape a line could start from or go to at a point: the one pressed,
   * or the smallest one within a few pixels. A lane is the background here,
   * and a line that joins nothing is no end for one.
   */
  function connectable(target: Element | null, at: { x: number; y: number }): string | undefined {
    const ends = file.nodes.filter(node => node.lane !== true && node.shape !== 'line');
    const pressed = target?.closest('[data-node]')?.getAttribute('data-node');
    const direct = ends.find(node => node.id === pressed);
    if (direct && direct.shape !== 'group') return direct.id;
    const near = 8 / scale();
    let best: { id: string; size: number } | undefined;
    for (const node of ends) {
      const box = laid.boxes.get(node.id);
      if (!box || drawing.querySelector(`[data-node="${cssEscape(node.id)}"]`)?.closest('.dp-unseen')) continue;
      const room = node.shape === 'group' ? 0 : near;
      if (at.x < box.x - room || at.x > box.x + box.width + room
        || at.y < box.y - room || at.y > box.y + box.height + room) continue;
      const size = box.width * box.height;
      if (!best || size < best.size) best = { id: node.id, size };
    }
    return best?.id;
  }

  stage.addEventListener('contextmenu', event => {
    event.preventDefault();
    event.stopPropagation();
    if (connectOn) setConnect(false);
    menuPoint = pointOn(event);
    const target = event.target as Element | null;
    // A step's number: what is done to the steps picked, this one among them.
    const onStepTab = target?.closest('.dp-canvas-step')?.getAttribute('data-step');
    if (onStepTab !== undefined && onStepTab !== null) {
      const row = Number(onStepTab);
      if (!stepPick || row < stepPick.from || row > stepPick.to) reachStep(row, row);
      menu.open(event.clientX, event.clientY, stepItems());
      return;
    }
    const corner = target?.closest('.dp-canvas-bend')?.getAttribute('data-bend');
    if (corner !== undefined && corner !== null) {
      menu.open(event.clientX, event.clientY, [
        { label: t('diagram.canvas.dropCorner'), run: () => dropCorner(Number(corner)) },
        { label: t('diagram.canvas.straighten'), run: () => dropCorner('all') },
      ]);
      return;
    }
    const under = underPointer(event);
    const overShape = under.shape ?? under.rule;
    const onLine = under.line;
    if (onLine !== undefined) {
      pickLine(onLine);
      const items = lineItems(onLine);
      if (items.length > 0) menu.open(event.clientX, event.clientY, [...items, { ...copyItem(), separated: true }]);
      return;
    }
    if (overShape === undefined || overShape === null) {
      menu.open(event.clientX, event.clientY, addItems(event));
      return;
    }
    if (!picked.includes(overShape)) pick([overShape]);
    // Right clicking a row is about that row, the same as pressing it.
    const onRow = rowAt(overShape, pointOn(event));
    if (onRow !== undefined) { pickRow({ id: overShape, index: onRow }); paint(); describe(); }
    menu.open(event.clientX, event.clientY, [...shapeItems(overShape), { ...copyItem(), separated: true }]);
  });

  /**
   * Where the dragged shape would land in the container that holds it.
   *
   * Only while the pointer is still inside that container, and only when one
   * shape is being dragged: moving several at once is moving them somewhere
   * else, which is what a pin is for.
   */
  function landing(
    id: string, at: { x: number; y: number },
  ): { container: string; cells: string[][]; mark: Box; into: boolean } | undefined {
    if (picked.length !== 1) return undefined;
    const form = formRow(id);
    if (form) return rowLanding(form.grid, form.row, at);
    const held = containerOf(file).get(id);
    // Its own container while it is in one — dropping inside is reordering.
    // Otherwise whichever container the pointer is over: that gesture is how
    // a shape gets into an arrangement in the first place.
    const name = held ?? openTo(id, at);
    const container = name === undefined ? undefined : file.containers.get(name);
    const box = name === undefined ? undefined : laid.boxes.get(name);
    if (!container || !box || name === undefined) return undefined;
    if (at.x < box.x || at.x > box.x + box.width || at.y < box.y || at.y > box.y + box.height) {
      return undefined;
    }
    const found = dropInto(container, box, one => laid.boxes.get(one), id, at, laid.holes);
    return found ? { container: name, ...found, into: held === undefined } : undefined;
  }

  /**
   * Where a row of a form would go: between the rows the pointer is between.
   * The row moves whole, so the label stays with its input.
   */
  function rowLanding(
    grid: NonNullable<ReturnType<typeof file.containers.get>>, from: number, at: { x: number; y: number },
  ): { container: string; cells: string[][]; mark: Box; into: boolean } | undefined {
    const area = laid.boxes.get(grid.id);
    if (!area || at.x < area.x || at.x > area.x + area.width || at.y < area.y || at.y > area.y + area.height) {
      return undefined;
    }
    const spans = grid.cells.map(cells => {
      const boxes = cells.filter(cell => cell !== '.').map(cell => laid.boxes.get(cell)).filter(one => one !== undefined);
      return boxes.length === 0 ? undefined
        : { top: Math.min(...boxes.map(one => one.y)), bottom: Math.max(...boxes.map(one => one.y + one.height)) };
    });
    let to = spans.findIndex(span => span !== undefined && at.y < (span.top + span.bottom) / 2);
    if (to < 0) to = grid.cells.length;
    // Dropped where it is — above or below itself — is no move.
    if (to === from || to === from + 1) return undefined;
    const cells = grid.cells.map(row => [...row]);
    const [row] = cells.splice(from, 1);
    cells.splice(to > from ? to - 1 : to, 0, row!);
    const edge = to < spans.length ? spans[to]?.top ?? area.y : spans[spans.length - 1]?.bottom ?? area.y + area.height;
    const gap = to < spans.length ? -grid.gap.y / 2 : grid.gap.y / 2;
    return {
      container: grid.id, cells, into: false,
      mark: { x: area.x + grid.pad, y: edge + gap - 1.5, width: area.width - grid.pad * 2, height: 3, z: area.z, lines: [] },
    };
  }

  /**
   * The container a shape would be dropped into: the innermost one under the
   * pointer that is not the shape itself, nor anything the shape holds.
   *
   * Innermost because that is the one the pointer is actually over — every
   * container of a screen sits inside the frame, and "into the frame" is never
   * what somebody aiming at a row of a form meant. A container cannot go into
   * itself, and a tab control takes nothing this way: what the pointer is over
   * there is the page, not the strip.
   */
  function openTo(id: string, at: { x: number; y: number }): string | undefined {
    const held = containerOf(file);
    const inside = (name: string): boolean => {
      for (let one: string | undefined = name, depth = 0; one !== undefined && depth < 32; depth++) {
        if (one === id) return true;
        one = held.get(one);
      }
      return false;
    };
    const depthOf = (name: string): number => {
      let depth = 0;
      for (let one = held.get(name); one !== undefined && depth < 32; one = held.get(one)) depth++;
      return depth;
    };
    let found: string | undefined;
    for (const [name, container] of file.containers) {
      if (container.kind === 'tabs' || name === id || inside(name)) continue;
      const box = laid.boxes.get(name);
      if (!box || at.x < box.x || at.x > box.x + box.width) continue;
      if (at.y < box.y || at.y > box.y + box.height) continue;
      if (found === undefined || depthOf(name) > depthOf(found)) found = name;
    }
    return found;
  }

  /** Which row of a listing the pointer is on, if any. */
  function rowAt(id: string, at: { x: number; y: number }): number | undefined {
    const held = listingOf(id);
    const box = boxOf(id);
    if (!held || !box) return undefined;
    // The far edge belongs to the next row, not to both: rows touch, and a
    // press on the line between two of them has to mean one of them.
    const found = rowBoxes(held.icon, box, held.items, held.across)
      .findIndex(one => one !== undefined
        && at.x >= one.x && at.x < one.x + one.width
        && at.y >= one.y && at.y < one.y + one.height);
    return found < 0 ? undefined : found;
  }

  /**
   * Where the branch starting at a row ends: the first row after it that is
   * not nested under it. A row with nothing under it is a branch of one.
   */
  function branch(items: readonly Item[], at: number): number {
    const depth = items[at]?.depth ?? 0;
    let end = at + 1;
    while (end < items.length && items[end]!.depth > depth) end += 1;
    return end;
  }

  /** Moves a whole branch one step in or out, keeping its own shape. */
  function deepen(items: Item[], at: number, by: number): Item[] {
    const end = branch(items, at);
    for (let i = at; i < end; i += 1) {
      items[i] = { ...items[i]!, depth: items[i]!.depth + by };
    }
    return items;
  }

  /**
   * One change to the rows of the picked listing. The whole list is handed to
   * the edit, which writes the block back as one byte range; what the author
   * is told is "the list changed", because that is what happened.
   */
  function changeRows(
    make: (items: Item[], at: number) => { items: Item[]; at: number } | undefined,
  ): void {
    const current = row;
    const held = listingOf(current?.id);
    if (!current || !held) return;
    const next = make([...held.items], current.index);
    if (!next) return;
    pickRow(next.items.length === 0
      ? undefined
      : { id: current.id, index: Math.max(0, Math.min(next.at, next.items.length - 1)) });
    options.apply(() => setItems(file, source, current.id, next.items), [current.id]);
  }

  /**
   * A row at the end of a listing, when no row is pressed.
   *
   * A listing with no rows draws the picture it came with and has nothing to
   * press, so without this there is no way to write the first row from the
   * canvas at all. The new row takes the depth of the one above it: a flat
   * list is the same either way, and in a tree it carries on the branch the
   * reader was just looking at rather than starting a new one.
   */
  /**
   * A row under the picked one, with what is nested under that one kept with
   * it — or, with no row pressed, a row at the bottom: a listing with no rows
   * at all has nothing to press, which is how one gets its first.
   */
  function addRowHere(): void {
    repeats.set(owner, { kind: 'row' });
    if (row === undefined) { addRow(); return; }
    changeRows((items, at) => {
      const after = branch(items, at);
      items.splice(after, 0, {
        text: rowWords(listingOf(row?.id)?.icon).fresh, depth: items[at]?.depth ?? 0, closed: false, picked: false,
      });
      return { items, at: after };
    });
  }

  /** The picked row goes, and what is nested under it with it. */
  function dropRowHere(): void {
    changeRows((items, at) => {
      items.splice(at, branch(items, at) - at);
      return { items, at: Math.max(0, at - 1) };
    });
  }

  function addRow(): void {
    const now = listingNow();
    if (!now) return;
    const items: Item[] = [...now.held.items, {
      text: rowWords(now.held.icon).fresh, depth: now.held.items[now.held.items.length - 1]?.depth ?? 0,
      closed: false, picked: false,
    }];
    pickRow({ id: now.id, index: items.length - 1 });
    options.apply(() => setItems(file, source, now.id, items), [now.id]);
  }

  /** Where a new shape goes: under the drawing, in the file's own numbers. */
  function emptySpot(): { x: number; y: number } {
    const boxes = [...laid.boxes.values()];
    if (boxes.length === 0) return { x: 0, y: 0 };
    return {
      x: round(Math.min(...boxes.map(b => b.x)) - laid.origin.x),
      y: round(Math.max(...boxes.map(b => b.y + b.height)) - laid.origin.y + 24),
    };
  }

  /** What can be done to a connection: straighten it, or take it away. */
  function lineItems(name: string): MenuItem[] {
    const edge = lineOf(name)?.edge;
    if (!edge) return [];
    const bent = (file.bends.get(name)?.points.length ?? 0) > 0;
    const pinned = file.layout.has(edge.from) || file.layout.has(edge.to);
    const own = file.bends.get(name);
    const now = own?.points.length === 0 ? own.route : undefined;
    return [
      { label: t('diagram.canvas.editLineText'), run: () => beginLineText(name) },
      {
        label: t('diagram.canvas.connector'),
        items: CONNECTORS.map((connector): MenuItem => ({
          label: t(`diagram.canvas.connector.${CONNECTOR_NAMES[connector]}`),
          icon: lineIcon(CONNECTOR_NAMES[connector]),
          disabled: connectorOf(edge) === connector,
          run: () => options.apply(() => setConnector(file, source, edge.from, edge.to, connector), [], name),
        })),
      },
      ...(bent ? [{
        label: t('diagram.canvas.straighten'),
        run: () => dropCorner('all'),
      }] : []),
      ...(file.mode === 'free' && !bent && pinned ? [{
        label: t('diagram.canvas.squareLine'),
        run: () => options.apply(() => straightenLines(file, source, laid, [name]), [], name),
      }] : []),
      ...(file.mode === 'free' ? [{
        label: t('diagram.canvas.route'),
        items: ([undefined, 'straight', 'avoid'] as const).map((route): MenuItem => ({
          label: t(`diagram.canvas.route.${route ?? 'default'}`),
          disabled: !bent && now === route,
          run: () => options.apply(() => setLineRoute(file, source, edge.from, edge.to, route), [], name),
        })),
      }] : []),
      {
        label: t('diagram.canvas.deleteLine'),
        separated: bent,
        run: () => options.apply(() => disconnectNodes(file, source, edge.from, edge.to), []),
      },
    ];
  }

  /**
   * The menu a right click would open on what is picked — a shape, a
   * connection, or the drawing itself — for whoever has no right button to
   * click: a finger, or somebody who never thought to try it.
   */
  function pickedItems(): MenuItem[] {
    const id = primary();
    const own = id !== undefined ? shapeItems(id) : line !== undefined ? lineItems(line) : [];
    return [...own, ...drawingItems().map((item, index) => ({ ...item, separated: index === 0 && own.length > 0 }))];
  }

  /** Every shape on offer, each as `item` makes it: the palette, and the rest of the flowchart set one step in. */
  function paletteMenu(item: (shape: PaletteShape) => MenuItem): MenuItem[] {
    return [
      ...PALETTE.map((shape): MenuItem => ({ ...item(shape), separated: shape === 'parallelogram' })),
      { label: t('diagram.canvas.moreFlowShapes'), icon: shapeIcon('documents'), items: MORE_FLOW.map(item) },
    ];
  }

  /** The shapes of the palette, put where the pointer was or beside what is picked. */
  function paletteItems(event?: MouseEvent): MenuItem[] {
    return paletteMenu((shape): MenuItem => ({
      label: t(`diagram.shape.${shape}`),
      icon: shapeIcon(shape),
      run: () => addShape(shape, event),
    }));
  }

  function addItems(event?: MouseEvent): MenuItem[] {
    return [
      ...paletteItems(event),
      ...drawingItems().map((item, index) => ({ ...item, separated: index === 0 })),
    ];
  }

  /**
   * Everything that can be put on the drawing. A screen — a drawing that
   * names a library of parts — leads with its parts and keeps the plain
   * shapes one step in. Any other drawing is drawn in shapes first, a
   * flowchart as much as a network: the shapes lead, and the screen parts
   * and the pictures come after, a step in.
   */
  function everythingItems(event?: MouseEvent): MenuItem[] {
    if (file.mode === 'free' && file.library.size > 0) {
      const parts = partItems(event);
      return [...parts, { label: t('diagram.canvas.shapes'), icon: shapeIcon('rect'), separated: true, items: paletteItems(event) },
        ...addPictureItems(event)];
    }
    const screen: MenuItem[] = file.mode === 'free'
      ? [{ label: t('diagram.canvas.screenParts'), items: partItems(event, false) }]
      : [];
    // After the plain shapes rather than at the foot of a list longer than the screen.
    const shapes = paletteItems(event);
    const second = shapes.findIndex((item, index) => index > 0 && item.separated);
    shapes.splice(second < 0 ? shapes.length : second, 0, ...addPictureItems(event));
    return [...shapes, ...[...screen, ...stencilItems(event)].map((item, index) => ({ ...item, separated: index === 0 }))];
  }

  /**
   * Gives the picked shape another name, and its item in the item table
   * with it — the table knows the item by the shape's name.
   */
  function rename(was: string, now: string): void {
    options.apply(() => {
      const edit = renameNode(file, source, was, now);
      const table = options.itemSource;
      const also = table === undefined || file.itemTable === undefined ? undefined : renameItemId(file, table, was, now);
      return also ? { ...edit, also } : edit;
    }, picked.map(one => (one === was ? now : one)));
  }

  /** What can be done about the screen's item table as a whole, if anything. */
  function tableItems(): MenuItem[] {
    if (file.itemTable !== undefined) return options.itemSource !== undefined ? [syncItem()] : [];
    // Offered for any screen, items or not yet: a table made before the
    // items are drawn fills as they are, with "match".
    if (options.newItemTable === undefined || file.mode !== 'free') return [];
    return [{ label: t('diagram.canvas.makeItemTable'), run: makeItemTable }];
  }

  /**
   * Makes the screen's item table and names it in the screen: the file first,
   * already listing the items, so the screen is drawn with it the moment the
   * line that names it is written.
   */
  function makeItemTable(): void {
    const made = options.newItemTable!;
    const refused = made.create(newItemTable(file, locale));
    if (refused !== undefined) { options.onError?.(refused); return; }
    options.apply(() => linkItemTable(file, source, made.path), [...picked]);
  }

  /**
   * What the item table says about one shape, changed from the screen. Each
   * writes one line of the table and nothing of the drawing: the table is
   * where required and alignment are written, so it is where they change.
   */
  function itemListItems(shape: string): MenuItem[] {
    const table = options.itemSource!;
    // A cell of a table's column is that column's item.
    const id = itemOfShape(file, shape);
    const link = file.itemLinks?.links.get(id);
    const out: MenuItem[] = [];
    if (link) {
      out.push({
        label: link.required ? t('diagram.canvas.itemOptional') : t('diagram.canvas.itemRequired'),
        run: () => options.apply(() => setItemCell(file, table, id, 'required', !link.required), [shape]),
      });
      const sides = ['left', 'center', 'right', undefined] as const;
      out.push({
        label: t('diagram.canvas.itemAlign'),
        items: sides.map((side): MenuItem => ({
          label: t(side === undefined ? 'diagram.canvas.itemAlignPart' : `diagram.canvas.itemAlign.${side}`),
          run: () => options.apply(() => setItemCell(file, table, id, 'align', side), [shape]),
        })),
      });
    }
    out.push({ ...syncItem(), separated: link !== undefined });
    return out;
  }

  /** Lists the screen's items in its table, in the screen's order. */
  function syncItem(): MenuItem {
    const table = options.itemSource!;
    return {
      label: t('diagram.items.synced'),
      run: () => options.apply(() => {
        const edit = syncItemTable(file, table);
        if (!edit) throw new DiagramEditError(dgm('diagram.items.inStep'));
        return edit;
      }, [...picked]),
    };
  }

  /**
   * The parts library, on its own list. There are many of them and they are
   * pictures of particular things, so putting them among the shapes would bury
   * "四角" under a hundred routers.
   *
   * One row per kind, each opening the pictures of that kind. The whole set is
   * longer than a screen, and a screen's worth of scrolling is what the reader
   * pays whether the list is labelled or not; a row per kind is as long as the
   * number of kinds, and only the kind that was picked is ever shown.
   */
  /**
   * What can be put on this drawing, as a menu.
   *
   * A drawing that uses a parts library is written in that library's words —
   * `textbox`, `primary`, `checked` — so that is what the menu offers. The
   * pictures shipped with the tool are the answer only for a drawing with no
   * library to speak of, such as a network diagram.
   */
  function partItems(event?: MouseEvent, pictures = true): MenuItem[] {
    // A screen drawn with no library still wants a text box and a button,
    // which are no pictures: the shipped library's parts are offered, and the
    // first one put on it names that library in the file. The pictures stay
    // after them, for a drawing that is not a screen.
    const drawing = file.library.size > 0 ? { file, source } : file.mode === 'free' ? shipped() : undefined;
    if (!drawing) return pictures ? stencilItems(event) : [];
    const items = libraryItems(name => addPart(name, event, true, drawing), undefined, drawing.file);
    // An input comes with its label. For the odd one that should not, the
    // same parts again, as they are.
    if (drawing.file.mode === 'free' && [...drawing.file.library.keys()].some(name => isInputPart(name, drawing.file))) {
      items.push({
        label: t('diagram.canvas.addBare'), separated: true,
        items: libraryItems(name => addPart(name, event, false, drawing), undefined, drawing.file),
      });
    }
    // The pictures stay on a drawing that names a library too: putting one
    // screen part on it wrote the `use` line, and that is no reason for the
    // network pictures to be gone from it.
    if (pictures) items.push(...stencilItems(event).map((item, index) => ({ ...item, separated: index === 0 })));
    return items;
  }

  /**
   * The drawing as it would be with the shipped parts named — for a screen
   * that names no library, worked out on the text it will have once the
   * `use` line is written.
   */
  function shipped(): { file: DiagramFile; source: string } {
    const text = withLibrary(source, DEFAULT_LIBRARY);
    return { file: withParts(parseDiagram(text), () => undefined), source: text };
  }

  /**
   * An edit worked out on `drawing`, written as one change to the file as it
   * is: the `use` line a shipped part needs comes with the part.
   */
  function onFile(drawing: { file: DiagramFile; source: string }, edit: Edit): Edit {
    if (drawing.source === source) return edit;
    // Worked out on the text read as LF, written back in the file's own line
    // endings: a range measured on the one and applied to the other lands as
    // many bytes early as there are line breaks before it — and a CRLF file
    // ended up with its `free {` written twice.
    const after = applyEdit(drawing.source, edit);
    const written = source.includes('\r\n') ? after.replace(/\r?\n/g, '\r\n') : after;
    return editBetween(source, written, edit.phrase ?? dgm('diagram.did.addPart'));
  }

  /**
   * Whether a part of the library is an input, which is drawn with a label.
   * A group of radio buttons is not given one: its caption, set in its frame,
   * is its label.
   */
  function isInputPart(name: string, drawing: DiagramFile = file): boolean {
    const style = drawing.library.get(name)?.style;
    if (style?.get('icon')?.trim() === 'ui/radios') return false;
    return INPUTS.has(style?.get('item')?.trim().toLowerCase() ?? '');
  }

  /**
   * Adds an input with its label, next to what is picked, and opens the
   * label's words: what the field is called is the next thing anyone does.
   */
  function addInput(name: string, event?: MouseEvent, drawing = { file, source }): void {
    const near = picked.length === 1 ? picked[0] : undefined;
    let added: AddedField;
    try {
      added = addField(drawing.file, drawing.source, {
        // The point is where it goes only when what is picked has no
        // arrangement to put it in.
        part: name, label: t('diagram.new.label'), near,
        at: event ? pointIn(event) : besidePicked() ?? emptySpot(),
      });
    } catch (error) {
      if (error instanceof DiagramEditError) { options.onError?.(describeEdit(error)); return; }
      throw error;
    }
    textPicks.set(owner, added.label);
    options.apply(() => onFile(drawing, added.edit), [added.item]);
  }

  /** Gives an input a label, and opens its words. */
  function labelInput(id: string): void {
    let added: AddedField;
    try {
      added = addLabel(file, source, id, t('diagram.new.label'));
    } catch (error) {
      if (error instanceof DiagramEditError) { options.onError?.(describeEdit(error)); return; }
      throw error;
    }
    textPicks.set(owner, added.label);
    options.apply(() => added.edit, [id]);
  }

  function stencilItems(event?: MouseEvent): MenuItem[] {
    const kinds = new Map<string, MenuItem[]>();
    for (const part of stencilParts(locale)) {
      // A picture that holds rows is placed as the drawing's own part drawn
      // with it, when there is one: only a part can be given its rows.
      const holder = isListing(part.name)
        ? [...file.library].find(([, one]) => one.style.get('icon')?.trim() === part.name)?.[0]
        : undefined;
      const one: MenuItem = {
        label: part.label,
        icon: partIcon(part.body),
        run: () => (holder === undefined ? addShape('text', event, part.name, part.label) : addPart(holder, event, false)),
      };
      const kind = kinds.get(part.group);
      if (kind) kind.push(one);
      else kinds.set(part.group, [one]);
    }
    const menus = [...kinds].map(([group, items]): MenuItem => ({ label: group, items }));
    // The repository's own icons first: they are why this project has a set.
    const own = projectIcons(name => addShape('text', event, name, name));
    if (own) menus.unshift(own);
    // A zone — the frame round a LAN or a DMZ — goes with the pictures: it is
    // what a network drawing puts them in. A drawing laid out by its flow has
    // nowhere to pin one.
    if (file.mode === 'free') {
      menus.push({
        label: t('diagram.canvas.addZone'),
        icon: shapeIcon('group'),
        run: () => addZoneHere(event),
      });
    }
    return menus;
  }

  /**
   * The repository's icons (`.docpresenter/icons.yml`) as a menu of their
   * own, each drawn small with its own picture; undefined when it has none.
   */
  function projectIcons(run: (name: string) => void, current?: string): MenuItem | undefined {
    const icons = [...file.icons ?? []];
    const register = options.registerIcon;
    if (icons.length === 0 && register === undefined && options.registerIconFolder === undefined) return undefined;
    // A picture of the repository named here, and put on the drawing at once:
    // the drawing's text has not changed, only the list of names has.
    const folder = options.registerIconFolder;
    const adding: MenuItem[] = [
      ...(register === undefined ? [] : [{
        label: t('diagram.canvas.registerIcon'),
        separated: icons.length > 0,
        run: () => { void register().then(name => { if (name !== undefined) run(name); }); },
      }]),
      ...(folder === undefined ? [] : [{
        label: t('diagram.canvas.registerIconFolder'),
        separated: register === undefined && icons.length > 0,
        run: () => { void folder(); },
      }]),
    ];
    return {
      label: t('diagram.canvas.projectIcons'),
      items: [...icons.map(([name, path]): MenuItem => {
        const href = options.picture?.(path);
        return {
          label: name,
          icon: href === undefined ? shapeIcon('rect')
            : `<svg viewBox="0 0 18 16" width="18" height="16" aria-hidden="true"><image href="${href.replace(/"/g, '&quot;')}" x="1" y="0" width="16" height="16" preserveAspectRatio="xMidYMid meet"/></svg>`,
          disabled: name === current,
          run: () => run(name),
        };
      }), ...adding],
    };
  }

  /**
   * The library's parts, under the headings the library wrote them under.
   *
   * Forty parts in one list is a list nobody reads to the end, and the author
   * of the library already divided them — the same answer the picture menu
   * gives, taken from the file instead of from this code.
   */
  function libraryItems(run: (name: string) => void, current?: string, drawing: DiagramFile = file): MenuItem[] {
    const kinds = new Map<string, MenuItem[]>();
    for (const [name, part] of drawing.library) {
      const icon = part.style.get('icon');
      const drawn = icon === undefined ? undefined : stencilArt(icon);
      const one: MenuItem = {
        label: name,
        icon: drawn ? partIcon(drawn.body) : shapeIcon(part.shape),
        disabled: name === current,
        run: () => run(name),
      };
      // A heading of the shipped library is shown in the reader's language;
      // one the author wrote is the author's own words, and stays as written.
      const shipped = part.group === undefined ? undefined : DEFAULT_GROUPS[part.group];
      const group = part.group === undefined ? t('diagram.stencil.group.other')
        : shipped ? t(shipped as never) : part.group;
      const kind = kinds.get(group);
      if (kind) kind.push(one);
      else kinds.set(group, [one]);
    }
    return [...kinds].map(([group, items]): MenuItem => ({ label: group, items }));
  }

  /** Adds a shape written as one of the library's parts — an input with its label, unless told not to. */
  function addPart(name: string, event?: MouseEvent, labelled = true, drawing = { file, source }): void {
    repeats.set(owner, { kind: 'part', name, labelled });
    // A table's columns have their headings for labels: what is put in one is
    // the part alone, in a cell, not a field with words of its own beside it.
    const one = picked.length === 1 ? picked[0]! : undefined;
    const inTable = one !== undefined && tableOf(drawing.file, one) !== undefined;
    if (labelled && !inTable && drawing.file.mode === 'free' && isInputPart(name, drawing.file)) {
      addInput(name, event, drawing);
      return;
    }
    const into = beside();
    const at = file.mode === 'free' && !into
      ? (event ? pointIn(event) : besidePicked() ?? emptySpot())
      : undefined;
    options.apply(
      () => onFile(drawing, addNode(drawing.file, drawing.source, { shape: 'rect', text: '', at, part: name, into })),
      [nextShapeId(drawing.file, 'part', name)],
    );
  }

  function addShape(
    shape: ShapeKind, event?: MouseEvent, icon?: string, text = t('diagram.new.shape'),
  ): void {
    repeats.set(owner, { kind: 'shape', shape, icon, text });
    const into = beside();
    // A freely placed drawing has no engine to decide where a shape goes, so
    // the new one is pinned: at the pointer if it came from the drawing, under
    // the shape picked, or under the drawing. Unless something in an
    // arrangement is picked — then the arrangement is the engine, and it says where.
    const at = file.mode === 'free' && !into
      ? (event ? pointIn(event) : besidePicked() ?? emptySpot())
      : undefined;
    // A swim's shape goes in a cell: the one under the pointer, the one under
    // what is picked, or a new row at the bottom of the first lane.
    const cell = file.grid ? newCell(event) : undefined;
    // Selected as soon as it exists, so the next gesture — dragging it, or
    // typing over its text — lands on the shape just added.
    options.apply(
      () => addNode(file, source, { shape, text, at, icon, into, cell }),
      [nextShapeId(file, icon === undefined ? shape : 'part', icon)],
    );
  }

  /** The cell of a swim's table a point is in; a row past the last for a point under the table. */
  function cellAt(point: { x: number; y: number }): CellAt | undefined {
    const cells = laid.cells;
    if (!cells) return undefined;
    const column = cells.columns.findIndex(one => point.x >= one.start && point.x < one.end);
    if (column < 0) return undefined;
    const row = cells.rows.findIndex(one => point.y >= one.start && point.y < one.end);
    if (row >= 0) return { row, column };
    const last = cells.rows[cells.rows.length - 1];
    return !last || point.y >= last.end ? { row: cells.rows.length, column } : undefined;
  }

  /** The box of a cell, on screen; a row past the last is as tall as a short one. */
  function cellBox(at: CellAt): Box | undefined {
    const cells = laid.cells;
    const column = cells?.columns[at.column];
    if (!cells || !column) return undefined;
    const row = cells.rows[at.row];
    const last = cells.rows[cells.rows.length - 1];
    const top = row?.start ?? last?.end ?? 0;
    const bottom = row?.end ?? top + 72;
    return { x: column.start, y: top, width: column.end - column.start, height: bottom - top, z: 0, lines: [] };
  }

  /** Where a new shape goes in a swim. */
  function newCell(event?: MouseEvent): CellAt {
    const pointed = event ? cellAt(pointOn(event)) : undefined;
    if (pointed) return pointed;
    const one = primary();
    const from = one === undefined ? undefined : cellOf(file, one);
    if (from) return { row: from.row + 1, column: from.column };
    return { row: file.grid?.rows.length ?? 0, column: 0 };
  }

  /**
   * Where a new shape goes when something is picked: into the same container,
   * next to it.
   *
   * Somebody who picked the third field of a form and asked for another one
   * wants a fourth field, not a shape pinned on top of the drawing that then
   * has to be dragged in. A container picked itself takes it at the end —
   * that is the one gesture there is for "put something in here".
   */
  function beside(): { container: string; after?: string } | undefined {
    const one = picked.length === 1 ? picked[0] : undefined;
    if (one === undefined || file.mode !== 'free') return undefined;
    if (file.containers.has(one) && file.containers.get(one)?.kind !== 'tabs') {
      return { container: one };
    }
    const held = containerOf(file).get(one);
    // A shape with a pin was taken out of the arrangement on purpose; what is
    // added beside it belongs where it is, not where it came from.
    return held !== undefined && !file.layout.has(one)
      ? { container: held, after: one } : undefined;
  }

  /**
   * The point a press landed on, in the file's coordinates — what a pin holds.
   * Everything drawn on screen uses `pointOn` instead: the drawing is laid out
   * with a shift applied, and mixing the two puts the band and the line's ends
   * that shift away from the pointer.
   */
  function pointIn(event: MouseEvent): { x: number; y: number } {
    const rect = drawing.getBoundingClientRect();
    const factor = scale();
    return {
      x: round((event.clientX - rect.left) / factor - laid.origin.x),
      y: round((event.clientY - rect.top) / factor - laid.origin.y),
    };
  }

  /**
   * The picked shapes as the things they are parts of. A label and its input
   * are one field, held in a stack of their own: picking several fields by
   * dragging a band round them picks their labels and inputs, and stacking
   * those would try to pull each out of its own field. So each is taken as
   * its field, and a shape whose container is picked too goes with it.
   */
  function wholes(ids: readonly string[]): string[] {
    const held = containerOf(file);
    const out: string[] = [];
    for (const one of ids) {
      const field = fieldOf(file, one);
      const whole = field && field.kind !== 'left' ? field.container : one;
      if (!out.includes(whole)) out.push(whole);
    }
    return out.filter(one => {
      for (let at = held.get(one), depth = 0; at !== undefined && depth < 64; at = held.get(at), depth++) {
        if (out.includes(at)) return false;
      }
      return true;
    });
  }

  /** The shapes given, as a copy: the drawing as it is now, and where they are drawn in it. */
  function snapshot(ids: readonly string[]): Copied {
    const places = new Map([...laid.boxes].map(([key, box]) =>
      [key, { ...box, x: box.x - laid.origin.x, y: box.y - laid.origin.y }]));
    return { file, source, ids: [...ids], places };
  }

  /** Writes a copy into this drawing, moved by `by`, and picks what was made. */
  function paste(copied: Copied, by: { x: number; y: number }, cells?: { row: number; column: number }): void {
    if (file.mode !== 'free' && file.mode !== 'flow' && !file.grid) return;
    let made: { edit: Edit; ids: string[] };
    try {
      // A swim places a shape by the step and lane it is written in: the copy
      // goes to cells, `cells` away, or down its lanes to empty steps.
      made = file.grid
        ? duplicateInSwim(file, source, copied, cells)
        : duplicateNodes(file, source, copied, { x: Math.round(by.x), y: Math.round(by.y) });
    } catch (error) {
      if (error instanceof DiagramEditError) { options.onError?.(describeEdit(error)); preview = undefined; paint(); return; }
      throw error;
    }
    options.apply(() => made.edit, made.ids);
  }

  /** The mark beside a colour in a menu: a square of it, or a struck one for none. */
  function swatchIcon(colour: string): string {
    return colour === 'none'
      ? '<svg viewBox="0 0 16 16" width="16" height="16"><rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="#888"/><line x1="3" y1="13" x2="13" y2="3" stroke="#b3261e"/></svg>'
      : `<svg viewBox="0 0 16 16" width="16" height="16"><rect x="2.5" y="2.5" width="11" height="11" fill="${colour}" stroke="#888"/></svg>`;
  }

  /**
   * The colours past the ready ones: those chosen last, those this drawing
   * uses, and a window to mix any other in.
   */
  function moreColours(title: string, now: string | undefined, choose: (colour: string) => void): MenuItem[] {
    const used = coloursIn(file, source);
    const list = (colours: readonly string[]): MenuItem[] => colours.map(colour => ({
      label: colour, icon: swatchIcon(colour), disabled: now?.toLowerCase() === colour, run: () => choose(colour),
    }));
    return [
      ...(recentColours().length > 0 ? [{ label: t('diagram.canvas.recentColours'), separated: true, items: list(recentColours()) }] : []),
      ...(used.length > 0 ? [{ label: t('diagram.canvas.usedColours'), separated: recentColours().length === 0, items: list(used) }] : []),
      {
        label: t('diagram.canvas.otherColour'),
        run: () => openColourPicker({
          owner, title, locale, initial: now, recent: recentColours(), used,
          onPick: colour => {
            // The file changed while the window was open: this canvas holds
            // the text of before, and an edit of that would land anywhere.
            if (!root.isConnected) { options.onError?.(t('diagram.canvas.colourStale')); return; }
            choose(colour);
          },
          onClose: () => stage.focus({ preventScroll: true }),
        }),
      },
    ];
  }

  /**
   * The colours of a shape: its fill, its outline and its words, each a short
   * row of ready colours, "none", and the way back to what the theme or the
   * part says. They are written to the style section, where a hand-written
   * `{ fill: … }` would go — the menu is a way to write it, not a second
   * place for colours to live.
   */
  function colourItems(id: string): MenuItem {
    type Swatch = readonly [string, string];
    const FILLS: readonly Swatch[] = [
      ['#ffffff', 'white'], ['#f7f8fa', 'grey'], ['#e3f2fd', 'blue'], ['#e8f5e9', 'green'],
      ['#fff8e1', 'yellow'], ['#fdecea', 'red'],
    ];
    const LINES: readonly Swatch[] = [
      ['#3a4048', 'dark'], ['#d3d7dd', 'grey'], ['#1f5fa8', 'blue'], ['#2e7d32', 'green'], ['#b3261e', 'red'],
    ];
    const TEXTS: readonly Swatch[] = [
      ['#1c1f24', 'black'], ['#ffffff', 'white'], ['#1f5fa8', 'blue'], ['#2e7d32', 'green'], ['#b3261e', 'red'],
    ];
    const node = file.nodes.find(one => one.id === id);
    const set = (property: string, value: string | undefined): void => {
      if (value !== undefined && value !== 'none') rememberColour(value);
      if (lookOf(property, id) === value) return;
      options.apply(() => setNodeStyle(file, source, id, { [property]: value }), [id]);
    };
    const row = (title: string, property: string, swatches: readonly Swatch[], none: boolean): MenuItem[] => [
      ...swatches.map(([colour, name]): MenuItem => ({
        label: t(`diagram.canvas.colour.${name}` as never), icon: swatchIcon(colour),
        disabled: lookOf(property, id) === colour,
        run: () => set(property, colour),
      })),
      ...(none ? [{
        label: t('diagram.canvas.noColour'), icon: swatchIcon('none'),
        disabled: lookOf(property, id) === 'none',
        run: () => set(property, 'none'),
      }] : []),
      ...moreColours(title, lookOf(property, id), colour => set(property, colour)),
      {
        label: t('diagram.canvas.defaultColour'), separated: true,
        disabled: lookOf(property, id) === undefined,
        run: () => set(property, undefined),
      },
    ];
    return {
      label: t('diagram.canvas.colours'), separated: true,
      disabled: node?.shape === 'line',
      items: [
        { label: t('diagram.canvas.fillColour'), items: row(t('diagram.canvas.fillColour'), 'fill', FILLS, true) },
        { label: t('diagram.canvas.lineColour'), items: row(t('diagram.canvas.lineColour'), 'line', LINES, true) },
        { label: t('diagram.canvas.textColour'), items: row(t('diagram.canvas.textColour'), 'color', TEXTS, false) },
      ],
    };
  }

  /**
   * How full a gauge is, the side it fills from and the colour of the filled
   * part: `level`, `level-from` and `level-fill` in its style, written as a
   * hand would write them. Offered on a gauge only.
   */
  function gaugeItems(id: string): MenuItem[] {
    const node = file.nodes.find(one => one.id === id);
    if (node?.shape !== 'gauge') return [];
    const own = file.style.get(id);
    const set = (property: string, value: string | undefined): void => {
      if (own?.get(property) === value) return;
      options.apply(() => setNodeStyle(file, source, id, { [property]: value }), [id]);
    };
    const level = levelOf(own);
    const side = levelSideOf(own);
    const fill = own?.get('level-fill');
    const FILLS: readonly (readonly [string, string])[] = [
      ['#9cc3ea', 'blue'], ['#a5d6a7', 'green'], ['#ffe082', 'yellow'], ['#ef9a9a', 'red'], ['#d3d7dd', 'grey'],
    ];
    const paintFill = (colour: string): void => { rememberColour(colour); set('level-fill', colour); };
    return [{
      label: t('diagram.canvas.gauge'),
      items: [
        {
          label: level === undefined ? t('diagram.canvas.gaugeLevel') : t('diagram.canvas.gaugeLevelNow', { level: Math.round(level * 100) }),
          items: Array.from({ length: 11 }, (_, index): MenuItem => ({
            label: `${index * 10}%`,
            disabled: level !== undefined && Math.round(level * 100) === index * 10,
            run: () => set('level', `${index * 10}%`),
          })),
        },
        {
          label: t('diagram.canvas.gaugeFrom'),
          items: LEVEL_SIDES.map((one): MenuItem => ({
            label: t(`diagram.canvas.gaugeFrom.${one}`),
            disabled: one === side,
            // Left is what an unwritten side means: chosen, the line goes.
            run: () => set('level-from', one === 'left' ? undefined : one),
          })),
        },
        {
          label: t('diagram.canvas.gaugeFill'),
          items: [
            ...FILLS.map(([colour, name]): MenuItem => ({
              label: t(`diagram.canvas.colour.${name}` as never), icon: swatchIcon(colour),
              disabled: fill === colour,
              run: () => paintFill(colour),
            })),
            ...moreColours(t('diagram.canvas.gaugeFill'), fill, paintFill),
            { label: t('diagram.canvas.defaultColour'), separated: true, disabled: fill === undefined, run: () => set('level-fill', undefined) },
          ],
        },
      ],
    }];
  }

  /**
   * The picture a shape shows: chosen from a file, or taken away. Written as
   * the shape's `icon`, the path as the drawing writes it.
   */
  function pictureItems(id: string): MenuItem[] {
    const pick = options.pickPicture ?? (options.createPicture && (async () => {
      const chosen = await askForPicture(owner);
      const read = chosen && await readPicture(chosen);
      return read && options.createPicture!(read);
    }));
    const node = file.nodes.find(one => one.id === id);
    if (!pick || node === undefined || node.shape === 'line' || node.shape === 'group') return [];
    const own = file.style.get(id)?.get('icon');
    // Offered on a picture: the image part, or a shape already showing a file.
    // On every text box it was a line nobody wanted between the ones they do.
    if (own === undefined || (own !== 'ui/image' && !isIconPath(own) && !file.icons?.has(own))) return [];
    const items: MenuItem[] = [{
      label: t('diagram.canvas.pickPicture'),
      run: () => {
        void pick().then(path => {
          if (path === undefined) return;
          options.apply(() => setNodeStyle(file, source, id, { icon: path }), [id]);
        }).catch((error: unknown) => options.onError?.(String(error)));
      },
    }];
    if (own !== undefined && /\.(png|jpe?g|gif|svg|webp)$/i.test(own)) {
      items.push({
        label: t('diagram.canvas.dropPicture'),
        run: () => options.apply(() => setNodeStyle(file, source, id, { icon: undefined }), [id]),
      });
    }
    return items;
  }

  /**
   * One change made to each of several shapes, as one edit: each worked out on
   * the text the one before left, so their ranges never collide. A shape the
   * change does not apply to (already that part) is passed over.
   */
  function eachOf(
    ids: readonly string[], step: (now: DiagramFile, text: string, id: string) => Edit, phrase: Phrase,
  ): Edit {
    if (ids.length === 1) return step(file, source, ids[0]!);
    let text = source;
    let now: DiagramFile = file;
    let refused: unknown;
    let changed = false;
    for (const id of ids) {
      try {
        text = applyEdit(text, step(now, text, id));
        now = parseDiagram(text);
        changed = true;
      } catch (error) {
        if (!(error instanceof DiagramEditError)) throw error;
        refused = error;
      }
    }
    if (!changed) throw refused ?? new DiagramEditError(dgm('diagram.edit.noChange'));
    return editBetween(source, text, phrase);
  }

  /**
   * Where the words sit in a shape: left, centre or right. A shape the item
   * table aligns is aligned there — the table wins over the style, so writing
   * the style would change nothing on screen.
   */
  function alignItems(id: string): MenuItem[] {
    const node = file.nodes.find(n => n.id === id);
    if (!node || node.shape === 'line' || node.shape === 'group' || node.items.length > 0) return [];
    const targets = picked.filter(one => {
      const other = file.nodes.find(n => n.id === one);
      return other !== undefined && other.shape !== 'line' && other.shape !== 'group';
    });
    const current = file.style.get(id)?.get('align');
    const table = options.itemSource;
    const linked = (one: string): string | undefined => {
      if (table === undefined) return undefined;
      const item = itemOfShape(file, one);
      return file.itemLinks?.links.has(item) ? item : undefined;
    };
    const set = (side: 'left' | 'center' | 'right' | undefined): void => options.apply(() => {
      const inTable = targets.filter(one => linked(one) !== undefined);
      const inStyle = targets.filter(one => linked(one) === undefined);
      let drawingEdit: Edit | undefined;
      if (inStyle.length > 0) {
        drawingEdit = eachOf(inStyle, (_, text, one) => {
          const own = parseDiagram(text);
          return setNodeStyle(own, text, one, { align: side });
        }, dgm('diagram.did.alignText'));
      }
      let tableEdit: Edit | undefined;
      if (inTable.length > 0 && table !== undefined) {
        let text = table;
        for (const one of inTable) {
          try { text = applyEdit(text, setItemCell(file, text, linked(one)!, 'align', side)); } catch (error) {
            if (!(error instanceof DiagramEditError)) throw error;
          }
        }
        if (text !== table) {
          const first = setItemCell(file, table, linked(inTable[0]!)!, 'align', side);
          tableEdit = { ...editBetween(table, text, dgm('diagram.did.alignText')), ...(first.path === undefined ? {} : { path: first.path }) };
        }
      }
      if (drawingEdit && tableEdit) return { ...drawingEdit, also: tableEdit };
      const one = drawingEdit ?? tableEdit;
      if (!one) throw new DiagramEditError(dgm('diagram.edit.sameLook'));
      return one;
    }, [...picked]);
    const sides = ['left', 'center', 'right'] as const;
    return [{
      label: t('diagram.canvas.textAlign'),
      items: [
        ...sides.map((side): MenuItem => ({
          label: t(`diagram.canvas.textAlign.${side}`),
          icon: alignIcon(side === 'center' ? 'centre' : side),
          disabled: targets.length <= 1 && current === side,
          run: () => set(side),
        })),
        { label: t('diagram.canvas.textAlign.default'), separated: true, run: () => set(undefined) },
      ],
    }];
  }

  /**
   * Another picture for a shape that shows one of the shipped pictures — a
   * router for a switch. The screen's own controls are parts, not pictures,
   * and are changed with the part.
   */
  function iconItems(id: string): MenuItem[] {
    const icon = file.style.get(id)?.get('icon');
    const pictured = (one: string | undefined): boolean => one !== undefined
      && ((!one.startsWith('ui/') && stencilArt(one) !== undefined) || file.icons?.has(one) === true);
    if (!pictured(icon)) return [];
    const targets = picked.filter(one => pictured(file.style.get(one)?.get('icon')));
    const kinds = new Map<string, MenuItem[]>();
    for (const part of stencilParts(locale)) {
      if (part.name.startsWith('ui/')) continue;
      const one: MenuItem = {
        label: part.label,
        icon: partIcon(part.body),
        disabled: part.name === icon && targets.length <= 1,
        run: () => options.apply(() => eachOf(targets.length > 0 ? targets : [id],
          (_, text, shape) => setNodeStyle(parseDiagram(text), text, shape, { icon: part.name }), dgm('diagram.did.icon')), [...picked]),
      };
      const kind = kinds.get(part.group);
      if (kind) kind.push(one); else kinds.set(part.group, [one]);
    }
    const menus = [...kinds].map(([group, list]): MenuItem => ({ label: group, items: list }));
    const own = projectIcons(name => options.apply(() => eachOf(targets.length > 0 ? targets : [id],
      (_, text, shape) => setNodeStyle(parseDiagram(text), text, shape, { icon: name }), dgm('diagram.did.icon')), [...picked]),
    targets.length <= 1 ? icon : undefined);
    if (own) menus.unshift(own);
    return [{ label: t('diagram.canvas.changeIcon'), items: menus }];
  }

  /**
   * Keeping a shape off the screen's item table, or putting it back: `item: no`
   * in its own style. Every shape picked that is the same way goes with it.
   */
  function leaveOutItems(id: string): MenuItem[] {
    if (file.mode !== 'free') return [];
    const listed = itemShapes(file);
    const out = isLeftOut(file, id);
    if (!out && !listed.has(id)) return [];
    const targets = picked.filter(one => (out ? isLeftOut(file, one) : listed.has(one)));
    return [{
      label: t(out ? 'diagram.canvas.putBackItem' : 'diagram.canvas.leaveOutItem'),
      separated: true,
      run: () => options.apply(() => eachOf(targets.length > 0 ? targets : [id],
        (_, text, one) => setNodeStyle(parseDiagram(text), text, one, { item: out ? undefined : 'no' }),
        dgm(out ? 'diagram.did.putBackItem' : 'diagram.did.leaveOutItem')), [...picked]),
    }];
  }

  function shapeItems(id: string): MenuItem[] {
    const node = file.nodes.find(n => n.id === id);
    const items: MenuItem[] = [];
    // A table's rows and columns first: adding a row is what a table is
    // pressed for, and it should not be at the bottom of a long menu.
    const table = gridTableItems(id);
    if (table.length > 0) {
      const [first] = table;
      items.push(...(first?.items ?? [first!]).map((one, index): MenuItem => ({ ...one, separated: index === 0 ? false : one.separated === true })));
    }
    // What holds it: a stack whose members cover it can be picked from here.
    const holder = picked.length === 1 ? holderOf(id) : undefined;
    if (holder !== undefined) {
      items.push({ label: t('diagram.canvas.pickContainer', { id: holder }), separated: items.length > 0, run: () => pick([holder]) });
    }
    if (picked.length > 1) {
      // Grouping adds one line naming what is inside. Nothing moves, so the
      // drawing looks the same the moment after.
      const ids = wholes(picked);
      items.push({
        label: t('diagram.canvas.groupCount', { count: ids.length }),
        run: () => options.apply(() => groupNodes(file, source, ids, t('diagram.new.group')), ids),
      });
      // Into a new stack, in the order they are on screen. Where they are is
      // given in the file's own numbers, which is what a pin holds.
      const inFile = new Map([...laid.boxes].map(([key, box]) =>
        [key, { ...box, x: box.x - laid.origin.x, y: box.y - laid.origin.y }]));
      for (const flow of ['down', 'right'] as const) {
        items.push({
          label: t(flow === 'down' ? 'diagram.canvas.stackDown' : 'diagram.canvas.stackRight', { count: ids.length }),
          run: () => options.apply(() => stackNodes(file, source, ids, flow, inFile), ids),
        });
      }
    }
    // A shape that holds rows has no label of its own: what the menu offers is
    // the row that is picked, and only once one is.
    const held = listingOf(id);
    const onRow = held && row?.id === id ? row.index : undefined;
    const words = rowWords(held?.icon);
    items.push(
      // A line holds no words, so there is nothing for a text box to edit.
      {
        label: held ? words.edit : t('diagram.canvas.editText'),
        run: () => (onRow === undefined ? beginText(id) : beginRow(id, onRow)),
        disabled: node?.shape === 'line' || (held !== undefined && onRow === undefined),
      },
      // The rows, said in words here as well as on the small buttons of the
      // bar: a row is what a list is for, and a picture alone is easy to miss.
      ...(held ? [
        {
          label: onRow !== undefined ? words.below : held.items.length === 0 ? words.first : words.last,
          run: addRowHere,
        },
        { label: words.drop, run: dropRowHere, disabled: onRow === undefined },
        // A group of radio buttons: its choices one under another, or side by side.
        ...(held.icon === 'ui/radios' ? [{
          label: held.across ? t('diagram.canvas.radiosDown') : t('diagram.canvas.radiosAcross'),
          run: () => options.apply(
            () => setNodeStyle(file, source, id, { orientation: held.across ? undefined : 'horizontal' }), [id]),
        }] : []),
      ] : []),
      {
        label: t('diagram.canvas.connect'),
        // A group can be either end: the line runs from its frame.
        run: () => setConnect(true, id),
        disabled: picked.length > 1,
      },
    );
    items.push(...noteItems(id, node));
    items.push(...membershipItems());
    // A swim is all lanes, so a right click lands on one: the table's own
    // gestures are offered there, at the cell the click was in.
    if (node?.lane === true && file.grid) items.push(...tableItems_(menuPoint));
    else if (file.grid && cellOf(file, id) !== undefined) items.push(...laneStepItems(cellOf(file, id)!));
    // What is done to the shape itself comes first: where it stands among the
    // others, and taking it away. How it looks comes after.
    items.push(...arrangeItems(id));
    const going = withFields(picked);
    items.push({
      label: deleteLabel(going),
      separated: true,
      run: () => options.apply(() => removeNodes(file, source, going), []),
    });
    // An input goes with its label; taking the input alone is still there.
    if (going.length !== picked.length) {
      items.push({
        label: t('diagram.canvas.deleteInputOnly'),
        run: () => options.apply(() => removeNodes(file, source, [...picked]), []),
      });
    }
    items.push(
      { ...colourItems(id), separated: true },
      ...gaugeItems(id),
      ...alignItems(id),
      ...iconItems(id),
      ...pictureItems(id),
    );
    // Another shape for it, one step in: the same list as adding a shape,
    // which at the top level read as adding one beside it.
    const shapes: MenuItem[] = paletteMenu((shape): MenuItem => ({
        label: t(`diagram.shape.${shape}`),
        icon: shapeIcon(shape),
        // Becoming a line means losing the words: the notation has nowhere to
        // keep them. So it is offered for a shape that has none, and a shape
        // with words is left to be emptied first — rather than quietly emptied.
        disabled: node?.shape === shape || node?.shape === 'group'
          || (node?.items.length ?? 0) > 0
          || (shape === 'line' && (node?.text ?? '') !== ''),
        run: () => options.apply(() => setNodeShape(file, id, shape), [id]),
    }));
    if (node?.shape !== 'group') {
      items.push({ label: t('diagram.canvas.changeShape'), icon: shapeIcon(node?.shape ?? 'rect'), separated: true, items: shapes });
    }
    if (file.library.size > 0 && node?.shape !== 'group') {
      // A cell of a table's body is one of a column: changing it changes the
      // column, and changing just the one cell is offered beside it.
      const column = bodyColumnOf(id);
      if (column) {
        items.push({
          label: t('diagram.canvas.columnPart'),
          separated: true,
          items: libraryItems(
            name => options.apply(() => setColumnPart(file, source, column.table, column.col, name), [id])),
        });
      }
      // Every shape picked becomes the part, not only the last one pressed.
      const targets = picked.filter(one => file.nodes.find(n => n.id === one)?.shape !== 'group');
      items.push({
        label: column ? t('diagram.canvas.cellPart')
          : file.partOf.has(id) ? t('diagram.canvas.changePart') : t('diagram.canvas.makePart'),
        separated: column === undefined,
        items: libraryItems(
          name => options.apply(() => eachOf(targets.length > 0 ? targets : [id],
            (now, text, one) => setNodePart(now, text, one, name), dgm('diagram.did.changePart')), [...picked]),
          targets.length > 1 ? undefined : file.partOf.get(id)),
      });
    }
    items.push(...stateItems(id));
    items.push(...fieldItems(id));
    items.push(...flowItems(id));
    items.push(...scrollItems(id));
    if (file.itemTable !== undefined && options.itemSource !== undefined) {
      items.push({ label: t('diagram.canvas.itemList'), separated: true, items: itemListItems(id) });
    }
    items.push(...leaveOutItems(id));
    items.push({
      label: t('diagram.canvas.unpin'),
      separated: true,
      disabled: !canUnpin(file, id),
      run: () => options.apply(() => unpinNode(file, source, id), [id]),
    });
    return items;
  }

  /**
   * Into a group that is already there, or out of the one that holds it: the
   * group's line is rewritten, and nothing moves.
   */
  function membershipItems(): MenuItem[] {
    const ids = wholes(picked);
    if (ids.length === 0) return [];
    const items: MenuItem[] = [];
    // In a swim, the lane a step is in: moved to the same row of another.
    const lanes = file.grid ? file.nodes.filter(n => n.lane === true) : [];
    const steps = file.grid ? ids.filter(one => cellOf(file, one) !== undefined && file.nodes.find(n => n.id === one)?.lane !== true) : [];
    const at = steps[0] === undefined ? undefined : cellOf(file, steps[0]);
    if (lanes.length > 1 && steps.length > 0) {
      items.push({
        label: t('diagram.canvas.moveToLane'),
        items: lanes.map((lane, column): MenuItem => ({
          label: lane.text === lane.id ? lane.id : t('diagram.canvas.groupName', { text: lane.text, id: lane.id }),
          disabled: steps.every(one => lane.children.includes(one)),
          run: () => options.apply(() => moveToCell(file, source, steps, { row: at?.row ?? 0, column }), [...picked]),
        })),
      });
    }
    const groups = groupsToJoin(file, ids);
    if (groups.length > 0) {
      items.push({
        label: t('diagram.canvas.joinGroup'),
        icon: shapeIcon('group'),
        items: groups.map((group): MenuItem => ({
          label: group.text === '' || group.text === group.id ? group.id : t('diagram.canvas.groupName', { text: group.text, id: group.id }),
          run: () => options.apply(() => joinGroup(file, source, group.id, ids), [...picked]),
        })),
      });
    }
    if (ids.some(one => parentGroup(file, one) !== undefined)) {
      items.push({
        label: t('diagram.canvas.leaveGroup'),
        run: () => options.apply(() => leaveGroup(file, source, ids), [...picked]),
      });
    }
    return items;
  }

  /**
   * A swim's table at a cell: a shape put in it, a row inserted above or
   * below it or taken out, a lane added.
   */
  function tableItems_(point: { x: number; y: number } | undefined): MenuItem[] {
    const at = point === undefined ? undefined : cellAt(point);
    const rows = file.grid?.rows.length ?? 0;
    const items: MenuItem[] = [];
    // Steps picked from their numbers, this cell's among them: what is done to them first.
    if (at && stepPick && at.row >= stepPick.from && at.row <= stepPick.to) items.push(...stepItems());
    if (at) {
      items.push({
        label: t('diagram.canvas.addInCell'),
        icon: shapeIcon('rect'),
        separated: true,
        items: paletteMenu((shape): MenuItem => ({
          label: t(`diagram.shape.${shape}`), icon: shapeIcon(shape),
          run: () => options.apply(
            () => addNode(file, source, { shape, text: t('diagram.new.shape'), cell: at }),
            [nextShapeId(file, shape)]),
        })),
      });
      if (at.row < rows) {
        items.push(...laneStepItems(at));
        items.push(
          { label: t('diagram.canvas.rowAbove'), run: () => options.apply(() => insertRow(file, source, at.row), [...picked]) },
          { label: t('diagram.canvas.rowBelow'), run: () => options.apply(() => insertRow(file, source, at.row + 1), [...picked]) },
          {
            label: t('diagram.canvas.removeRow'),
            disabled: !stepsEmpty(file, at.row, 1),
            run: () => options.apply(() => removeRow(file, source, at.row), [...picked]),
          },
        );
      }
    }
    items.push({
      label: t('diagram.canvas.addLane'),
      separated: !at,
      run: () => {
        const added = addLane(file, source, t('diagram.new.lane', { n: '{n}' }));
        options.apply(() => added.edit, [added.id]);
      },
    });
    return items;
  }

  /**
   * What is done to the steps picked from their numbers: as many inserted
   * above or below them, or they taken out when they are empty; in every
   * lane, and in the lanes picked only when some are.
   */
  function stepItems(): MenuItem[] {
    const grid = file.grid;
    if (!stepPick || !grid) return [];
    const { from, to } = stepPick;
    const count = to - from + 1;
    const lanes = picked.map(id => grid.lanes.findIndex(lane => lane.id === id)).filter(column => column >= 0);
    const scopes: (number[] | undefined)[] = lanes.length > 0 && lanes.length < grid.lanes.length ? [undefined, lanes] : [undefined];
    const reaches = (row: number, scope: readonly number[] | undefined): boolean =>
      (scope ?? grid.lanes.map((_, column) => column)).some(column => canInsertStepAt(file, { row, column }));
    const items: MenuItem[] = [];
    scopes.forEach((scope, index) => {
      const where = scope ? t('diagram.canvas.stepsInLanes', { count: scope.length }) : t('diagram.canvas.stepsInAll');
      items.push(
        {
          label: t('diagram.canvas.stepsAbove', { count, where }),
          separated: index > 0,
          disabled: !reaches(from, scope),
          run: () => options.apply(() => insertSteps(file, source, from, count, scope), [...picked]),
        },
        {
          label: t('diagram.canvas.stepsBelow', { count, where }),
          disabled: !reaches(to + 1, scope),
          run: () => options.apply(() => insertSteps(file, source, to + 1, count, scope), [...picked]),
        },
        {
          label: t('diagram.canvas.stepsRemove', { count, where }),
          disabled: !stepsEmpty(file, from, count, scope),
          run: () => options.apply(() => removeSteps(file, source, from, count, scope), [...picked]),
        },
      );
    });
    return items;
  }

  /**
   * A step inserted in some lanes only: the lane of the cell the menu is at,
   * and those of the other shapes picked. What is there and below goes one
   * step down in those lanes; the other lanes stay as they are.
   */
  function laneStepItems(at: CellAt): MenuItem[] {
    const cells = [at];
    for (const one of wholes(picked)) {
      const cell = file.nodes.find(n => n.id === one)?.lane === true ? undefined : cellOf(file, one);
      if (cell && !cells.some(c => c.column === cell.column)) cells.push(cell);
    }
    const several = cells.length > 1;
    const below = cells.map(cell => ({ row: cell.row + 1, column: cell.column }));
    // The empty step just above each, for what is there to come up one step.
    const above = cells.map(cell => ({ row: cell.row - 1, column: cell.column })).filter(cell => isBlankStep(file, cell));
    const blank = isBlankStep(file, at);
    return [
      {
        label: several ? t('diagram.canvas.stepAboveLanes', { count: cells.length }) : t('diagram.canvas.stepAboveLane'),
        separated: true,
        disabled: !cells.some(cell => canInsertStepAt(file, cell)),
        run: () => options.apply(() => insertStepIn(file, source, cells), [...picked]),
      },
      {
        label: several ? t('diagram.canvas.stepBelowLanes', { count: cells.length }) : t('diagram.canvas.stepBelowLane'),
        disabled: !below.some(cell => canInsertStepAt(file, cell)),
        run: () => options.apply(() => insertStepIn(file, source, below), [...picked]),
      },
      ...(blank ? [{
        label: t('diagram.canvas.stepRemoveLane'),
        run: () => options.apply(() => removeStepIn(file, source, [at]), [...picked]),
      }] : [{
        label: above.length > 1 ? t('diagram.canvas.stepPullUpLanes', { count: above.length }) : t('diagram.canvas.stepPullUpLane'),
        disabled: above.length === 0,
        run: () => options.apply(() => removeStepIn(file, source, above), [...picked]),
      }]),
    ];
  }

  /**
   * The shape's note: words about it in a balloon beside it, written in its
   * style rule. Added and changed in a box over the balloon; taken away here.
   */
  function noteItems(id: string, node: DiagramNode | undefined): MenuItem[] {
    if (!node || node.shape === 'line') return [];
    const note = noteOf(file.style.get(id));
    const items: MenuItem[] = [{
      label: t(note === undefined ? 'diagram.canvas.addNote' : 'diagram.canvas.editNote'),
      icon: shapeIcon('balloon'),
      run: () => beginNote(id),
    }];
    if (note !== undefined && file.style.get(id)?.has('note-at')) {
      items.push({
        label: t('diagram.canvas.noteBack'),
        run: () => options.apply(() => ({ ...setNodeStyle(file, source, id, { 'note-at': undefined }), ...described(dgm('diagram.did.moveNote')) }), [id]),
      });
    }
    if (note !== undefined) {
      items.push({
        label: t('diagram.canvas.dropNote'),
        run: () => options.apply(() => ({ ...setNodeStyle(file, source, id, { note: undefined, 'note-at': undefined }), ...described(dgm('diagram.did.dropNote')) }), [id]),
      });
    }
    return items;
  }

  /**
   * A table's own: giving an empty one cells, and rows and columns for one
   * that has them — at the row and column of the cell that is picked.
   */
  function gridTableItems(id: string): MenuItem[] {
    if (isEmptyTable(file, id)) {
      const columns = [1, 2, 3].map(number => t('diagram.table.column', { n: number }));
      return [{
        label: t('diagram.canvas.makeTable'), separated: true,
        run: () => options.apply(() => makeTable(file, source, id, columns), [`${id}H1`]),
      }];
    }
    const cell = tableOf(file, id);
    if (!cell) return [];
    const { table, row, col } = cell;
    const width = Math.max(1, ...(file.containers.get(table)?.cells.map(cells => cells.length) ?? [1]));
    const rows = file.containers.get(table)?.cells.length ?? 1;
    return [{
      label: t('diagram.canvas.table'), separated: true,
      items: [
        {
          label: t('diagram.canvas.tableRowBelow'),
          run: () => { repeats.set(owner, { kind: 'tableRow' }); options.apply(() => addTableRow(file, source, table, row), [id]); },
        },
        {
          label: t('diagram.canvas.tableColumnRight'),
          run: () => {
            repeats.set(owner, { kind: 'tableColumn' });
            options.apply(() => addTableColumn(file, source, table, col, t('diagram.table.column', { n: width + 1 })), [id]);
          },
        },
        ...(row === undefined ? [] : [{
          label: t('diagram.canvas.rowRole'), separated: true,
          items: (['head', 'body', 'foot'] as const).map((role): MenuItem => ({
            label: t(`diagram.canvas.rowRole.${role}`),
            disabled: rowRole(table, row) === role,
            run: () => options.apply(() => setRowRole(file, source, table, row, role), [id]),
          })),
        }]),
        ...(col === undefined ? [] : [{
          label: t('diagram.canvas.renameColumn'),
          run: () => beginColumnName(table, col, id),
        }]),
        {
          label: t('diagram.canvas.tableDropRow'), separated: true, disabled: row === undefined || rows <= 1,
          run: () => options.apply(() => removeTableRow(file, source, table, row!), [table]),
        },
        {
          label: t('diagram.canvas.tableDropColumn'), disabled: col === undefined || width <= 1,
          run: () => options.apply(() => removeTableColumn(file, source, table, col!), [table]),
        },
      ],
    }];
  }

  /** What a row of a table is: a heading, a row of the body, or a footer. */
  function rowRole(table: string, row: number): RowRole {
    const grid = file.containers.get(table);
    if (!grid) return 'body';
    const { head, foot } = rowRoles(grid);
    return row < head ? 'head' : row >= grid.cells.length - foot ? 'foot' : 'body';
  }

  /** The table and column of a cell of a table's body; undefined for any other shape. */
  /**
   * What a control on a screen is showing: a check box ticked or not — this
   * one shape, so a column of check boxes can tick some rows and not others —
   * and whether it can be used at all.
   */
  function stateItems(id: string): MenuItem[] {
    const node = file.nodes.find(one => one.id === id);
    if (!node || node.shape === 'group' || file.mode !== 'free') return [];
    const items: MenuItem[] = [];
    const state = checkState(file, id);
    if (state !== undefined) {
      items.push({
        label: t(state === 'on' ? 'diagram.canvas.uncheck' : 'diagram.canvas.check'),
        separated: true,
        run: () => options.apply(() => toggleCheck(file, source, id), [id]),
      });
    }
    const unseen = isHidden(file.style.get(id));
    const quiet = picked.filter(one => isHidden(file.style.get(one)) === unseen
      && file.nodes.find(n => n.id === one)?.shape !== 'group');
    items.push({
      label: t(unseen ? 'diagram.canvas.show' : 'diagram.canvas.hide'),
      separated: state === undefined,
      run: () => options.apply(() => eachOf(quiet.length > 0 ? quiet : [id],
        (_, text, one) => setVisible(text, one, unseen),
        dgm(unseen ? 'diagram.did.show' : 'diagram.did.hide')), [...picked]),
    });
    const disabled = isDisabled(file.style.get(id));
    // All that is picked goes the way the one pressed goes, so a mixed
    // selection ends up all usable or all not.
    const targets = picked.filter(one => {
      const other = file.nodes.find(n => n.id === one);
      return other !== undefined && other.shape !== 'group' && isDisabled(file.style.get(one)) === disabled;
    });
    items.push({
      label: t(disabled ? 'diagram.canvas.enable' : 'diagram.canvas.disable'),
      run: () => options.apply(() => eachOf(targets.length > 0 ? targets : [id],
        (_, text, one) => setEnabled(text, one, disabled),
        dgm(disabled ? 'diagram.did.enable' : 'diagram.did.disable')), [...picked]),
    });
    return items;
  }

  /**
   * Where the shape stands among the others, in a free drawing: locked in
   * place, in front of everything or behind it. Each acts on every picked
   * shape that has a pin to write it on.
   */
  function arrangeItems(id: string): MenuItem[] {
    if (file.mode !== 'free' || !file.layout.has(id)) return [];
    const pinned = picked.filter(one => file.layout.has(one));
    const targets = pinned.length > 0 ? pinned : [id];
    const locked = isLocked(id);
    const depths = new Map([...laid.boxes].map(([one, box]) => [one, box.z]));
    return [
      {
        label: t(locked ? 'diagram.canvas.unlock' : 'diagram.canvas.lock'),
        separated: true,
        run: () => options.apply(() => setLocked(file, source, targets, !locked), [...picked]),
      },
      {
        label: t('diagram.canvas.front'),
        run: () => options.apply(() => restack(file, source, targets, 'front', depths), [...picked]),
      },
      {
        label: t('diagram.canvas.back'),
        run: () => options.apply(() => restack(file, source, targets, 'back', depths), [...picked]),
      },
    ];
  }

  function bodyColumnOf(id: string): { table: string; col: number } | undefined {
    const cell = tableOf(file, id);
    if (!cell || cell.row === undefined || cell.col === undefined || cell.row < 0) return undefined;
    return rowRole(cell.table, cell.row) === 'body' ? { table: cell.table, col: cell.col } : undefined;
  }

  /**
   * How an area scrolls, for the container picked or the one the picked
   * shape is in. Any container can: a list, a table, a panel of a form.
   */
  function scrollItems(id: string): MenuItem[] {
    const ids = [file.containers.get(id)?.id, containerOf(file).get(id)].filter((one): one is string => one !== undefined);
    return [...new Set(ids)].map((name, index): MenuItem => ({
      label: t('diagram.canvas.scroll', { id: name }),
      separated: index === 0,
      items: (['none', 'down', 'right', 'both'] as const).map((scroll): MenuItem => ({
        label: t(`diagram.canvas.scroll.${scroll}`),
        disabled: file.containers.get(name)?.scroll === scroll,
        run: () => options.apply(() => setScroll(file, source, name, scroll), [id]),
      })),
    }));
  }

  /**
   * Opens a box over a column's heading for its name — the name the item
   * table knows the column by, which is changed there with it.
   */
  function beginColumnName(table: string, col: number, near: string): void {
    const grid = file.containers.get(table);
    const box = boxOf(grid?.cells[0]?.[col] ?? near) ?? boxOf(near);
    if (!grid || !box) return;
    const was = grid.names[col];
    const rect = drawing.getBoundingClientRect();
    const stageAt = stage.getBoundingClientRect();
    const factor = scale();
    const input = owner.createElement('input');
    input.className = 'dp-canvas-text';
    input.value = was ?? '';
    input.placeholder = String(col + 1);
    input.spellcheck = false;
    input.style.left = `${rect.left - stageAt.left + box.x * factor}px`;
    input.style.top = `${rect.top - stageAt.top + box.y * factor}px`;
    input.style.width = `${Math.max(80, box.width * factor)}px`;
    input.style.height = `${box.height * factor}px`;
    stage.append(input);
    input.focus();
    input.select();

    let done = false;
    const finish = (keep: boolean): void => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      input.remove();
      stage.focus({ preventScroll: true });
      if (!keep || name === '' || name === was) return;
      options.apply(() => {
        const edit = renameColumn(file, source, table, col, name);
        const itemTable = options.itemSource;
        const also = itemTable === undefined ? undefined
          : renameItemId(file, itemTable, `${table}.${was ?? String(col + 1)}`, `${table}.${name}`);
        return also ? { ...edit, also } : edit;
      }, [near]);
    };
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
  }

  /**
   * Which way a stack runs, turned from the menu: on the stack itself, or on
   * anything it holds. The container that does the arranging is named, since
   * a shape can sit in a stack inside another.
   */
  function flowItems(id: string): MenuItem[] {
    const ids = [file.containers.get(id)?.id, containerOf(file).get(id)].filter((one): one is string => one !== undefined);
    const out: MenuItem[] = [];
    for (const [index, name] of [...new Set(ids)].entries()) {
      const container = file.containers.get(name);
      if (container?.kind !== 'stack') continue;
      const across = container.flow === 'right';
      out.push({
        label: t(across ? 'diagram.canvas.flowDown' : 'diagram.canvas.flowRight', { id: name }),
        separated: index === 0 || out.length === 0,
        run: () => options.apply(() => setStackFlow(file, source, name, across ? 'down' : 'right'), [id]),
      });
    }
    return out;
  }

  /**
   * What a screen's inputs offer: a label for one that has none, and the
   * side its form puts labels on.
   */
  function fieldItems(id: string): MenuItem[] {
    if (file.mode !== 'free') return [];
    const out: MenuItem[] = [];
    const field = fieldOf(file, id);
    // A group of radio buttons has its heading for a label: another one over
    // it would say the same twice.
    const heading = file.style.get(id)?.get('icon')?.trim() === 'ui/radios';
    if (itemShapes(file).has(id) && field?.label === undefined && !heading) {
      out.push({ label: t('diagram.canvas.addLabel'), run: () => labelInput(id) });
    }
    const form = formOf(file, id);
    if (form) {
      const left = isLabelForm(file, form);
      out.push({
        label: left ? t('diagram.canvas.labelsTop') : t('diagram.canvas.labelsLeft'),
        run: () => options.apply(() => setLabelSide(file, source, id, left ? 'top' : 'left'), [id]),
      });
    }
    return out.map((one, index) => ({ ...one, separated: index === 0 }));
  }

  /**
   * A label's new words, and its item's name in the table with them — while
   * the name is still the label's old words. Only for a label that names one
   * item: a caption over a row of two inputs names neither on its own.
   */
  function withItemName(edit: Edit, id: string, was: string, now: string): Edit {
    const table = options.itemSource;
    const links = [...file.itemLinks?.links.values() ?? []].filter(link => link.label === id);
    if (table === undefined || links.length !== 1) return edit;
    const also = followLabel(file, table, links[0]!.id, was, now);
    return also ? { ...edit, also } : edit;
  }

  /** The shapes picked, and the labels and fields that go with the inputs among them. */
  function withFields(ids: readonly string[]): string[] {
    return [...new Set(ids.flatMap(id => fieldShapes(file, id)))];
  }

  function describeEdit(error: DiagramEditError): string {
    return describeError(error, locale);
  }

  /**
   * Says what else goes with it. Ctrl+Z brings it back, but a connection
   * that went with a shape is easy not to notice going, so it is said beforehand.
   * Deleting a group is an ungrouping: the line that names its contents goes,
   * and the contents stay where they are.
   */
  function deleteLabel(going: readonly string[] = picked): string {
    const ids = new Set(going);
    const only = picked.length === 1 ? file.nodes.find(n => n.id === picked[0]) : undefined;
    // A lane goes only when it is empty: what it holds would have no step to be at.
    if (only?.lane) return t('diagram.canvas.deleteLane');
    if (only?.shape === 'group') return t('diagram.canvas.ungroup');
    const lines = file.edges.filter(e => ids.has(e.from) || ids.has(e.to)).length;
    // An input and its label are one thing to whoever deletes them.
    const what = picked.length > 1
      ? t('diagram.canvas.deleteCount', { count: picked.length })
      : going.length > picked.length ? t('diagram.canvas.deleteField') : t('diagram.canvas.delete');
    return lines === 0 ? what : t('diagram.canvas.deleteWithLines', { what, lines });
  }

  /**
   * Opens a text box over the shape. A box over the thing being renamed is not
   * decoration: it is where the IME needs somewhere to compose from, the same
   * reason the grid keeps one over the selected cell.
   */
  function beginText(id: string): void {
    const node = file.nodes.find(n => n.id === id);
    const box = boxOf(id);
    if (!node || !box || node.shape === 'line' || node.items.length > 0) return;
    const rect = drawing.getBoundingClientRect();
    const stageAt = stage.getBoundingClientRect();
    const factor = scale();

    // A box of several lines: the file spells a break `\n`, the author only
    // presses Enter for one.
    const input = owner.createElement('textarea');
    input.className = 'dp-canvas-text dp-canvas-text-lines';
    input.value = labelToLines(node.text);
    input.spellcheck = false;
    input.rows = 1;
    const left = rect.left - stageAt.left + box.x * factor;
    const top = rect.top - stageAt.top + box.y * factor;
    input.style.left = `${left}px`;
    input.style.top = `${top}px`;
    input.style.width = `${box.width * factor}px`;
    input.style.height = `${box.height * factor}px`;
    stage.append(input);

    // The same bar a paragraph and a table cell get: a label holds the same
    // inline Markdown they do, so it gets the same way of writing it.
    const toolbar = createToolbar(owner, mark => applyMark(mark), locale);
    toolbar.element.classList.add('dp-canvas-format');
    stage.append(toolbar.element);
    // Above the box, or below it when there is no room above in the part of
    // the drawing that is in sight: never over the words being written. The
    // box as it is laid out, which may be wider or taller than the shape.
    const bar = toolbar.element.getBoundingClientRect();
    const typed = input.getBoundingClientRect();
    const frame = scroller.getBoundingClientRect();
    const sight = { top: Math.max(frame.top, 0), left: frame.left, right: Math.min(frame.right, owner.defaultView?.innerWidth ?? frame.right) };
    const above = typed.top - bar.height - 4;
    const barTop = above >= sight.top ? above : typed.bottom + 4;
    const barLeft = Math.max(sight.left, Math.min(typed.left, sight.right - bar.width));
    toolbar.element.style.left = `${barLeft - stageAt.left}px`;
    toolbar.element.style.top = `${barTop - stageAt.top}px`;

    input.focus();
    input.select();
    const sync = (): void =>
      toolbar.sync(input.value, input.selectionStart ?? 0, input.selectionEnd ?? 0);
    sync();

    function applyMark(mark: InlineMark): void {
      const change = toggleInline(
        input.value, input.selectionStart ?? 0, input.selectionEnd ?? 0, mark);
      input.setRangeText(change.text, change.start, change.end, 'preserve');
      input.setSelectionRange(change.select.start, change.select.end);
      input.focus();
      sync();
    }

    let done = false;
    const finish = (keep: boolean): void => {
      if (done) return;
      done = true;
      const text = linesToLabel(input.value);
      input.remove();
      toolbar.element.remove();
      stage.focus({ preventScroll: true });
      if (!keep || text === node.text) return;
      options.apply(() => withItemName(setNodeText(file, id, text, options.source), id, node.text, text), [id]);
    };
    input.addEventListener('blur', () => finish(true));
    for (const event of ['input', 'select', 'keyup', 'click']) {
      input.addEventListener(event, sync);
    }
    input.addEventListener('keydown', event => {
      // Every key here belongs to the text, including the ones the canvas uses.
      event.stopPropagation();
      if (event.isComposing) return;
      if (isCommit(event, options.commitKey ?? 'ctrl-enter')) { event.preventDefault(); finish(true); return; }
      // Any other Enter is a line break, which the box itself makes; one with
      // a modifier the box would ignore is made here.
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || event.altKey)) {
        event.preventDefault();
        input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end');
        sync();
      }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        applyMark('bold');
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'i') {
        event.preventDefault();
        applyMark('italic');
      }
    });
  }

  /**
   * Drags a note's balloon. It moves on screen while the pointer does; let go,
   * where it now is is written as its place from its shape's top-left corner
   * (`note-at`), so it goes with the shape from then on. A press that does not
   * move changes nothing, so a double click still opens the words.
   */
  function dragNote(balloon: SVGGElement, id: string, down: PointerEvent): void {
    const note = laid.annotations.find(one => one.id === id)?.box;
    const shapeBox = boxOf(id);
    if (!note || !shapeBox) return;
    const factor = scale();
    const from = { x: down.clientX, y: down.clientY };
    let by = { x: 0, y: 0 };
    let moved = false;
    stage.setPointerCapture(down.pointerId);
    const move = (event: PointerEvent): void => {
      if (event.pointerId !== down.pointerId) return;
      by = { x: (event.clientX - from.x) / factor, y: (event.clientY - from.y) / factor };
      if (!moved && Math.abs(by.x) + Math.abs(by.y) < 3 / factor) return;
      moved = true;
      balloon.setAttribute('transform', `translate(${by.x} ${by.y})`);
      balloon.classList.add('dp-annotation-dragging');
    };
    const up = (event: PointerEvent): void => {
      if (event.pointerId !== down.pointerId) return;
      stage.removeEventListener('pointermove', move, true);
      stage.removeEventListener('pointerup', up, true);
      stage.removeEventListener('pointercancel', up, true);
      if (stage.hasPointerCapture(down.pointerId)) stage.releasePointerCapture(down.pointerId);
      if (!moved) return;
      event.stopPropagation();
      const at = noteOffsetValue({ x: note.x + by.x - shapeBox.x, y: note.y + by.y - shapeBox.y });
      options.apply(() => ({
        ...setNodeStyle(file, source, id, { 'note-at': at }),
        ...described(dgm('diagram.did.moveNote')),
      }), [id]);
    };
    stage.addEventListener('pointermove', move, true);
    stage.addEventListener('pointerup', up, true);
    stage.addEventListener('pointercancel', up, true);
  }

  /**
   * Opens a box over a shape's note — over its balloon, or where the balloon
   * will be. Enter breaks a line or commits, as the commit key says; an empty
   * box takes the note away.
   */
  function beginNote(id: string): void {
    const shapeBox = boxOf(id);
    if (!shapeBox) return;
    const was = noteOf(file.style.get(id)) ?? '';
    const balloon = laid.annotations.find(one => one.id === id)?.box;
    const at = balloon ?? { x: shapeBox.x + shapeBox.width * 0.6, y: shapeBox.y - 60, width: 180, height: 44 };
    const rect = drawing.getBoundingClientRect();
    const stageAt = stage.getBoundingClientRect();
    const factor = scale();
    const input = owner.createElement('textarea');
    input.className = 'dp-canvas-text dp-canvas-text-lines dp-canvas-note';
    input.value = labelToLines(was);
    input.spellcheck = false;
    input.placeholder = t('diagram.canvas.notePlaceholder');
    input.style.left = `${Math.max(0, rect.left - stageAt.left + at.x * factor)}px`;
    input.style.top = `${Math.max(0, rect.top - stageAt.top + at.y * factor)}px`;
    input.style.width = `${Math.max(180, at.width * factor)}px`;
    input.style.height = `${Math.max(44, at.height * factor)}px`;
    stage.append(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (keep: boolean): void => {
      if (done) return;
      done = true;
      const text = linesToLabel(input.value).trim();
      input.remove();
      stage.focus({ preventScroll: true });
      if (!keep || text === was) return;
      options.apply(() => ({
        ...setNodeStyle(file, source, id, text === '' ? { note: undefined, 'note-at': undefined } : { note: noteValue(text) }),
        ...described(dgm(text === '' ? 'diagram.did.dropNote' : 'diagram.did.note')),
      }), [id]);
    };
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (isCommit(event, options.commitKey ?? 'ctrl-enter')) { event.preventDefault(); finish(true); return; }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || event.altKey)) {
        event.preventDefault();
        input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end');
      }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
  }

  /**
   * Opens a text box over a line's words — or, for a line with none, over the
   * middle of its longest stretch, where the words will be drawn.
   */
  function beginLineText(name: string): void {
    const route = lineOf(name);
    if (!route) return;
    if (line !== name) pickLine(name);
    let at = route.labelAt;
    if (!at) {
      let best = 0;
      for (let i = 0; i + 1 < route.points.length; i++) {
        const a = route.points[i]!; const b = route.points[i + 1]!;
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length > best) { best = length; at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
      }
    }
    if (!at) return;
    const rect = drawing.getBoundingClientRect();
    const stageAt = stage.getBoundingClientRect();
    const factor = scale();
    const was = route.edge.label ?? '';
    const input = owner.createElement('input');
    input.className = 'dp-canvas-text';
    input.value = was;
    input.spellcheck = false;
    const width = Math.max(120, (was.length + 4) * 13);
    input.style.left = `${rect.left - stageAt.left + at.x * factor - width / 2}px`;
    input.style.top = `${rect.top - stageAt.top + at.y * factor - 12}px`;
    input.style.width = `${width}px`;
    input.style.height = '24px';
    stage.append(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (keep: boolean): void => {
      if (done) return;
      done = true;
      const text = input.value.trim();
      input.remove();
      stage.focus({ preventScroll: true });
      if (!keep || text === was) return;
      const edge = route.edge;
      options.apply(() => setEdgeLabel(file, source, edge.from, edge.to, text), [], name);
    };
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
  }

  /**
   * Opens a text box over one row of a tree, a list or a menu.
   *
   * The row has no id, so there is no shape to place the box over: it goes
   * where `rowTextAt` says the words are drawn, which is the only way the box
   * and the picture can agree. Confirming writes the whole block back, because
   * one row is not a byte range the file has a line of its own for.
   */
  function beginRow(id: string, index: number): void {
    const held = listingOf(id);
    const box = boxOf(id);
    const item = held?.items[index];
    if (!held || !box || !item) return;
    const at = rowTextAt(held.icon, box, held.items, index);
    const rect = drawing.getBoundingClientRect();
    const stageAt = stage.getBoundingClientRect();
    const factor = scale();

    const input = owner.createElement('input');
    input.className = 'dp-canvas-text dp-canvas-row-text';
    input.value = item.text;
    input.spellcheck = false;
    input.style.left = `${rect.left - stageAt.left + at.x * factor}px`;
    input.style.top = `${rect.top - stageAt.top + at.y * factor}px`;
    input.style.width = `${Math.max(40, at.width * factor)}px`;
    input.style.height = `${at.height * factor}px`;
    stage.append(input);
    input.focus();
    input.select();

    let done = false;
    const finish = (keep: boolean): void => {
      if (done) return;
      done = true;
      const text = input.value.trim();
      input.remove();
      stage.focus({ preventScroll: true });
      // Emptying the box is not how a row is removed — the button next to it
      // is — so an empty box leaves the row as it was rather than writing a
      // bullet with nothing after it.
      if (!keep || text === '' || text === item.text) return;
      const rows = held.items.map((one, i) => (i === index ? { ...one, text } : one));
      options.apply(() => setItems(file, source, id, rows), [id]);
    };
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', event => {
      // Every key here belongs to the text, including the ones the canvas uses.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
  }

  // --- キーボード --------------------------------------------------------
  //
  // Everything the mouse does, the keyboard does too. A shape nudged by 4 is
  // still the same one line of the file.

  // Alt on its own, pressed for Alt+click, is VS Code's way into its menu bar:
  // the arrow keys pressed next would then move through the menu, not the
  // shape. The canvas keeps it.
  const keepAlt = (event: KeyboardEvent): void => { if (event.key === 'Alt') event.preventDefault(); };
  stage.addEventListener('keyup', keepAlt);

  function copyPicked(): string | undefined {
    if (picked.length === 0) return undefined;
    clipboard = snapshot(wholes(picked));
    pastes = 0;
    const words = clipboard.ids.map(id => file.nodes.find(one => one.id === id)?.text.trim() || id);
    return words.join('\n');
  }

  listenOn(owner, {
    stage,
    takes: options.createPicture !== undefined,
    bring: (brought, place) => { void bring(brought, place); },
    copy: copyPicked,
    paste: () => {
      if (!clipboard) return false;
      pastes += 1;
      paste(clipboard, { x: PASTE_STEP * pastes, y: PASTE_STEP * pastes });
      return true;
    },
  });
  pictureTargets.set(stage, putPicture);

  /** A picture from outside: made a file by the host, then put on the drawing. */
  async function bring(brought: File, place: PicturePlace): Promise<void> {
    try {
      const read = await readPicture(brought);
      if (!read) { options.onError?.(t('diagram.canvas.pictureKind')); return; }
      const path = await options.createPicture?.(read);
      if (path === undefined) { options.onError?.(t('diagram.canvas.pictureFailed')); return; }
      await show(path, place);
    } catch {
      options.onError?.(t('diagram.canvas.pictureFailed'));
    }
  }

  /** Puts a picture the host knows on the canvas there is now: this one may have been drawn again since. */
  async function show(path: string, place: PicturePlace): Promise<void> {
    const size = await sizeOfPicture(owner, pictureOf?.(path));
    const now = canvasNow(owner);
    if (now) pictureTargets.get(now.stage)?.(path, size, place);
  }

  function putPicture(path: string, own: { width: number; height: number } | undefined, place: PicturePlace): void {
    // The frame of a picture not chosen yet, picked: the picture goes in it.
    const one = place.middle === undefined ? primary() : undefined;
    if (one !== undefined && picked.length === 1 && file.style.get(one)?.get('icon') === 'ui/image') {
      options.apply(() => setNodeStyle(file, source, one, { icon: path }), [one]);
      return;
    }
    const size = fitPicture(own, file.grid ? { width: 160, height: 120 }
      : file.mode === 'flow' ? { width: 240, height: 180 } : { width: 480, height: 360 });
    const into = place.middle === undefined ? beside() : undefined;
    const at = file.mode !== 'free' || into ? undefined
      : place.middle ? { x: round(place.middle.x - size.width / 2), y: round(place.middle.y - size.height / 2) }
      : besidePicked() ?? emptySpot();
    options.apply(
      () => addNode(file, source, {
        shape: 'rect', text: '', icon: path, size, at, into, cell: file.grid ? newCell() : undefined,
      }),
      [nextShapeId(file, 'part', path)],
    );
  }

  /** Adding a picture, from the menus: chosen in the host's window, or the browser's. */
  function addPictureItems(event?: MouseEvent): MenuItem[] {
    const { pickPicture } = options;
    if (!pickPicture && !options.createPicture) return [];
    const place: PicturePlace = { middle: event && file.mode === 'free' ? pointIn(event) : undefined };
    return [{
      label: t('diagram.canvas.addPicture'),
      run: () => {
        if (pickPicture) {
          void pickPicture().then(path => (path === undefined ? undefined : show(path, place)))
            .catch((error: unknown) => options.onError?.(String(error)));
          return;
        }
        void askForPicture(owner).then(chosen => (chosen ? bring(chosen, place) : undefined));
      },
    }];
  }

  root.addEventListener('dragover', event => {
    if (!options.createPicture || !carriesPicture(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
  });
  root.addEventListener('drop', event => {
    const dropped = options.createPicture ? pictureIn(event.dataTransfer) : undefined;
    if (!dropped) return;
    event.preventDefault();
    event.stopPropagation();
    void bring(dropped, { middle: pointIn(event) });
  });
  stage.addEventListener('keydown', event => {
    if (event.key === 'Alt') { event.preventDefault(); return; }
    const ids = [...laid.boxes.keys()];
    const at = primary();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (connectOn) { setConnect(false); return; }
      if (stepPick !== undefined) { stepPick = undefined; paint(); return; }
      // Area selection is left first, as the badge says.
      if (bandMode()) { bandModes.set(owner, false); showBandMode(); return; }
      options.close();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      if (ids.length === 0) return;
      const index = at === undefined ? -1 : ids.indexOf(at);
      const step = event.shiftKey ? -1 : 1;
      const next = ids[(index + step + ids.length * 2) % ids.length];
      pick(next === undefined ? [] : [next]);
      return;
    }
    const chosen = lineOf(line);
    if ((event.key === 'Delete' || event.key === 'Backspace') && chosen) {
      event.preventDefault();
      const edge = chosen.edge;
      options.apply(() => disconnectNodes(file, source, edge.from, edge.to), []);
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && picked.length > 0) {
      event.preventDefault();
      const ids = withFields(picked);
      const going = new Set(ids);
      // A deletion that takes connections with it is confirmed where the shape
      // is, the way the grid confirms a merge: Ctrl+Z would bring them back,
      // but only if anyone noticed they had gone.
      if (file.edges.some(e => going.has(e.from) || going.has(e.to))) {
        const box = boxOf(at);
        const rect = drawing.getBoundingClientRect();
        const factor = scale();
        menu.open(
          rect.left + ((box?.x ?? 0) + (box?.width ?? 0) / 2) * factor,
          rect.top + ((box?.y ?? 0) + (box?.height ?? 0)) * factor,
          [
            {
              label: deleteLabel(ids),
              run: () => options.apply(() => removeNodes(file, source, ids), []),
            },
            { label: BASE_MESSAGES.in(locale)('base.cancel'), run: () => {} },
          ],
        );
        return;
      }
      options.apply(() => removeNodes(file, source, ids), []);
      return;
    }
    // Copy, paste, and both at once. The copy is the drawing's own lines, so
    // it pastes into this drawing or another one opened in the same window.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = event.key.toLowerCase();
      if (key === 'c' && picked.length > 0) {
        // Left to the browser as well: its copy puts our words on the
        // clipboard in place of a picture copied before.
        copyPicked();
        return;
      }
      // The browser's paste follows, and says whether it brings a picture.
      if (key === 'v') {
        if (clipboard) expectPaste(owner);
        return;
      }
      if (key === 'd' && picked.length > 0) {
        event.preventDefault();
        paste(snapshot(wholes(picked)), { x: PASTE_STEP, y: PASTE_STEP });
        return;
      }
      if (key === 'a') {
        event.preventDefault();
        selectAll();
        return;
      }
    }
    if (event.key === 'F4') {
      event.preventDefault();
      repeat();
      return;
    }
    if (event.key === 'F2' && at !== undefined) {
      event.preventDefault();
      beginText(at);
      return;
    }
    const step: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const move = step[event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    if (picked.length === 0) return;
    // Shift is the fine adjustment: one unit, for the last pixel of a screen.
    const by = event.shiftKey ? 1 : GRID;
    moving = movingSet();
    const targets = pinnedSet();
    if (targets.length === 0) return;
    const pins = new Map(targets.map(id => {
      const box = laid.boxes.get(id)!;
      return [id, {
        x: box.x - laid.origin.x + move[0]! * by,
        y: box.y - laid.origin.y + move[1]! * by,
      }];
    }));
    options.apply(() => pinNodes(file, source, pins), [...picked]);
  });

  /**
   * Every shape, as what it is part of: a shape a container or a field holds
   * is picked through its holder, so moving them all moves the arrangement
   * and does not pull each member out of it with a pin of its own.
   */
  function selectAll(): void {
    const ids = [...laid.boxes.keys()];
    if (ids.length === 0) return;
    const held = containerOf(file);
    const top = ids.filter(id => {
      for (let at = held.get(id), depth = 0; at !== undefined && depth < 64; at = held.get(at), depth++) {
        if (laid.boxes.has(at)) return false;
      }
      return true;
    });
    pick(file.mode === 'free' ? wholes(top) : top);
  }

  /** The last addition, again: F4, as in a spreadsheet. */
  function repeat(): void {
    const last = repeats.get(owner);
    if (!last) { options.onError?.(t('diagram.canvas.nothingToRepeat')); return; }
    switch (last.kind) {
      case 'part': {
        const drawing = file.library.size > 0 ? { file, source } : file.mode === 'free' ? shipped() : undefined;
        if (drawing) addPart(last.name, undefined, last.labelled, drawing);
        return;
      }
      case 'shape': addShape(last.shape, undefined, last.icon, last.text); return;
      case 'zone': addZoneHere(); return;
      case 'row': addRowHere(); return;
      case 'tableRow':
      case 'tableColumn': {
        const one = primary();
        const cell = one === undefined ? undefined : tableOf(file, one);
        if (!one || !cell) { options.onError?.(t('diagram.canvas.nothingToRepeat')); return; }
        const width = Math.max(1, ...(file.containers.get(cell.table)?.cells.map(cells => cells.length) ?? [1]));
        if (last.kind === 'tableRow') options.apply(() => addTableRow(file, source, cell.table, cell.row), [one]);
        else options.apply(() => addTableColumn(file, source, cell.table, cell.col, t('diagram.table.column', { n: width + 1 })), [one]);
        return;
      }
    }
  }

  /** A zone where the pointer was, or under the drawing. */
  function addZoneHere(event?: MouseEvent): void {
    repeats.set(owner, { kind: 'zone' });
    const at = event ? pointIn(event) : besidePicked() ?? emptySpot();
    options.apply(() => addZone(file, source, at, t('diagram.new.zone')), [nextZoneId(file)]);
  }

  /**
   * Under the shape picked, when it is placed by hand: where the next of a
   * run of the same thing goes. Undefined when nothing, or more than one
   * thing, is picked.
   */
  function besidePicked(): { x: number; y: number } | undefined {
    const one = picked.length === 1 ? picked[0] : undefined;
    const box = one === undefined ? undefined : laid.boxes.get(one);
    if (!box || file.mode !== 'free') return undefined;
    return { x: round(box.x - laid.origin.x), y: round(box.y + box.height - laid.origin.y + 8) };
  }

  /** Moves the whole drawing so its top left is (0, 0). Asked for, never done on the quiet. */
  function toOrigin(): void {
    options.apply(() => moveToOrigin(file, source), [...picked]);
  }

  /** The whole drawing on the clipboard as a picture, for a slide or a chat. */
  function copyItem(): MenuItem {
    return {
      label: t('diagram.canvas.copyPicture'),
      run: () => {
        // Drawn again, off the page: the one on screen has the editor's marks
        // on it, and the room it leaves for the steps' numbers.
        const aside = element('div', 'dp-canvas-aside');
        aside.innerHTML = renderDiagram(file, pictureOf ? path => pictureOf(path) ?? path : undefined, undefined, locale);
        stage.append(aside);
        const fresh = aside.querySelector('svg');
        const done = fresh ? copyDrawing(fresh) : Promise.resolve();
        // Its looks were read by the call above; the page needs it no longer.
        aside.remove();
        done.then(() => { if (hint) hint.textContent = t('diagram.canvas.copiedPicture'); },
          () => options.onError?.(t('diagram.canvas.copyPictureFailed')));
      },
    };
  }

  /**
   * The menu that is not about any one shape: the item table, picking
   * everything, the last addition again, the drawing to (0, 0).
   */
  function drawingItems(): MenuItem[] {
    return [
      // A swim's bands: one more, after the last, for steps to be moved into.
      ...(file.swim ? [{
        label: t('diagram.canvas.addLane'),
        run: () => {
          const added = addLane(file, source, t('diagram.new.lane', { n: '{n}' }));
          options.apply(() => added.edit, [added.id]);
        },
      }] : []),
      { label: t('diagram.canvas.selectAll'), run: selectAll },
      copyItem(),
      {
        label: t(fixedShown.get(owner) === true ? 'diagram.canvas.fixedHide' : 'diagram.canvas.fixedShow'),
        run: toggleFixed,
      },
      { label: t('diagram.canvas.repeat'), disabled: !repeats.has(owner), run: repeat },
      ...(file.layout.size > 0 ? [{ label: t('diagram.canvas.toOrigin'), run: toOrigin }] : []),
      ...(file.mode === 'free' && file.edges.length > 0 ? [
        {
          label: t('diagram.canvas.squareAll'),
          run: () => options.apply(() => straightenLines(file, source, laid), [...picked]),
        },
        {
          label: t('diagram.canvas.routeAll'),
          items: (['straight', 'avoid'] as const).map((route): MenuItem => ({
            label: t(`diagram.canvas.route.${route}`),
            disabled: (file.route?.value ?? 'straight') === route,
            run: () => options.apply(() => setDrawingRoute(file, source, route), [...picked]),
          })),
        },
      ] : []),
      ...tableItems().map((item, index) => ({ ...item, separated: index === 0 })),
      ...(options.drawingMenu?.() ?? []).map((item, index) => ({ ...item, separated: index === 0 })),
    ];
  }

  // --- 整列 --------------------------------------------------------------
  //
  // Lining shapes up by hand is what the snapping is for when there are two of
  // them; with six it is a command. Each shape gets its own offset, and they
  // all land in one write.

  type Edge = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

  function align(edge: Edge): void {
    const boxes = picked
      .map(id => [id, laid.boxes.get(id)] as const)
      .filter((pair): pair is readonly [string, Box] => pair[1] !== undefined);
    if (boxes.length < 2) return;

    const lefts = boxes.map(([, box]) => box.x);
    const rights = boxes.map(([, box]) => box.x + box.width);
    const tops = boxes.map(([, box]) => box.y);
    const bottoms = boxes.map(([, box]) => box.y + box.height);
    const target = {
      left: Math.min(...lefts),
      right: Math.max(...rights),
      centre: (Math.min(...lefts) + Math.max(...rights)) / 2,
      top: Math.min(...tops),
      bottom: Math.max(...bottoms),
      middle: (Math.min(...tops) + Math.max(...bottoms)) / 2,
    }[edge];

    const deltas = new Map<string, { x: number; y: number }>();
    for (const [id, box] of boxes) {
      switch (edge) {
        case 'left': deltas.set(id, { x: target - box.x, y: 0 }); break;
        case 'right': deltas.set(id, { x: target - (box.x + box.width), y: 0 }); break;
        case 'centre': deltas.set(id, { x: target - (box.x + box.width / 2), y: 0 }); break;
        case 'top': deltas.set(id, { x: 0, y: target - box.y }); break;
        case 'bottom': deltas.set(id, { x: 0, y: target - (box.y + box.height) }); break;
        case 'middle': deltas.set(id, { x: 0, y: target - (box.y + box.height / 2) }); break;
      }
    }
    shiftAll(deltas, dgm('diagram.did.align'));
  }

  /** Spreads the picked shapes so the gaps between them are equal. */
  function spread(axis: 'x' | 'y'): void {
    const boxes = picked
      .map(id => [id, laid.boxes.get(id)] as const)
      .filter((pair): pair is readonly [string, Box] => pair[1] !== undefined)
      .sort((a, b) => a[1][axis] - b[1][axis]);
    if (boxes.length < 3) return;
    const size = axis === 'x' ? 'width' : 'height';
    const first = boxes[0]![1];
    const last = boxes[boxes.length - 1]![1];
    const room = (last[axis] + last[size]) - first[axis]
      - boxes.reduce((total, [, box]) => total + box[size], 0);
    const gap = room / (boxes.length - 1);

    const deltas = new Map<string, { x: number; y: number }>();
    let at = first[axis];
    for (const [id, box] of boxes) {
      deltas.set(id, axis === 'x' ? { x: at - box.x, y: 0 } : { x: 0, y: at - box.y });
      at += box[size] + gap;
    }
    shiftAll(deltas, dgm('diagram.did.spread'));
  }

  /**
   * Moves each shape by its own offset. A group moves what it holds, the same
   * way dragging it does.
   */
  function shiftAll(deltas: ReadonlyMap<string, { x: number; y: number }>, what: Phrase): void {
    const pins = new Map<string, { x: number; y: number }>();
    const add = (id: string, by: { x: number; y: number }): void => {
      const node = file.nodes.find(n => n.id === id);
      if (node?.shape === 'group') {
        for (const child of groupMembers(file, id)) add(child, by);
        if (!file.layout.has(id)) return;
      }
      const box = laid.boxes.get(id);
      if (!box) return;
      pins.set(id, {
        x: round(box.x - laid.origin.x + by.x),
        y: round(box.y - laid.origin.y + by.y),
      });
    };
    // A locked shape stays: the others line up with it.
    for (const [id, by] of deltas) if (!isLocked(id)) add(id, by);
    if (pins.size === 0) return;
    options.apply(() => ({ ...pinNodes(file, source, pins), ...described(what) }), [...picked]);
  }

  // --- 操作列 ------------------------------------------------------------

  function describe(): void {
    // A shape that cannot be handed back says so before it is pressed, not
    // after: in a freely placed drawing there is no engine to hand it to.
    const at = primary();
    if (release) {
      release.disabled = picked.length !== 1 || at === undefined || !canUnpin(file, at);
      // A shape a container holds has somewhere to go back to, and saying
      // "the layout engine" about a form's own frame would mean nothing.
      const inContainer = at !== undefined && containerOf(file).has(at);
      release.textContent = inContainer ? t('diagram.canvas.backToContainer') : t('diagram.canvas.unpin');
      release.title = picked.length === 1 && at !== undefined && !canUnpin(file, at)
        && file.mode !== 'flow'
        ? t('diagram.canvas.freeCannotUnpin')
        : inContainer
          ? t('diagram.canvas.unpinToContainer')
          : t('diagram.canvas.unpinToEngine');
    }
    if (aligners) aligners.hidden = picked.length < 2;
    for (const button of spreaders) button.disabled = picked.length < 3;
    const alone = picked.length === 1 ? file.nodes.find(n => n.id === picked[0]) : undefined;
    if (liners) liners.hidden = alone?.shape !== 'line';
    const inRow = listingNow()?.held;
    if (rows) rows.hidden = inRow === undefined;
    for (const button of rowButtons) {
      const adds = button.dataset.rowAdd === 'add';
      // Everything but adding needs a row to act on. Adding is what is left
      // when there is none — otherwise an empty list has no way back.
      // A list or a menu has no depths and no branches: those buttons are not
      // shown for it at all, rather than shown and dead.
      button.hidden = button.dataset.rowOnly === 'tree' && inRow?.icon !== 'ui/tree';
      button.disabled = row === undefined && !adds;
      const words = rowWords(inRow?.icon);
      if (adds) {
        button.title = row !== undefined ? words.below : (inRow?.items.length ?? 0) === 0 ? words.first : words.last;
      } else if (button.dataset.rowAdd === 'drop') button.title = words.drop;
    }
    for (const button of lookButtons) {
      const [property, value] = (button.dataset.look ?? '=').split('=');
      button.classList.toggle('dp-canvas-on',
        alone !== undefined
        && lookOf(property ?? '', alone.id) === (value === '' ? undefined : value));
    }
    if (!where) return;
    if (naming) naming.hidden = true;
    if (connectOn) {
      // What to press is said on the drawing: words that long here would push the button away.
      where.textContent = t('diagram.canvas.connect');
      return;
    }
    const chosen = lineOf(line);
    if (chosen) {
      where.textContent = t('diagram.canvas.lineName', { from: chosen.edge.from, to: chosen.edge.to });
      if (hint) {
        hint.textContent = t('diagram.canvas.lineHint');
      }
      return;
    }
    if (hint) {
      // A row is picked inside a shape, so the line about the shape would be
      // answering a question nobody asked. The buttons are small pictures;
      // this is where they are named.
      hint.textContent = row !== undefined
        ? rowWords(listingNow()?.held.icon).hint
        : alone?.shape === 'line'
          ? t('diagram.canvas.lineShapeHint')
          : HINT;
    }
    if (picked.length > 1) {
      where.textContent = t('diagram.canvas.pickedCount', { count: picked.length });
      return;
    }
    const box = preview?.box ?? boxOf(at);
    if (at === undefined || !box) {
      where.textContent = t('diagram.canvas.pickShape');
      return;
    }
    const pinned = file.layout.has(at) ? t('diagram.canvas.pinned') : t('diagram.canvas.auto');
    if (naming && file.nodes.some(node => node.id === at)) {
      naming.hidden = false;
      // Not while it is being typed in: a redraw must not take the words back.
      if (owner.activeElement !== naming || naming.dataset.id !== at) naming.value = at;
      naming.dataset.id = at;
      naming.size = Math.max(6, at.length + 2);
      where.textContent = `${round(box.x - laid.origin.x)}, `
        + `${round(box.y - laid.origin.y)}  ${round(box.width)}×${round(box.height)}  (${pinned})`;
      return;
    }
    where.textContent = `${at}  ${round(box.x - laid.origin.x)}, `
      + `${round(box.y - laid.origin.y)}  ${round(box.width)}×${round(box.height)}  (${pinned})`;
  }

  /**
   * What a declaration says for this shape now. `arrow: none` and no `arrow` at
   * all are the same drawing, so they are the same answer: a button should be
   * marked for what is on screen, not for which words happen to be in the file.
   */
  function lookOf(property: string, id: string): string | undefined {
    const value = file.style.get(id)?.get(property);
    return property === 'arrow' && value === 'none' ? undefined : value;
  }

  function createBar(): HTMLElement {
    const node = element('div', 'dp-canvas-bar');
    // The picked shape's name, to change where it is shown: renaming it
    // renames every line that names it.
    naming = owner.createElement('input');
    naming.className = 'dp-canvas-name';
    naming.spellcheck = false;
    naming.title = t('diagram.canvas.renameTitle');
    naming.hidden = true;
    naming.addEventListener('pointerdown', event => event.stopPropagation());
    naming.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      const box = naming!;
      const was = box.dataset.id ?? '';
      if (event.key === 'Escape') { event.preventDefault(); box.value = was; stage.focus({ preventScroll: true }); return; }
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const now = box.value.trim();
      if (now === '' || now === was) { box.value = was; stage.focus({ preventScroll: true }); return; }
      rename(was, now);
    });
    naming.addEventListener('blur', () => { naming!.value = naming!.dataset.id ?? ''; });
    node.append(naming);
    where = element('span', 'dp-canvas-where');
    node.append(where);

    const add = (label: string, title: string, run: () => void): HTMLButtonElement => {
      const button = owner.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = title;
      button.addEventListener('mousedown', event => {
        event.preventDefault();
        event.stopPropagation();
        run();
      });
      node.append(button);
      return button;
    };

    // Lining up is a command once there are more than two shapes, so the row
    // appears with the selection that makes it mean something.
    aligners = element('span', 'dp-canvas-aligners');
    const spread_: HTMLButtonElement[] = [];
    const icon = (picture: string, title: string, run: () => void, keep = false): void => {
      const button = owner.createElement('button');
      button.type = 'button';
      button.className = 'dp-canvas-icon';
      button.innerHTML = picture;
      button.title = title;
      button.addEventListener('mousedown', event => {
        event.preventDefault();
        event.stopPropagation();
        run();
      });
      aligners?.append(button);
      if (keep) spread_.push(button);
    };
    icon(alignIcon('left'), t('diagram.canvas.alignLeft'), () => align('left'));
    icon(alignIcon('centre'), t('diagram.canvas.alignCentre'), () => align('centre'));
    icon(alignIcon('right'), t('diagram.canvas.alignRight'), () => align('right'));
    icon(alignIcon('top'), t('diagram.canvas.alignTop'), () => align('top'));
    icon(alignIcon('middle'), t('diagram.canvas.alignMiddle'), () => align('middle'));
    icon(alignIcon('bottom'), t('diagram.canvas.alignBottom'), () => align('bottom'));
    icon(alignIcon('spread-x'), t('diagram.canvas.spreadX'), () => spread('x'), true);
    icon(alignIcon('spread-y'), t('diagram.canvas.spreadY'), () => spread('y'), true);
    spreaders = spread_;
    node.append(aligners);

    // The look of a line: where it points, how thick it is. It appears with a
    // line picked, the way the lining-up row appears with several shapes — and
    // it writes to the style section, which is where every other look lives.
    liners = element('span', 'dp-canvas-liners');
    const looks: HTMLButtonElement[] = [];
    const look = (
      picture: string, title: string, property: string, value: string | undefined,
    ): void => {
      const button = owner.createElement('button');
      button.type = 'button';
      button.className = 'dp-canvas-icon';
      button.innerHTML = picture;
      button.title = title;
      button.dataset.look = `${property}=${value ?? ''}`;
      button.addEventListener('mousedown', event => {
        event.preventDefault();
        event.stopPropagation();
        const id = primary();
        if (id === undefined || lookOf(property, id) === value) return;
        options.apply(() => setNodeStyle(file, source, id, { [property]: value }), [id]);
      });
      liners?.append(button);
      looks.push(button);
    };
    look(lineIcon('arrow-none'), t('diagram.canvas.arrowNone'), 'arrow', undefined);
    look(lineIcon('arrow-end'), t('diagram.canvas.arrowEnd'), 'arrow', 'end');
    look(lineIcon('arrow-start'), t('diagram.canvas.arrowStart'), 'arrow', 'start');
    look(lineIcon('arrow-both'), t('diagram.canvas.arrowBoth'), 'arrow', 'both');
    look(lineIcon('weight-1'), t('diagram.canvas.weightThin'), 'weight', undefined);
    look(lineIcon('weight-2'), t('diagram.canvas.weightMedium'), 'weight', '2.5');
    look(lineIcon('weight-4'), t('diagram.canvas.weightThick'), 'weight', '4');
    lookButtons = looks;
    node.append(liners);

    // The rows of a tree, a list or a menu. One row at a time, because that is
    // how they are read and how they are written.
    rows = element('span', 'dp-canvas-rows');
    const rowed: HTMLButtonElement[] = [];
    const onRow = (
      picture: string, title: string, run: () => void, only?: 'tree', marks?: 'add' | 'drop',
    ): void => {
      const button = owner.createElement('button');
      button.type = 'button';
      button.className = 'dp-canvas-icon';
      button.innerHTML = picture;
      button.title = title;
      if (only) button.dataset.rowOnly = only;
      if (marks) button.dataset.rowAdd = marks;
      button.addEventListener('mousedown', event => {
        event.preventDefault();
        event.stopPropagation();
        run();
      });
      rows?.append(button);
      rowed.push(button);
    };
    // Every one of these acts on the branch, not on the line: a row and what
    // is nested under it are one thing on the screen, and moving or removing
    // the row alone would leave its children hanging off whatever came before
    // — a different tree than the one anybody asked for, and sometimes one
    // with a gap in its depths that cannot be drawn at all.
    onRow(rowIcon('add'), t('diagram.canvas.addRowBelow'), addRowHere, undefined, 'add');
    onRow(rowIcon('drop'), t('diagram.canvas.dropRow'), dropRowHere, undefined, 'drop');
    onRow(rowIcon('in'), t('diagram.canvas.deeper'), () => changeRows((items, at) => {
      // A row can only be as deep as one step past the row above it: a gap in
      // the depths is a tree nobody can draw.
      const most = at === 0 ? 0 : (items[at - 1]?.depth ?? 0) + 1;
      const one = items[at];
      if (!one || one.depth >= most) return undefined;
      return { items: deepen(items, at, 1), at };
    }), 'tree');
    onRow(rowIcon('out'), t('diagram.canvas.shallower'), () => changeRows((items, at) => {
      const one = items[at];
      if (!one || one.depth === 0) return undefined;
      return { items: deepen(items, at, -1), at };
    }), 'tree');
    onRow(rowIcon('pick'), t('diagram.canvas.pickRow'), () => changeRows((items, at) => {
      const was = items[at]?.picked ?? false;
      // One row at a time is chosen, as on the screen being drawn.
      return { items: items.map((one, i) => ({ ...one, picked: i === at && !was })), at };
    }));
    onRow(rowIcon('fold'), t('diagram.canvas.fold'), () => changeRows((items, at) => {
      const one = items[at];
      if (!one) return undefined;
      items[at] = { ...one, closed: !one.closed };
      return { items, at };
    }), 'tree');
    rowButtons = rowed;
    node.append(rows);

    // One menu for everything that can be put on the drawing — parts, shapes,
    // pictures — and one for what can be done to what is picked. The rest
    // (back to automatic, the item table) lives in those two.
    add(t('diagram.canvas.add'), t('diagram.canvas.addTitle'), () => {
      const at = bar.getBoundingClientRect();
      menu.open(at.left + 8, at.bottom + 4, everythingItems());
    });
    // A line: this, then its two ends. Pressed again, it is called off.
    add(t('diagram.canvas.addLine'), t('diagram.canvas.addLineTitle'), () => setConnect(!connectOn))
      .classList.add('dp-canvas-connect-button');
    // Area selection, on until it is pressed again.
    // Read from the map, not through bandMode(): the bar is built before that is declared.
    const banding = add(t('diagram.canvas.bandMode'), t('diagram.canvas.bandModeTitle'), () => {
      if (connectOn) setConnect(false);
      bandModes.set(owner, bandModes.get(owner) !== true);
      showBandMode();
    });
    banding.classList.add('dp-canvas-band-button');
    banding.classList.toggle('dp-canvas-on', bandModes.get(owner) === true);
    // The notes, shown or hidden all at once: hidden, a pointer resting on a
    // shape still reads its note.
    if (hasNotes(file)) {
      const showing = add(t('diagram.canvas.notes'), t('diagram.canvas.notesTitle'), () => {
        notesHidden.set(owner, notesHidden.get(owner) !== true);
        showNotes();
      });
      const showNotes = (): void => {
        const hidden = notesHidden.get(owner) === true;
        showing.classList.toggle('dp-canvas-on', !hidden);
        showing.setAttribute('aria-pressed', String(!hidden));
        stage.classList.toggle('dp-annotations-off', hidden);
      };
      showNotes();
    }
    // What is fixed by hand, marked for as long as it is asked for.
    add(t('diagram.canvas.fixed'), t('diagram.canvas.fixedTitle'), toggleFixed).classList.add('dp-canvas-fixed-button');
    add(t('diagram.canvas.source'), t('diagram.canvas.sourceTitle'), () => {
      const open = options.openSourceFile;
      if (!open) { options.showSource(); return; }
      const at = bar.getBoundingClientRect();
      menu.open(at.left + 8, at.bottom + 4, [
        { label: t('diagram.canvas.sourceFile'), run: open },
        { label: t('diagram.canvas.sourceHere'), run: () => options.showSource() },
      ]);
    });
    add(t('diagram.canvas.more'), t('diagram.canvas.moreTitle'), () => {
      const at = bar.getBoundingClientRect();
      menu.open(at.right - 8, at.bottom + 4, pickedItems());
    }).classList.add('dp-canvas-more');

    hint = element('span', 'dp-canvas-hint');
    hint.textContent = HINT;
    node.append(hint);
    return node;
  }

  describe();
  paint();
  return {
    element: root,
    focus: () => {
      stage.focus({ preventScroll: true });
      // The label of an input just added: its words are what comes next.
      const pending = textPicks.get(owner);
      textPicks.delete(owner);
      if (pending !== undefined && file.nodes.some(n => n.id === pending)) beginText(pending);
    },
  };
}

/** Ids come from the file, so they may hold anything a quoted name can. */
function cssEscape(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

function round(value: number): number {
  return Math.round(value);
}

/**
 * A label as it is typed: each `\n` the file spells is a line of the box.
 * Any other backslash pair is left as written, so `\\n` (a backslash, then
 * an n) stays what it was.
 */
export function labelToLines(label: string): string {
  let out = '';
  for (let i = 0; i < label.length; i++) {
    const char = label[i]!;
    if (char === '\\' && i + 1 < label.length) {
      const next = label[i + 1]!;
      out += next === 'n' ? '\n' : char + next;
      i++;
      continue;
    }
    out += char;
  }
  return out;
}

/** The box's lines written back as the file spells them: one line, `\n` between. */
export function linesToLabel(lines: string): string {
  return lines.replace(/\r\n?/g, '\n').replace(/\n/g, '\\n');
}
