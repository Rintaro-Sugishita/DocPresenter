// A screen and the table that lists its items.
//
// A screen is drawn and its item list is written, and until now the two said
// the same things twice: which items there are, in what order, with what
// number. The screen is where the items are, so it says which there are and in
// what order; the table is where an item's nature is written — its type, if it
// is required, which way its text runs — so the screen reads that from it. The
// shape's id is what joins a row to a shape; a number is computed from both and
// written in neither.
//
// A table drawn on the screen is the one place where an item is not a shape:
// its rows repeat, so a column is the item — a check box in every row is one
// item, "選択", not one per row. Its heading names it and the table numbers
// it under itself (3-1, 3-2). A footer row (a total) holds shapes that are
// items of their own, numbered under the table the same way.
//
// Like the parts, the table is read by the host and applied before anything
// else sees the drawing, so the renderer, the canvas and the PPTX writer only
// meet ordinary styles and a list of marks to draw.

import {
  byteLength, displayWidth, escapeCell, replaceField, splitFields, splitGridRow,
  DEFAULT_LOCALE, described, type ByteSpan, type Edit, type Locale, type Phrase,
} from '@docpresenter/base';
import { EMPTY_CELL, containerOf, isTable, members, rowRoles } from './arrange.js';
import { DIAGRAM_MESSAGES, dgm } from './messages.js';
import type { DiagramFile, ItemLink, ItemLinks } from './model.js';
import { DiagramEditError } from './edits.js';
import { isDisabled } from './states.js';

/** Reads a file named by the drawing, as written in it. */
type Reader = (path: string) => string | undefined;

/** One body line of the table. */
export interface ItemTableRow {
  /** The cells as a reader sees them: `^` already replaced by what it merges with. */
  readonly cells: readonly string[];
  /** The cells as written. */
  readonly written: readonly string[];
  readonly text: string;
  readonly span: ByteSpan;
}

/** The grid of a `.table`, as much of it as a screen needs. */
export interface ItemTable {
  readonly headers: readonly string[];
  readonly delimiter: { readonly text: string; readonly span: ByteSpan };
  readonly rows: readonly ItemTableRow[];
  /** From the first body line to the last; empty, after the delimiter, when there are none. */
  readonly body: ByteSpan;
}

/**
 * The headers each column is known by. A table is written in its author's
 * language, so both are read; the first of each is what this tool writes.
 */
const HEADERS = {
  id: ['ID', '項目ID', 'Item ID'],
  number: ['No', 'No.', '番号', '#', 'Number'],
  name: ['項目名', '名前', 'Name', 'Item'],
  category: ['分類', '種別', 'Category', 'Kind'],
  required: ['必須', 'Required'],
  align: ['寄せ', '配置', 'Align', 'Alignment'],
  type: ['型', 'データ型', 'Type', 'Data type'],
} as const;

export type ItemColumn = keyof typeof HEADERS;

/** A cell written `#`: a number computed from the row's place. */
export const AUTO_NUMBER = '#';
/**
 * A cell written `#-#`: a number under the last `#` above it. What is in a
 * table on the screen is numbered under the table (3-1, 3-2), and the item
 * table has to say so too, or its own numbers count on past the table.
 */
export const AUTO_SUB_NUMBER = '#-#';
/** Whether a cell is one of the two that are numbered by their place. */
const isAuto = (cell: string): boolean => cell === AUTO_NUMBER || cell === AUTO_SUB_NUMBER;
const MERGE_UP = '^';
/** What a cell that says "nothing here" is written as. */
const NOTHING = new Set(['', '—', '―', '-', '–', '−']);
const YES = new Set(['○', '◯', '●', '✓', '✔', '必須', 'yes', 'y', 'true', 'required']);
const NO = new Set(['×', '✕', '任意', 'no', 'n', 'false', 'optional']);
const ALIGN: Readonly<Record<string, 'left' | 'center' | 'right'>> = {
  '左': 'left', '左寄せ': 'left', 'left': 'left',
  '中央': 'center', '中': 'center', '中央寄せ': 'center', 'center': 'center', 'centre': 'center',
  '右': 'right', '右寄せ': 'right', 'right': 'right',
};
/** The shipped pictures of controls, and the kind of item each is. */
const PICTURE_ITEMS: Readonly<Record<string, string>> = {
  'ui/check': '入力', 'ui/check-on': '入力', 'ui/radio': '入力', 'ui/radio-on': '入力',
  'ui/select': '入力', 'ui/spinner': '入力', 'ui/slider': '入力',
  'ui/grid': '表示', 'ui/list': '表示', 'ui/tree': '表示', 'ui/menu': '操作', 'ui/radios': '入力',
};
/** What a shape's own style says to keep it off the item table: `item: no` (or `none`). */
const NOT_AN_ITEM = new Set(['no', 'none']);

/** Whether a shape's own style keeps it off the item table. */
export function isLeftOut(diagram: DiagramFile, id: string): boolean {
  return NOT_AN_ITEM.has(diagram.style.get(id)?.get('item')?.trim().toLowerCase() ?? '');
}

/** The kinds that take a value, which an input that cannot be used does not. */
const INPUT_KINDS = new Set(['入力', 'input']);

/** Whether a shape is a label: words written as the `label` part. */
function isLabelPart(diagram: DiagramFile, id: string): boolean {
  const node = diagram.nodes.find(one => one.id === id);
  return node !== undefined && node.shape === 'text' && node.text.trim() !== '' && LABEL_PARTS.has(diagram.partOf.get(id) ?? '');
}

/**
 * The label that names another one: the member before it in its stack, or
 * the cell before it or over it in a grid — when `isLabel` says it is one.
 */
function labelBefore(diagram: DiagramFile, id: string, isLabel: (id: string) => boolean): string | undefined {
  const holder = containerOf(diagram).get(id);
  const container = holder === undefined ? undefined : diagram.containers.get(holder);
  if (!container || container.kind === 'tabs') return undefined;
  if (container.kind === 'grid') {
    const r = container.cells.findIndex(cells => cells.includes(id));
    const c = container.cells[r]!.indexOf(id);
    const before = container.cells[r]![c - 1];
    if (before !== undefined && before !== id && before !== EMPTY_CELL && isLabel(before)) return before;
    const above = r > 0 ? container.cells[r - 1]![c] : undefined;
    return above !== undefined && above !== EMPTY_CELL && isLabel(above) ? above : undefined;
  }
  const all = members(container);
  const before = all[all.indexOf(id) - 1];
  return before !== undefined && isLabel(before) ? before : undefined;
}

/** The parts that are items when they stand on their own: the label. */
const LABEL_PARTS = new Set(['label']);
/** What a label standing on its own is, as an item. */
const LABEL_ITEM = '表示';
const ITEMS = new WeakMap<DiagramFile, ReadonlyMap<string, string>>();

/** The grid of a table file, or undefined when it has none. */
export function readItemTable(source: string): ItemTable | undefined {
  const ended = source.split('\n');
  let at = 0;
  const lines = ended.map(raw => {
    const line = raw.replace(/\r$/, '');
    const lead = line.length - line.trimStart().length;
    const text = line.trim();
    const start = at + byteLength(line.slice(0, lead));
    at += byteLength(raw) + 1;
    return { text, span: { start, end: start + byteLength(text) } };
  });
  let i = 0;
  while (i < lines.length && (lines[i]!.text === '' || lines[i]!.text.startsWith('#'))) i++;
  const grid: { text: string; span: ByteSpan }[] = [];
  for (; i < lines.length && lines[i]!.text.startsWith('|'); i++) grid.push(lines[i]!);
  if (grid.length < 2) return undefined;

  const headers = splitGridRow(grid[0]!.text);
  const above: string[] = [];
  const rows = grid.slice(2).map(line => {
    const written = splitGridRow(line.text);
    const cells = headers.map((_, c) => {
      const cell = written[c] ?? '';
      const value = cell === MERGE_UP ? above[c] ?? '' : cell;
      above[c] = value;
      return value;
    });
    return { cells, written, text: line.text, span: line.span };
  });
  const delimiter = grid[1]!;
  const body = rows.length === 0
    ? { start: delimiter.span.end, end: delimiter.span.end }
    : { start: rows[0]!.span.start, end: rows[rows.length - 1]!.span.end };
  return { headers, delimiter, rows, body };
}

/** Which column holds what, by header. */
export function itemColumns(headers: readonly string[]): Partial<Record<ItemColumn, number>> {
  const found: Partial<Record<ItemColumn, number>> = {};
  for (const [kind, names] of Object.entries(HEADERS) as [ItemColumn, readonly string[]][]) {
    const index = headers.findIndex(header =>
      names.some(name => name.toLowerCase() === header.trim().toLowerCase())
      || ownHeaders.get(header.trim().toLowerCase()) === kind);
    if (index >= 0) found[kind] = index;
  }
  return found;
}

/** One column of a new item table: its heading, what it holds, how it is aligned. */
export interface ItemTableColumn {
  readonly header: string;
  /** What the tool reads and writes there; none for a column the team fills in. */
  readonly role?: ItemColumn | undefined;
  readonly align?: 'left' | 'center' | 'right' | undefined;
}

/** The headings a repository gives the columns, beyond the ones every table is read with. */
let ownHeaders = new Map<string, ItemColumn>();
/** The columns a repository gives a new item table, or none for the shipped ones. */
let ownColumns: readonly ItemTableColumn[] | undefined;

/**
 * The item table as a repository defines it, from its settings
 * (`.docpresenter/settings.yml`), already read:
 *
 *   items:
 *     columns:
 *       - 分類: category
 *       - No: number
 *       - ID: id
 *       - 論理名: name
 *       - 桁数            # filled in by the team; the tool writes nothing there
 *
 * A heading given a role is read as that column in every item table, so a
 * table written with the team's own words joins its screen. Called with
 * nothing, the shipped columns come back.
 */
export function useItemSettings(settings: unknown): void {
  const listed = (settings as { items?: { columns?: unknown } } | null | undefined)?.items?.columns;
  ownHeaders = new Map();
  ownColumns = undefined;
  if (!Array.isArray(listed)) return;
  const roles = new Set(Object.keys(HEADERS));
  const columns: ItemTableColumn[] = [];
  for (const one of listed) {
    if (typeof one === 'string' && one.trim() !== '') { columns.push({ header: one.trim() }); continue; }
    if (!one || typeof one !== 'object') continue;
    for (const [header, value] of Object.entries(one as Record<string, unknown>)) {
      const role = typeof value === 'string' && roles.has(value.trim()) ? value.trim() as ItemColumn : undefined;
      columns.push({
        header, role,
        align: role === 'number' ? 'right' : role === 'required' || role === 'align' ? 'center' : undefined,
      });
      if (role !== undefined) ownHeaders.set(header.trim().toLowerCase(), role);
    }
  }
  if (columns.length > 0) ownColumns = columns;
}

/**
 * The shapes of a screen in the order a reader meets them: as the file lists
 * them, except that a container is read through — what it holds, in the order
 * it holds it — before going on. A shape a container holds is met there and
 * not again.
 */
export function readingOrder(diagram: DiagramFile): readonly string[] {
  const held = containerOf(diagram);
  const groups = new Map<string, readonly string[]>();
  for (const node of diagram.nodes) if (node.shape === 'group') groups.set(node.id, node.children);
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string, depth: number): void => {
    if (seen.has(id) || depth > 64) return;
    seen.add(id);
    order.push(id);
    const container = diagram.containers.get(id);
    for (const child of container ? members(container) : groups.get(id) ?? []) visit(child, depth + 1);
  };
  const inGroup = new Set([...groups.values()].flat());
  for (const node of diagram.nodes) if (!held.has(node.id) && !inGroup.has(node.id)) visit(node.id, 0);
  for (const node of diagram.nodes) visit(node.id, 0);
  return order.filter(id => diagram.nodes.some(node => node.id === id));
}

/**
 * The shapes that are items, with what kind of item each is.
 *
 * A part says it is one (`item: 入力`) — that is a decision about a product's
 * screens, not about drawings, so it lives with the parts and can be changed
 * there. One shape opts out with `item: none` in its own style.
 */
export function itemShapes(diagram: DiagramFile): ReadonlyMap<string, string> {
  const cached = ITEMS.get(diagram);
  if (cached) return cached;
  const found = new Map<string, string>();
  for (const node of diagram.nodes) {
    const rule = diagram.style.get(node.id);
    // A screen drawn with no library holds the shipped pictures themselves
    // (`{ icon: ui/check-on }`), and a check box is an item however it was put
    // there. The library's word wins where it says one.
    const kind = rule?.get('item') ?? PICTURE_ITEMS[rule?.get('icon') ?? ''];
    if (kind === undefined || NOT_AN_ITEM.has(kind.trim().toLowerCase()) || kind.trim() === '') continue;
    // An input that cannot be used shows a value; it takes none.
    const own = kind.trim();
    found.set(node.id, INPUT_KINDS.has(own.toLowerCase()) && isDisabled(rule) ? SHOWN : own);
  }
  // A label standing on its own — a message, a value shown — is an item too:
  // it is on the screen, and a specification lists it. A label that names an
  // input is that input's name, not an item of its own, and a table's
  // headings and cells are its columns. One kept off says `item: no`, as any
  // item can.
  if (diagram.mode === 'free') {
    const captions = new Set([...found.keys()].map(id => labelOf(diagram, id, found)).filter(one => one !== undefined));
    const inTables = new Set<string>();
    for (const container of diagram.containers.values()) {
      if (!isTable(diagram, container.id)) continue;
      for (const member of members(container)) { inTables.add(member); for (const inner of heldUnder(diagram, member)) inTables.add(inner); }
    }
    // In the order a reader meets them, so that of a label and the label
    // after it — "氏名" over "山田 太郎" — the first is the second's name and
    // the second is the item: a value shown, named like any input.
    const labels = new Set<string>();
    const named = new Set<string>();
    for (const id of readingOrder(diagram)) {
      const node = diagram.nodes.find(one => one.id === id)!;
      if (found.has(node.id) || node.shape !== 'text' || node.text.trim() === '') continue;
      if (diagram.containers.has(node.id) || captions.has(node.id) || inTables.has(node.id)) continue;
      // The `label` part: a title or a hint is the screen's furniture, and is
      // listed only when its own style asks (`item: 表示`).
      if (!LABEL_PARTS.has(diagram.partOf.get(node.id) ?? '') || isLeftOut(diagram, node.id)) continue;
      // The label just before it in its stack — or before it or over it in a
      // grid — names it, when that is a label not already naming another.
      const found_ = labelBefore(diagram, node.id, id => labels.has(id) || (!found.has(id) && isLabelPart(diagram, id)));
      // A value already named by the label before it is not the next one's
      // name: 氏名 / 山田 / 住所 / 東京 is two pairs, not a chain.
      const name = found_ !== undefined && named.has(found_) ? undefined : found_;
      if (name !== undefined) {
        if (labels.has(name)) { found.delete(name); labels.delete(name); }
        captions.add(name);
        named.add(node.id);
      }
      found.set(node.id, LABEL_ITEM);
      labels.add(node.id);
    }
  }
  ITEMS.set(diagram, found);
  return found;
}

/** A column of a table on the screen: one item, whatever its rows hold. */
export interface TableColumn {
  /** What the item table calls it: the table's id, a dot, the column's name. */
  readonly id: string;
  readonly table: string;
  readonly col: number;
  /** As `cols:` names it, or its number from 1 when it is given no name. */
  readonly name: string;
  /** The words in the last heading row that name it, when they are words. */
  readonly heading: string | undefined;
  /** The cells of its body rows, top to bottom. */
  readonly cells: readonly string[];
}

/** What a column whose cells are not items holds: values shown, not entered. */
const SHOWN = '表示';

/** The id the item table gives a column of a table. */
export function columnId(table: string, name: string): string {
  return `${table}.${name}`;
}

/** The columns of a table, as items. None for a shape that is not a table. */
export function tableColumns(diagram: DiagramFile, table: string, items = itemShapes(diagram)): readonly TableColumn[] {
  const grid = diagram.containers.get(table);
  if (!grid || !isTable(diagram, table)) return [];
  const { head, foot } = rowRoles(grid);
  const byId = new Map(diagram.nodes.map(node => [node.id, node]));
  const width = Math.max(0, ...grid.cells.map(row => row.length));
  // A name written in two columns (a merged cell) belongs to neither.
  const across = (cell: string): boolean => grid.cells.some(row => row.filter(one => one === cell).length > 1);
  const caption = (cell: string | undefined): cell is string => {
    const node = cell === undefined || cell === EMPTY_CELL ? undefined : byId.get(cell);
    return node !== undefined && node.shape === 'text' && node.text.trim() !== ''
      && !items.has(node.id) && !diagram.containers.has(node.id) && !across(node.id);
  };
  const body = grid.cells.slice(head, grid.cells.length - foot);
  const out: TableColumn[] = [];
  for (let col = 0; col < width; col++) {
    const name = grid.names[col] ?? String(col + 1);
    const top = head > 0 ? grid.cells[head - 1]![col] : undefined;
    const cells = [...new Set(body.map(row => row[col])
      .filter((cell): cell is string => cell !== undefined && cell !== EMPTY_CELL && !across(cell)))];
    out.push({ id: columnId(table, name), table, col, name, heading: caption(top) ? top : undefined, cells });
  }
  return out;
}

/**
 * One item of a screen: a shape, or a column of a table.
 *
 * `at` is where its number goes, `label` the caption "required" goes after,
 * `shapes` what the item table's alignment is applied to.
 */
export interface ScreenItem {
  readonly id: string;
  readonly kind: string;
  readonly at: string;
  readonly label: string | undefined;
  readonly parent: string | undefined;
  readonly shapes: readonly string[];
}

/** The screen in the order a reader meets it, with its tables read by column. */
interface ScreenOrder {
  /** Shapes and columns, each once. A column comes straight after its table. */
  readonly order: readonly string[];
  readonly columns: ReadonlyMap<string, TableColumn>;
  /** For a cell of a column (a body cell, a heading's words): the column. */
  readonly cellOf: ReadonlyMap<string, string>;
  /** For a column, and a shape in a table's heading or footer: the table. */
  readonly parentOf: ReadonlyMap<string, string>;
}

/**
 * What a cell holds when the cell is an arrangement of its own — a check box
 * and its words in a row, say: everything under it, at any depth.
 */
function heldUnder(diagram: DiagramFile, id: string): string[] {
  const out: string[] = [];
  const visit = (at: string, depth: number): void => {
    const container = diagram.containers.get(at);
    if (!container || depth > 32) return;
    for (const member of members(container)) {
      if (member === at || out.includes(member)) continue;
      out.push(member);
      visit(member, depth + 1);
    }
  };
  visit(id, 0);
  return out;
}

function screenOrder(diagram: DiagramFile, items = itemShapes(diagram)): ScreenOrder {
  const columns = new Map<string, TableColumn>();
  const cellOf = new Map<string, string>();
  const parentOf = new Map<string, string>();
  const byTable = new Map<string, readonly TableColumn[]>();
  for (const container of diagram.containers.values()) {
    const found = tableColumns(diagram, container.id, items);
    if (found.length === 0) continue;
    byTable.set(container.id, found);
    for (const column of found) {
      columns.set(column.id, column);
      parentOf.set(column.id, column.table);
      // A cell of the column is the column, and so is what a cell holds: a
      // row of a check box and its words is one cell of the column.
      for (const cell of column.cells) {
        cellOf.set(cell, column.id);
        for (const inner of heldUnder(diagram, cell)) cellOf.set(inner, column.id);
      }
      if (column.heading !== undefined) cellOf.set(column.heading, column.id);
    }
    for (const member of members(container)) if (!cellOf.has(member)) parentOf.set(member, container.id);
  }
  const order: string[] = [];
  for (const id of readingOrder(diagram)) {
    if (cellOf.has(id)) continue;
    order.push(id);
    for (const column of byTable.get(id) ?? []) order.push(column.id);
  }
  return { order, columns, cellOf, parentOf };
}

/** The items of a screen in its reading order: its shapes that are items, and its tables' columns. */
export function screenItems(diagram: DiagramFile): readonly ScreenItem[] {
  const kinds = itemShapes(diagram);
  const screen = screenOrder(diagram, kinds);
  const out: ScreenItem[] = [];
  for (const id of screen.order) {
    const column = screen.columns.get(id);
    if (column) {
      const kind = column.cells.flatMap(cell => [cell, ...heldUnder(diagram, cell)])
        .map(cell => kinds.get(cell)).find(one => one !== undefined) ?? SHOWN;
      out.push({
        id, kind, at: column.heading ?? column.cells[0] ?? column.table, label: column.heading,
        parent: column.table, shapes: column.cells,
      });
    } else if (kinds.has(id)) {
      out.push({
        id, kind: kinds.get(id)!, at: id, label: labelOf(diagram, id, kinds),
        parent: screen.parentOf.get(id), shapes: [id],
      });
    }
  }
  return out;
}

/** The item a shape is part of: the column for a cell of a table, the shape itself otherwise. */
export function itemOfShape(diagram: DiagramFile, id: string): string {
  return screenOrder(diagram).cellOf.get(id) ?? id;
}

/** The shape an item is drawn as: the first cell of a column, the shape itself otherwise. */
function shapeOfItem(diagram: DiagramFile, id: string): string {
  return screenOrder(diagram).columns.get(id)?.cells[0] ?? id;
}

/**
 * The words that name an item on the screen: the text beside it, or its own.
 *
 * A field is a caption and a box, and which comes first is how the container
 * starts: a stack that opens with a caption puts each caption before its box
 * (`ログイン ID` over its input), one that opens with a box puts it after (a
 * check box and the words to its right). In a grid — a form with its labels
 * on the left — it is the cell before it on the same row. A shape with
 * neither beside it — a button — is named by its own words. Asked again of
 * the container when the shape has no neighbour there, because a row of two
 * inputs shares the caption above the row.
 */
export function labelOf(diagram: DiagramFile, id: string, items?: ReadonlyMap<string, string>): string | undefined {
  const kinds = items ?? itemShapes(diagram);
  const held = containerOf(diagram);
  const byId = new Map(diagram.nodes.map(node => [node.id, node]));
  const isCaption = (name: string | undefined): boolean => {
    const node = name === undefined ? undefined : byId.get(name);
    return node !== undefined && node.shape === 'text' && node.text.trim() !== ''
      && !kinds.has(node.id) && !diagram.containers.has(node.id);
  };
  let at = id;
  for (let depth = 0; depth < 32; depth++) {
    const holder = held.get(at);
    const container = holder === undefined ? undefined : diagram.containers.get(holder);
    if (!container || container.kind === 'tabs') break;
    // A form of labels on the left is a grid with the caption in the cell
    // before the item, on the same row.
    if (container.kind === 'grid') {
      const r = container.cells.findIndex(cells => cells.includes(at));
      const row = container.cells[r];
      const c = row?.indexOf(at) ?? -1;
      const before = row?.[c - 1];
      if (before !== at && isCaption(before)) return before;
      // Or the cell over it in its column — a grid of fields with their
      // labels above them — unless that cell names the whole row.
      const above = r > 0 ? container.cells[r - 1]?.[c] : undefined;
      if (above !== undefined && above !== at && isCaption(above)
        && container.cells[r - 1]!.filter(cell => cell === above).length === 1) return above;
      break;
    }
    const all = members(container);
    const index = all.indexOf(at);
    const before = isCaption(all[0]);
    const next = before ? all[index - 1] : all[index + 1];
    if (isCaption(next)) return next;
    at = holder!;
  }
  return undefined;
}

/**
 * The items whose own words are their name: a button says what it does, a
 * check box what it turns on. What a text box, a list or a message holds is a
 * sample of what will be there — an address, a sentence — and naming the item
 * after it would name it after whatever the drawing happens to show.
 */
const NAMED_BY_OWN_WORDS = new Set(['操作', 'action', 'operation']);
const LABELLED_PICTURES = new Set(['ui/check', 'ui/check-on', 'ui/radio', 'ui/radio-on']);

/** What an item is called on the screen; empty when nothing on it says. */
export function itemName(diagram: DiagramFile, id: string, items?: ReadonlyMap<string, string>): string {
  const kinds = items ?? itemShapes(diagram);
  const byId = new Map(diagram.nodes.map(node => [node.id, node]));
  // A column is called what its heading says, or what `cols:` names it.
  const column = screenOrder(diagram, kinds).columns.get(id);
  if (column) return column.heading === undefined ? column.name : byId.get(column.heading)?.text.trim() ?? column.name;
  const label = labelOf(diagram, id, kinds);
  if (label !== undefined) return byId.get(label)?.text.trim() ?? '';
  const kind = kinds.get(id)?.trim().toLowerCase() ?? '';
  const named = NAMED_BY_OWN_WORDS.has(kind) || LABELLED_PICTURES.has(diagram.style.get(id)?.get('icon') ?? '');
  return named ? byId.get(id)?.text.trim() ?? '' : '';
}

/**
 * The drawing with its item table applied: what is numbered and required,
 * the alignment the table gives, and what did not join.
 */
export function withItems(diagram: DiagramFile, read: Reader): DiagramFile {
  const written = diagram.itemTable;
  if (written === undefined || diagram.mode !== 'free') return diagram;
  const path = written.path;
  const notes: Phrase[] = [];
  const done = (links: Map<string, ItemLink>, style = diagram.style): DiagramFile => ({
    ...diagram, style, itemLinks: { path, links, notes, mark: requiredMark(diagram) },
  });

  const source = read(path);
  const table = source === undefined ? undefined : readItemTable(source);
  if (table === undefined) {
    notes.push(dgm('diagram.items.unreadable', { path }));
    return done(new Map());
  }
  const columns = itemColumns(table.headers);
  if (columns.id === undefined) {
    notes.push(dgm('diagram.items.noIdColumn', { path }));
    return done(new Map());
  }

  const kinds = itemShapes(diagram);
  const screen = screenOrder(diagram, kinds);
  const known = new Set([...diagram.nodes.map(node => node.id), ...screen.columns.keys()]);
  const rows = new Map<string, {
    row: number; required: boolean; align: string | undefined; numbered: boolean; written: string | undefined;
  }>();
  table.rows.forEach((row, index) => {
    const id = row.cells[columns.id!]!.trim();
    if (NOTHING.has(id)) return;
    // A cell of a table's column is not an item: the column is.
    const column = screen.cellOf.get(id);
    if (column !== undefined) {
      notes.push(dgm('diagram.items.cellOfColumn', { id, table: screen.columns.get(column)!.table, column, path }));
      return;
    }
    if (!known.has(id)) { notes.push(dgm('diagram.items.missingShape', { item: id, path })); return; }
    if (rows.has(id)) { notes.push(dgm('diagram.items.duplicate', { id, path })); return; }
    const required = columns.required === undefined ? false : requiredOf(row.cells[columns.required]!);
    if (required === undefined) {
      notes.push(dgm('diagram.items.badRequired', { id, value: row.cells[columns.required!]! }));
    }
    const align = columns.align === undefined ? undefined : alignOf(row.cells[columns.align]!);
    if (align === null) notes.push(dgm('diagram.items.badAlign', { id, value: row.cells[columns.align!]! }));
    const written = columns.number === undefined ? undefined : row.cells[columns.number]!.trim();
    const numbered = written === undefined || isAuto(written);
    rows.set(id, { row: index, required: required ?? false, align: align ?? undefined, numbered, written });
  });

  const items = new Map(screenItems(diagram).map(item => [item.id, item]));
  const links = new Map<string, ItemLink>();
  let count = 0;
  // What is in a table is numbered under it: 3-1, 3-2 — when the table has a
  // number of its own to be under.
  const children = new Map<string, number>();
  for (const id of screen.order) {
    const row = rows.get(id);
    const item = items.get(id);
    if (row === undefined) {
      if (item) notes.push(dgm('diagram.items.unlisted', { id, path }));
      continue;
    }
    const parent = screen.parentOf.get(id);
    const above = parent === undefined ? undefined : links.get(parent)?.number;
    let number: string | undefined;
    if (row.numbered) {
      // The table counts `#` on from the last one and `#-#` under it: written
      // the other way round, the two would number the same item differently.
      const wanted = above !== undefined ? AUTO_SUB_NUMBER : AUTO_NUMBER;
      if (row.written !== undefined && row.written !== wanted) {
        notes.push(dgm('diagram.items.subNumber', { id, wanted, path }));
      }
      if (above !== undefined) {
        const next = (children.get(parent!) ?? 0) + 1;
        children.set(parent!, next);
        number = `${above}-${next}`;
      } else number = String(++count);
    }
    links.set(id, {
      id, row: row.row, required: row.required, number,
      label: item?.label ?? labelOf(diagram, id, kinds),
      at: item?.at ?? id, parent,
    });
  }

  // The table's rows in the screen's order, or the numbers on the two would
  // be different numbers for the same item.
  const ordered = screen.order.filter(id => rows.has(id));
  const listed = [...rows.keys()].sort((a, b) => rows.get(a)!.row - rows.get(b)!.row);
  if (ordered.some((id, index) => listed[index] !== id)) notes.push(dgm('diagram.items.order', { path }));

  // A column's alignment is its cells'.
  const style = new Map(diagram.style);
  for (const [id, row] of rows) {
    if (row.align === undefined) continue;
    for (const shape of items.get(id)?.shapes ?? [id]) {
      style.set(shape, new Map([...(style.get(shape) ?? new Map<string, string>()), ['align', row.align]]));
    }
  }
  return done(links, style);
}

/** Yes, no, or a word that is neither. */
function requiredOf(cell: string): boolean | undefined {
  const value = cell.trim().toLowerCase();
  if (YES.has(value)) return true;
  if (NOTHING.has(value) || NO.has(value)) return false;
  return undefined;
}

/** An alignment, none (an empty cell), or null for a word that is neither. */
function alignOf(cell: string): 'left' | 'center' | 'right' | undefined | null {
  const value = cell.trim().toLowerCase();
  if (NOTHING.has(value)) return undefined;
  return ALIGN[value] ?? null;
}

/**
 * How "required" is drawn: the part named `required`, whatever this product
 * makes of it — a red asterisk unless the library says otherwise.
 */
function requiredMark(diagram: DiagramFile): ItemLinks['mark'] {
  const part = diagram.library.get('required');
  return {
    text: part?.text ?? '*',
    style: part?.style ?? new Map([['color', '#b3261e']]),
    ...(part?.width === undefined ? {} : { width: part.width }),
    ...(part?.height === undefined ? {} : { height: part.height }),
  };
}

/**
 * The table, made to list the screen's items in the screen's order.
 *
 * A row the screen has no item for is kept where it is, under the row it
 * followed — it may be an item that is not drawn (a message), and a row nobody
 * asked to remove is not this edit's to remove. An item the table lacks gets a
 * row with its id, a number, its kind and its name; everything else in the row
 * is the author's to write. Undefined when the table already agrees.
 */
export function syncItemTable(diagram: DiagramFile, source: string): Edit | undefined {
  const written = diagram.itemTable;
  if (written === undefined) throw new DiagramEditError(dgm('diagram.items.noTable'));
  const table = readItemTable(source);
  if (table === undefined) throw new DiagramEditError(dgm('diagram.items.unreadable', { path: written.path }));
  const columns = itemColumns(table.headers);
  if (columns.id === undefined) throw new DiagramEditError(dgm('diagram.items.noIdColumn', { path: written.path }));

  const screen = screenOrder(diagram);
  const items = new Map(screenItems(diagram).map(item => [item.id, item]));
  // A row naming a cell of a column is kept, but it is not where anything goes:
  // it stays under the row before it, as a row naming nothing on the screen does.
  const known = new Set([...diagram.nodes.map(node => node.id).filter(id => !screen.cellOf.has(id)), ...screen.columns.keys()]);
  const idOf = (row: ItemTableRow): string | undefined => {
    const id = row.cells[columns.id!]!.trim();
    return known.has(id) ? id : undefined;
  };

  // Each row on the screen leads the rows after it that are not: those go
  // where it goes. The rows before the first such row stay at the top.
  const lead: ItemTableRow[] = [];
  const groups = new Map<string, ItemTableRow[]>();
  let current: ItemTableRow[] = lead;
  for (const row of table.rows) {
    const id = idOf(row);
    if (id !== undefined && !groups.has(id)) { current = [row]; groups.set(id, current); } else current.push(row);
  }

  const wanted = screen.order.filter(id => groups.has(id) || items.has(id));
  const widths = splitFields(table.delimiter.text).map(field => Math.max(3, displayWidth(field) - 2));
  // Whether an item's number goes under its table's: when the table is
  // numbered by its place, or is about to be — a number written out by hand is
  // not one the screen counts under.
  const numberOf = (id: string): string | undefined => {
    const row = groups.get(id)?.[0];
    if (row === undefined) return items.has(id) ? AUTO_NUMBER : undefined;
    return columns.number === undefined ? AUTO_NUMBER : row.cells[columns.number]!.trim();
  };
  const under = (id: string): boolean => {
    const parent = screen.parentOf.get(id);
    const number = parent === undefined ? undefined : numberOf(parent);
    return number !== undefined && isAuto(number);
  };
  const out: { row: ItemTableRow | undefined; fresh: string[] | undefined; number?: string }[] =
    lead.map(row => ({ row, fresh: undefined }));
  for (const id of wanted) {
    const group = groups.get(id);
    if (group) {
      // An item numbered by its place is numbered as the screen numbers it.
      const written = columns.number === undefined ? undefined : group[0]!.cells[columns.number]!.trim();
      const number = written !== undefined && isAuto(written)
        ? (under(id) ? AUTO_SUB_NUMBER : AUTO_NUMBER) : undefined;
      group.forEach((row, index) => out.push({
        row, fresh: undefined, ...(index === 0 && number !== undefined && number !== written ? { number } : {}),
      }));
      continue;
    }
    out.push({ row: undefined, fresh: freshRow(diagram, table.headers, columns, items.get(id)!, under(id)) });
  }

  // A `^` means "the same as above", which is true only while the row above
  // is the same row — or one that says the same thing.
  const lines: string[] = [];
  const shown: (readonly string[])[] = [];
  const merges = new Set(table.rows.flatMap(row => row.written
    .map((cell, c) => (cell === MERGE_UP ? c : -1)).filter(c => c >= 0)));
  out.forEach((one, index) => {
    const before = index === 0 ? undefined : out[index - 1]!;
    const above = shown[index - 1];
    if (one.fresh) {
      const cells = one.fresh.map((cell, c) =>
        merges.has(c) && above !== undefined && cell !== '' && above[c] === cell ? MERGE_UP : cell);
      lines.push(formatRow(cells, widths));
      shown.push(one.fresh);
      return;
    }
    const row = one.row!;
    const was = table.rows.indexOf(row);
    let text = row.text;
    if (one.number !== undefined) text = replaceField(text, columns.number!, one.number);
    if (before?.row !== table.rows[was - 1] || before?.fresh) {
      row.written.forEach((cell, c) => {
        if (cell === MERGE_UP && above?.[c] !== row.cells[c]) text = replaceField(text, c, row.cells[c]!);
      });
    }
    lines.push(text);
    shown.push(row.cells);
  });

  const now = table.rows.map(row => row.text);
  if (lines.length === now.length && lines.every((line, index) => line === now[index])) return undefined;
  const text = table.rows.length === 0 ? lines.map(line => `\n${line}`).join('') : lines.join('\n');
  return { span: table.body, text, ...described(dgm('diagram.items.synced')), path: written.path };
}

/** What a new row says: the id, a number, its kind and its name. The rest is the author's. */
function freshRow(
  diagram: DiagramFile, headers: readonly string[], columns: Partial<Record<ItemColumn, number>>,
  item: ScreenItem, under = false,
): string[] {
  const cells = headers.map(() => '');
  if (columns.id !== undefined) cells[columns.id] = item.id;
  if (columns.number !== undefined) cells[columns.number] = under ? AUTO_SUB_NUMBER : AUTO_NUMBER;
  if (columns.name !== undefined) cells[columns.name] = itemName(diagram, item.id);
  if (columns.category !== undefined) cells[columns.category] = item.kind;
  return cells;
}

/** The columns a new item table has, in the language it is written in. */
const NEW_TABLE: Readonly<Record<Locale, readonly { readonly header: string; readonly align?: 'right' | 'center' }[]>> = {
  ja: [
    { header: '分類' }, { header: 'No', align: 'right' }, { header: 'ID' }, { header: '項目名' }, { header: '型' },
    { header: '必須', align: 'center' }, { header: '寄せ', align: 'center' }, { header: '初期値', align: 'center' },
    { header: '説明' },
  ],
  en: [
    { header: 'Category' }, { header: 'No', align: 'right' }, { header: 'ID' }, { header: 'Name' }, { header: 'Type' },
    { header: 'Required', align: 'center' }, { header: 'Align', align: 'center' }, { header: 'Default', align: 'center' },
    { header: 'Description' },
  ],
};

/** Where a screen's item table goes when nobody says: beside it, named after it. */
export function itemTableName(screen: string): string {
  const name = screen.split('/').pop()!.replace(/\.dgm$/i, '');
  return `${name}-items.table`;
}

/**
 * A new item table for a screen: the columns an item list has, and a row for
 * each item the screen holds, in the screen's order — the same rows "match
 * the item table to the screen" would add, so a table made here is already
 * in step.
 */
export function newItemTable(diagram: DiagramFile, locale: Locale = DEFAULT_LOCALE): string {
  const t = DIAGRAM_MESSAGES.in(locale);
  const shape = ownColumns ?? NEW_TABLE[locale];
  const headers = shape.map(one => one.header);
  const columns = itemColumns(headers);
  const listed = screenItems(diagram);
  const ids = new Set(listed.map(item => item.id));
  const rows = listed.map(item => freshRow(diagram, headers, columns, item,
    item.parent !== undefined && ids.has(item.parent)));
  // The same kind as the row above is written `^`, the way the sample is.
  const shown = rows.map((cells, index) => cells.map((cell, c) =>
    c === columns.category && index > 0 && cell !== '' && rows[index - 1]![c] === cell ? MERGE_UP : cell));
  const widths = headers.map((header, c) =>
    Math.max(3, displayWidth(header), ...shown.map(cells => displayWidth(escapeCell(cells[c]!)))));
  const delimiter = `|${shape.map((one, c) => {
    const dashes = '-'.repeat(widths[c]!);
    return ` ${one.align === 'right' ? `${dashes.slice(1)}:` : one.align === 'center' ? `:${dashes.slice(2)}:` : dashes} `;
  }).join('|')}|`;
  return [
    `# ${t('diagram.items.tableComment1')}`,
    `# ${t('diagram.items.tableComment2')}`,
    '',
    formatRow(headers, widths),
    delimiter,
    ...shown.map(cells => formatRow(cells, widths)),
    '',
  ].join('\n');
}

/**
 * The `items` line, written into a screen that has none: under its `use`
 * lines, or above its first section. One line, so one byte range.
 */
export function linkItemTable(diagram: DiagramFile, source: string, path: string): Edit {
  if (diagram.mode !== 'free') throw new DiagramEditError(dgm('diagram.items.notScreen'));
  if (diagram.itemTable !== undefined) {
    throw new DiagramEditError(dgm('diagram.items.already', { path: diagram.itemTable.path }));
  }
  // Measured on the text read as LF, as every range of the drawing is.
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let at = 0;
  let after: number | undefined;
  let before: number | undefined;
  for (const line of lines) {
    const text = line.trim();
    if (/^use\s+"[^"]+"$/.test(text)) after = at + byteLength(line);
    else if (before === undefined && text !== '' && !text.startsWith('#')) before = at;
    at += byteLength(line) + 1;
  }
  const line = `items "${path}"`;
  const where = after ?? before ?? 0;
  return {
    span: { start: where, end: where },
    text: after !== undefined ? `\n${line}` : `${line}\n\n`,
    ...described(dgm('diagram.items.linked', { path })),
  };
}

/**
 * A new screen: the shipped parts, its item table named, and a frame holding
 * a title, one field and a button — enough to show how a screen is built, and
 * to give its table a first few rows.
 */
export function starterScreen(table: string, locale: Locale = DEFAULT_LOCALE): string {
  const t = DIAGRAM_MESSAGES.in(locale);
  return [
    'use "default"',
    `items "${table}"`,
    '',
    'free {',
    '  frame  frame:',
    `  title  title:"${t('diagram.starter.screenTitle')}"`,
    '  field  ""',
    `  label  label:"${t('diagram.starter.screenLabel')}"`,
    '  input  textbox:',
    `  submit primary:"${t('diagram.starter.screenButton')}"`,
    '}',
    '',
    'layout {',
    '  frame @ (20, 20) 380x220',
    '',
    '  stack frame (down; gap: 18; pad: 30) { title ; field ; submit }',
    '  stack field (down; gap: 2; pad: 0) { label ; input }',
    '}',
    '',
  ].join('\n');
}

/** A new row, each cell padded to its column's width. */
function formatRow(cells: readonly string[], widths: readonly number[]): string {
  return `|${cells.map((cell, c) => {
    const text = escapeCell(cell);
    return ` ${text}${' '.repeat(Math.max(0, (widths[c] ?? 3) - displayWidth(text)))} `;
  }).join('|')}|`;
}

/**
 * One item's required or alignment cell, written. `value` is true or false
 * for required; for alignment a side, or undefined to leave it to the part.
 */
export function setItemCell(
  diagram: DiagramFile, source: string, id: string,
  column: 'required' | 'align', value: boolean | 'left' | 'center' | 'right' | undefined,
): Edit {
  const written = diagram.itemTable;
  if (written === undefined) throw new DiagramEditError(dgm('diagram.items.noTable'));
  const table = readItemTable(source);
  if (table === undefined) throw new DiagramEditError(dgm('diagram.items.unreadable', { path: written.path }));
  const columns = itemColumns(table.headers);
  const at = columns[column];
  if (columns.id === undefined) throw new DiagramEditError(dgm('diagram.items.noIdColumn', { path: written.path }));
  if (at === undefined) {
    throw new DiagramEditError(dgm('diagram.items.noColumn', { column: HEADERS[column][0], path: written.path }));
  }
  const row = table.rows.find(one => one.cells[columns.id!]!.trim() === id);
  if (!row) throw new DiagramEditError(dgm('diagram.items.notListed', { id, path: written.path }));

  // Written the way the table already writes it: a table of ○ and — gets ○
  // and —, not "yes".
  const japanese = /[^\x00-\x7f]/.test(table.headers[at]!);
  const used = (test: (cell: string) => boolean): string | undefined =>
    table.rows.map(one => one.cells[at]!.trim()).find(cell => cell !== '' && test(cell));
  let text: string;
  if (column === 'required') {
    text = value === true
      ? used(cell => requiredOf(cell) === true) ?? (japanese ? '○' : 'yes')
      : used(cell => NOTHING.has(cell)) ?? '';
  } else {
    const side = value === undefined || typeof value === 'boolean' ? undefined : value;
    text = side === undefined ? used(cell => NOTHING.has(cell)) ?? ''
      : japanese ? { left: '左', center: '中央', right: '右' }[side] : side;
  }
  const phrase = column === 'required'
    ? dgm(value === true ? 'diagram.items.setRequired' : 'diagram.items.clearRequired', { id })
    : dgm('diagram.items.setAlign', { id });
  return { span: row.span, text: replaceField(row.text, at, text), ...described(phrase), path: written.path };
}

/** A word a cell of an item table can take, and why it is offered. */
export interface ItemCellChoice {
  readonly text: string;
  readonly detail?: string | undefined;
}

/** What a cell of an item table is offered while it is written. */
export interface ItemCellChoices {
  /**
   * True when the screen reads nothing else there — required, alignment — so
   * the choices are all there is; false when they are only a start (a type).
   */
  readonly closed: boolean;
  readonly choices: readonly ItemCellChoice[];
  /** Whether the screen can read a word written there. Every word, for an open column. */
  accepts(text: string): boolean;
}

export interface ItemCellContext {
  /** The screen that names the table, its parts applied: what a row's item was drawn as. */
  readonly screen?: DiagramFile | undefined;
  /** The types the workspace's other item tables write, one per row (`itemTypes`). */
  readonly otherTypes?: (() => readonly string[]) | undefined;
  readonly locale?: Locale | undefined;
}

/**
 * The type an item's part suggests. A guess to start from — the author knows
 * the length of the field and the code it holds; the drawing does not.
 */
const PART_TYPES: Readonly<Record<string, string>> = {
  textbox: 'varchar', textarea: 'text', select: 'varchar', spinner: 'int', slider: 'int',
  checkbox: 'bool', checked: 'bool', radio: 'varchar', selected: 'varchar', radios: 'varchar',
};
const PICTURE_TYPES: Readonly<Record<string, string>> = {
  'ui/check': 'bool', 'ui/check-on': 'bool', 'ui/radio': 'varchar', 'ui/radio-on': 'varchar',
  'ui/select': 'varchar', 'ui/spinner': 'int', 'ui/slider': 'int', 'ui/radios': 'varchar',
};

/**
 * What one cell of an item table is offered: yes or no for required, a side
 * for alignment, each written the way the table already writes it; and for a
 * type, what the item's part suggests, then the types this table and the
 * others already use, the most used first. Undefined for any other cell.
 *
 * `rows` are the cells as a reader sees them, a `^` already replaced.
 */
export function itemCellChoices(
  headers: readonly string[], rows: readonly (readonly string[])[], row: number, column: number,
  context: ItemCellContext = {},
): ItemCellChoices | undefined {
  const columns = itemColumns(headers);
  if (columns.id === undefined || row < 0) return undefined;
  const t = DIAGRAM_MESSAGES.in(context.locale ?? DEFAULT_LOCALE);
  const japanese = /[^\x00-\x7f]/.test(headers[column] ?? '');
  const used = (test: (cell: string) => boolean): string | undefined =>
    rows.map(cells => (cells[column] ?? '').trim()).find(cell => cell !== '' && test(cell));

  if (column === columns.required) {
    const yes = used(cell => requiredOf(cell) === true) ?? (japanese ? '○' : 'yes');
    const no = used(cell => requiredOf(cell) === false) ?? (japanese ? '—' : '');
    return {
      closed: true,
      choices: [{ text: yes, detail: t('diagram.items.choice.required') }, { text: no, detail: t('diagram.items.choice.optional') }],
      accepts: text => requiredOf(text) !== undefined,
    };
  }
  if (column === columns.align) {
    const sides = japanese ? ['左', '中央', '右'] : ['left', 'center', 'right'];
    return {
      closed: true,
      choices: [...sides.map(text => ({ text })), { text: '', detail: t('diagram.items.choice.partAlign') }],
      accepts: text => alignOf(text) !== null,
    };
  }
  if (column !== columns.type) return undefined;
  // Worked out when the list is opened, not when the grid asks whether the
  // cell reads: the other tables and the screen are read for it.
  let choices: readonly ItemCellChoice[] | undefined;
  return {
    closed: false,
    get choices() { return choices ??= typeChoices(rows, row, column, columns.id!, context); },
    accepts: () => true,
  };
}

/** What the part suggests, then the types the tables use, the most used first. */
function typeChoices(
  rows: readonly (readonly string[])[], row: number, column: number, idColumn: number, context: ItemCellContext,
): ItemCellChoice[] {
  const t = DIAGRAM_MESSAGES.in(context.locale ?? DEFAULT_LOCALE);
  const counts = (cells: Iterable<string>): Map<string, number> => {
    const found = new Map<string, number>();
    for (const cell of cells) {
      const text = cell.trim();
      if (!NOTHING.has(text) && text !== MERGE_UP) found.set(text, (found.get(text) ?? 0) + 1);
    }
    return found;
  };
  const here = counts(rows.map(cells => cells[column] ?? ''));
  const elsewhere = counts(context.otherTypes?.() ?? []);
  const said = (text: string): string | undefined => {
    const mine = here.get(text);
    const theirs = elsewhere.get(text);
    return mine !== undefined ? t('diagram.items.choice.here', { count: String(mine) })
      : theirs !== undefined ? t('diagram.items.choice.elsewhere', { count: String(theirs) }) : undefined;
  };
  const byUse = [...new Set([...here.keys(), ...elsewhere.keys()])].sort((a, b) =>
    (here.get(b) ?? 0) - (here.get(a) ?? 0) || (elsewhere.get(b) ?? 0) - (elsewhere.get(a) ?? 0));

  const choices: ItemCellChoice[] = [];
  const offered = new Set<string>();
  const offer = (text: string, detail: string | undefined): void => {
    if (offered.has(text)) return;
    offered.add(text);
    choices.push({ text, detail });
  };
  // What the part suggests comes first — and before it, the ways the tables
  // already write that type, `varchar(64)` before a bare `varchar`.
  const guess = guessType(rows[row]?.[idColumn] ?? '', context.screen);
  if (guess !== undefined) {
    const bare = (text: string): string => text.replace(/`/g, '').trim().toLowerCase();
    for (const text of byUse) if (bare(text) === guess.type || bare(text).startsWith(`${guess.type}(`)) offer(text, said(text));
    // Written in code when the column writes its types so.
    const coded = byUse.filter(text => text.startsWith('`')).length * 2 > byUse.length;
    offer(coded ? `\`${guess.type}\`` : guess.type, t('diagram.items.choice.fromPart', { part: guess.part }));
  }
  for (const text of byUse) offer(text, said(text));
  return choices;
}

/** The type cells of an item table, one per row; none when it is not one. */
export function itemTypes(source: string): readonly string[] {
  const table = readItemTable(source);
  if (table === undefined) return [];
  const columns = itemColumns(table.headers);
  const at = columns.type;
  return columns.id === undefined || at === undefined ? [] : table.rows.map(one => one.cells[at] ?? '');
}

/** The type a row's item suggests, from the part it was drawn as. */
function guessType(id: string, screen: DiagramFile | undefined): { type: string; part: string } | undefined {
  if (screen === undefined || id.trim() === '') return undefined;
  // A column suggests what its cells are.
  const shape = shapeOfItem(screen, id.trim());
  const part = screen.partOf.get(shape);
  const icon = screen.style.get(shape)?.get('icon') ?? '';
  const type = (part === undefined ? undefined : PART_TYPES[part]) ?? PICTURE_TYPES[icon];
  return type === undefined ? undefined : { type, part: part ?? icon };
}

/**
 * An item's name in the table, changed to what its label now says — but only
 * while the name is still the label's old words. A name the author wrote
 * differently was written on purpose (the table names, the screen words), and
 * a label edit is no reason to overwrite it. Undefined when there is nothing
 * to change.
 */
export function followLabel(diagram: DiagramFile, source: string, id: string, was: string, now: string): Edit | undefined {
  const written = diagram.itemTable;
  const table = written === undefined ? undefined : readItemTable(source);
  if (written === undefined || table === undefined) return undefined;
  const columns = itemColumns(table.headers);
  if (columns.id === undefined || columns.name === undefined) return undefined;
  const row = table.rows.find(one => one.cells[columns.id!]!.trim() === id);
  if (!row || row.cells[columns.name]!.trim() !== was.trim() || was.trim() === now.trim()) return undefined;
  return {
    span: row.span, text: replaceField(row.text, columns.name, escapeCell(now.trim())),
    ...described(dgm('diagram.did.renameItem')), path: written.path,
  };
}

/**
 * An item's id written anew in the table — a column renamed on the screen is
 * the same item under a new name. Undefined when the table does not list it.
 */
export function renameItemId(diagram: DiagramFile, source: string, was: string, now: string): Edit | undefined {
  const written = diagram.itemTable;
  const table = written === undefined ? undefined : readItemTable(source);
  if (written === undefined || table === undefined) return undefined;
  const columns = itemColumns(table.headers);
  if (columns.id === undefined) return undefined;
  const row = table.rows.find(one => one.cells[columns.id!]!.trim() === was);
  if (!row) return undefined;
  return {
    span: row.span, text: replaceField(row.text, columns.id, escapeCell(now)),
    ...described(dgm('diagram.did.renameColumn')), path: written.path,
  };
}
