// The diagram model. Free placement is the general case and a graph is the
// same model with its layout computed, so both share these types: the
// difference is only how much of the layout layer is filled in.

import type { ByteSpan, Phrase } from '@docpresenter/base';

export type ShapeKind =
  | 'rect' | 'round-rect' | 'stadium' | 'cylinder' | 'diamond'
  | 'ellipse' | 'note' | 'text' | 'group'
  // The flowchart set, as JIS X 0121 (ISO 5807) draws it. The two trapezoids
  // are Mermaid's (`[/…\]` and `[\…/]`): the one wide at the top is the
  // flowchart's manual operation. A loop's ends are boxes with two corners
  // cut off, read as a pair.
  | 'parallelogram' | 'hexagon' | 'trapezoid' | 'manual' | 'loop-start' | 'loop-end'
  | 'manual-input' | 'display' | 'off-page' | 'annotation' | 'parallel'
  | 'delay' | 'collate' | 'extract' | 'merge' | 'sort'
  // A step defined elsewhere, and a document: Mermaid's subroutine and its
  // `@{ shape: doc }`. Several documents are a stack of them.
  | 'subroutine' | 'document' | 'documents'
  // A rectangle filled part of the way, from one side: how far along something
  // is, how full a store is. How far is the shape's style (`level: 60%`), so
  // changing the figure changes one line of the style, not what the drawing is.
  | 'gauge'
  // A line standing on its own, as opposed to a connection between two
  // shapes. A screen is full of rules that divide it and arrows that point at
  // it, and neither of those joins one thing to another — so neither can be
  // written as an edge, which exists to say that two shapes are related.
  | 'line';

/**
 * One row of a shape that holds a list rather than a sentence — a tree, a list
 * box, a menu bar.
 *
 * These are not shapes of their own. A screen's tree has twenty rows and
 * nobody writes a specification for each one: what the item list needs a line
 * for is the tree, so the rows are text the shape holds, not shapes with ids.
 */
export interface Item {
  readonly text: string;
  /** How far in it sits. Zero is the top level. */
  readonly depth: number;
  /** A branch drawn closed, written `+` rather than `-`. */
  readonly closed: boolean;
  /** The row that is chosen, written with a `*` after it. */
  readonly picked: boolean;
}

/**
 * Which way a flow runs, written as Mermaid writes it: top to bottom, bottom to
 * top, left to right, right to left. `TD` is Mermaid's other spelling of `TB`
 * and is kept as written, so a group line rewritten by the editor does not
 * change a word nobody touched.
 */
export type FlowDirection = 'TB' | 'TD' | 'BT' | 'LR' | 'RL';

export interface Node {
  readonly id: string;
  readonly text: string;
  readonly shape: ShapeKind;
  /**
   * The rows of a tree, a list or a menu, when the shape is one of those.
   * Empty for every other shape.
   */
  readonly items: readonly Item[];
  /** Style class from `:::name`, resolved by the theme. */
  readonly className: string | undefined;
  /** Ids contained by a group. */
  readonly children: readonly string[];
  /**
   * A group only: the way its own contents run, when it says. Absent means the
   * way the drawing around it runs.
   */
  readonly direction?: FlowDirection;
  /**
   * A group written `lane` in a `swim`: a band running the length of the
   * flow, laid side by side with the other lanes in the order they are
   * written. Absent for every other node.
   */
  readonly lane?: true;
  /**
   * A lane written as a block, its shapes inside it, rather than as one line
   * listing them: the line that closes it. The lane's own `span` is then its
   * opening line — the lane is that line, and what it holds are lines of
   * their own.
   */
  readonly close?: ByteSpan;
  /** The shape's own line, so renaming one shape rewrites one line. */
  readonly span: ByteSpan;
  /**
   * An entry of a swim's lane: its line is a step, so taking it away leaves a
   * blank line in its place rather than moving every step after it up.
   */
  readonly inCell?: true;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * A swim, as its lanes write it: each lane a block whose lines are its steps,
 * one line a step — an entry, or a blank line for a step the lane has nothing
 * at. The lanes are the columns, left to right as written; the steps are the
 * rows, top to bottom.
 */
export interface SwimGrid {
  readonly lanes: readonly SwimLane[];
  /** Steps × lanes, worked out from the entries: what is at each step of each lane. */
  readonly rows: readonly SwimRow[];
}

export interface SwimLane {
  readonly id: string;
  /** From `lane` to the `}` that closes it. */
  readonly span: ByteSpan;
  /** The start of the line that closes it: where a line after its last step goes. */
  readonly closeAt: number;
  /** The indent of the entries (of the lane's line, and two more, when it has none). */
  readonly indent: string;
  readonly entries: readonly SwimEntry[];
  /** Every step it writes, in order: each an entry's first line, or a blank line. */
  readonly slots: readonly SwimSlot[];
}

/** One step of a lane as it is written: a blank line, or the first line of an entry. */
export interface SwimSlot {
  readonly step: number;
  /** The line (for a blank one, where it is). */
  readonly span: ByteSpan;
  /** The entry there, if it is not a blank line. */
  readonly entry?: string;
}

/** A shape, or a group of shapes side by side, at one step of a lane. */
export interface SwimEntry {
  readonly id: string;
  readonly step: number;
  /** Its lines: the shape's line, or the group from `group` to its `}`. */
  readonly span: ByteSpan;
}

export interface SwimRow {
  /** One per lane, left to right. */
  readonly cells: readonly SwimCell[];
}

export interface SwimCell {
  readonly items: readonly { readonly id: string }[];
}

export type EdgeStyle = 'solid' | 'dashed' | 'invisible';
/** No head, a head at the far end, or one at each end (`<-->`). */
export type ArrowStyle = 'none' | 'arrow' | 'both';

export interface Edge {
  readonly from: string;
  readonly to: string;
  readonly label: string | undefined;
  readonly line: EdgeStyle;
  readonly arrow: ArrowStyle;
  /**
   * Written with a trailing `~`: drawn, but a `flow` is not ordered by it.
   * Of `a --> b` and `b --> a ~`, the first decides which comes first.
   */
  readonly loose: boolean;
  /** The connection's own line. */
  readonly span: ByteSpan;
}

/** A position pinned by hand. Absent means the layout is computed. */
/** A size with no place, and the line that says it. */
export interface Sizing {
  readonly width: number;
  readonly height: number;
  readonly span: ByteSpan;
}

export interface Placement {
  readonly x: number;
  readonly y: number;
  readonly width: number | undefined;
  readonly height: number | undefined;
  readonly z: number | undefined;
  /**
   * `lock` at the end of the pin: an editor does not move or resize the shape
   * (a frame behind the others, dragged by mistake). Not drawn.
   */
  readonly locked?: boolean;
  /** The pin's own line, so dragging one shape rewrites one line. */
  readonly span: ByteSpan;
}

/**
 * A `{ … }` section, so the editor can add a line to it. The same shape serves
 * the semantics section and the layout section; which one is meant is the name
 * of the field holding it.
 */
export interface Section {
  /** The whole block, from its opening line to its closing brace. */
  readonly span: ByteSpan;
  /** Just before the closing brace: where a new line goes. */
  readonly insertAt: number;
  /** The indent the existing lines use. */
  readonly indent: string;
}

/**
 * The corners a connection is made to turn through. Geometry, so it lives in
 * the layout layer beside the pins — the semantics section says what connects
 * to what and nothing about the path it takes.
 */
/**
 * How a free drawing's line runs when nobody bent it: straight from shape to
 * shape, or square, round the shapes in its way, as a flow's lines run.
 */
export type LineRoute = 'straight' | 'avoid';

export interface Bend {
  /** The corners the author put in. None for a line that only says how it runs. */
  readonly points: readonly Point[];
  /** `a -> b route: avoid` — how this line runs, over the drawing's own way. */
  readonly route?: LineRoute;
  /** The bend's own line. */
  readonly span: ByteSpan;
}

/** Where pins live, so dragging a shape that has none can add one. */
export interface LayoutBlock {
  /** The whole `layout { … }` block. */
  readonly span: ByteSpan;
  /** Just before the closing brace: where a new pin goes. */
  readonly insertAt: number;
  /** The indent the existing pins use. */
  readonly indent: string;
}

export type DiagramMode = 'free' | 'flow' | 'overlay' | 'parts';

/**
 * A named look: a shape, a style, and how big it usually is.
 *
 * A part is not a drawing. The vocabulary of shapes is fixed and small; a part
 * says "an input box in this system looks like this", which is a decision about
 * one system rather than about diagrams. Drawing three screens by hand is what
 * produced the list — eleven looks, eight of them written more than once.
 */
export interface Part {
  readonly name: string;
  readonly shape: ShapeKind;
  readonly style: ReadonlyMap<string, string>;
  /** Used when the pin gives none; a pin that gives one wins. */
  readonly width: number | undefined;
  readonly height: number | undefined;
  /** The part's own line, so editing one part rewrites one line. */
  readonly span: ByteSpan;
  /**
   * The heading this part was written under (`# --- ボタン ---`), if any.
   *
   * A library of forty parts is read by its headings, not by its order, and
   * the author already wrote them. So a menu of the parts can be grouped the
   * way the file is, instead of inventing a grouping of its own.
   */
  readonly group: string | undefined;
  /**
   * The words the part's shape holds, when it holds any (`required "必須"`).
   * A part is drawn with the words of the shape written as it, so these are
   * used only where a part is drawn on its own — a mark the tool adds.
   */
  readonly text?: string;
}

/** One shape of a screen joined to a row of its item table. */
export interface ItemLink {
  readonly id: string;
  /** Which body row of the table, from 0. */
  readonly row: number;
  /**
   * Its number, counted in the screen's reading order — `3`, or `3-1` for a
   * column or a footer cell of the table numbered 3. Absent for a row with no `#`.
   */
  readonly number: string | undefined;
  /**
   * The shape its marks are drawn on. The item itself for a shape; for a
   * column of a table, the column's heading (or its first cell).
   */
  readonly at: string;
  /** The table it is a column or a cell of, when it is one. */
  readonly parent: string | undefined;
  readonly required: boolean;
  /** The caption the item is named by on the screen, which "required" is drawn after. */
  readonly label: string | undefined;
}

/** A screen's items, joined with its table. */
export interface ItemLinks {
  /** The table, as the `items` line writes it. */
  readonly path: string;
  readonly links: ReadonlyMap<string, ItemLink>;
  /** What did not join, said where the screen is checked. */
  readonly notes: readonly Phrase[];
  /** How "required" is drawn: the `required` part, or a red asterisk. */
  readonly mark: {
    readonly text: string;
    readonly style: ReadonlyMap<string, string>;
    readonly width?: number;
    readonly height?: number;
  };
}

/**
 * An annotation on an imported image. The image itself is a binary the diff
 * cannot show, so the numbering and the wording live here as text.
 */
export interface Callout {
  readonly marker: string;
  /** Where the marker sits, in image pixels. */
  readonly x: number;
  readonly y: number;
  /** What the marker points at. */
  readonly targetX: number;
  readonly targetY: number;
  readonly text: string;
  /** The callout's own line, for moving one marker. */
  readonly span: ByteSpan;
}

/**
 * An arrangement: a shape that decides where the shapes it holds go.
 *
 * The layout layer used to hold pins and nothing else, which meant a form of
 * eight fields was eight coordinates — when the facts were "down the page, 12
 * apart, full width". Those three are what a container says; the coordinates
 * are computed from them. A pin still wins, so one field can be put somewhere
 * else without giving up the arrangement for the rest.
 */
export interface Container {
  /** The shape whose inside is being arranged — a frame, a panel, a group. */
  readonly id: string;
  /**
   * How it arranges: in a line, in rows and columns, or one page of several.
   *
   * `tabs` is a kind of its own rather than a setting because it is the one
   * that does not show everything it holds — a reader sees the headings and
   * one page, which is what a tab control is.
   */
  readonly kind: 'stack' | 'grid' | 'tabs';
  /** `stack` only: down the page or across it. */
  readonly flow: 'down' | 'right';
  /**
   * Which way it runs out of room, if it does. A scrolling area's job in a
   * design document is to say "this is cut off and there is more", so what
   * does not fit is left undrawn and a bar is drawn down the edge.
   */
  readonly scroll: 'none' | 'down' | 'right' | 'both';
  /** `tabs` only: which page this drawing shows. The first, unless it says. */
  readonly show: string | undefined;
  /**
   * How wide each column is: a number of units, `1fr` for a share of what is
   * left, or `auto` for as wide as its widest member. Empty means an even
   * share each, which is what a form of labels and fields wants.
   */
  readonly cols: readonly string[];
  /**
   * `grid` only: the name of each column, beside its width (`cols: pick 40`).
   * A table's column is one item of the screen, whatever its rows hold, and
   * this is what the item table calls it (`results.pick`). Undefined for a
   * column given no name.
   */
  readonly names: readonly (string | undefined)[];
  /**
   * `grid` only: how many rows at the top are headings and how many at the
   * bottom are a footer (a total, a summary). The rows between are the body,
   * which a table repeats. One heading row and no footer, unless it says.
   */
  readonly head: number;
  readonly foot: number;
  /** Between the rows and between the columns. */
  readonly gap: { readonly x: number; readonly y: number };
  /** Between the container's edge and what it holds. */
  readonly pad: number;
  /**
   * What is in each cell, row by row. `.` is an empty cell, and a name written
   * in two neighbouring cells occupies both — the way `grid-template-areas`
   * says it, so the written shape is the shape on the screen.
   */
  readonly cells: readonly (readonly string[])[];
  /** The whole block, so one gesture rewrites one byte range. */
  readonly span: ByteSpan;
}

export interface DiagramFile {
  readonly mode: DiagramMode;
  /** The way a `flow` runs, from its heading. Absent means top to bottom. */
  readonly direction: FlowDirection | undefined;
  /**
   * Written as `swim { … }` rather than `flow { … }`: steps placed in a table
   * of lanes (its columns) and steps in time (its rows). `mode` is still
   * `flow`, because its lines are routed as a flow's are; where the shapes go
   * is the table's.
   */
  readonly swim?: true;
  /** A swim's lanes and their steps (spec/dgm.md §3.6). */
  readonly grid?: SwimGrid;
  readonly comments: readonly string[];
  readonly nodes: readonly Node[];
  readonly edges: readonly Edge[];
  /** The `free { … }` / `flow { … }` section, for adding a shape to it. */
  readonly body: Section | undefined;
  /** The layout layer: only what a human pinned. */
  readonly layout: ReadonlyMap<string, Placement>;
  /**
   * The repository's own icons (`.docpresenter/icons.yml`), each name with
   * its picture's path from the drawing. Found when the parts are applied.
   */
  readonly icons?: ReadonlyMap<string, string>;
  /** The pictures of those icons a dark screen draws instead, where the repository gives one. */
  readonly darkIcons?: ReadonlyMap<string, string>;
  /** `route: avoid` in the layout section: how the drawing's lines run by default. */
  readonly route?: { readonly value: LineRoute; readonly span: ByteSpan } | undefined;
  /**
   * Sizes written without a place (`textbox2 206x39`): how big a shape is,
   * leaving where it goes to whatever arranges it — its container. A pin
   * would take it out of the container; this keeps it in.
   */
  readonly sizes?: ReadonlyMap<string, Sizing>;
  /** Corners a connection turns through, keyed `from->to`. */
  readonly bends: ReadonlyMap<string, Bend>;
  /** Absent when the file has no `layout { … }` block yet. */
  readonly layoutBlock: LayoutBlock | undefined;
  /** The `style { … }` section, for adding a declaration to it. */
  readonly styleBlock: Section | undefined;
  readonly theme: string | undefined;
  readonly style: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /**
   * Where each shape's style rule is written, so one declaration can be changed
   * where it stands. Without it a colour set from the canvas would have to be
   * appended as a second rule for the same shape.
   */
  readonly styleSpans: ReadonlyMap<string, ByteSpan>;
  /** Overlay only: the image the callouts annotate. */
  readonly image: string | undefined;
  readonly callouts: readonly Callout[];
  /** Files of parts this one uses, as written (relative to this file). */
  readonly uses: readonly string[];
  /**
   * The `items "…"` line: the table that lists this screen's items, as
   * written (relative to this file), and the line itself.
   */
  readonly itemTable: { readonly path: string; readonly span: ByteSpan } | undefined;
  /**
   * The screen's items joined with that table: what is numbered, what is
   * required, which table row is whose. Filled in when the parts are applied,
   * absent before that and for a drawing with no `items` line.
   */
  readonly itemLinks: ItemLinks | undefined;
  /** Parts declared in this file, by name. */
  readonly parts: ReadonlyMap<string, Part>;
  /** Which part each shape was written as, for the ones that name one. */
  readonly partOf: ReadonlyMap<string, string>;
  /**
   * Every part this drawing can reach — what it uses, under what it declares.
   *
   * `parts` is what the file itself says; this is what a writer of the file
   * may choose from, which is the question the editor asks. Filled in when the
   * parts are applied, empty before that.
   */
  readonly library: ReadonlyMap<string, Part>;
  /**
   * The size a part gives a shape, for the shapes that are not pinned.
   *
   * A pin carries its own size and wins; a shape inside a container has no pin
   * at all, and "how big is a textbox here" is a question only the library can
   * answer. Filled in when the parts are applied, empty before that.
   */
  readonly partSizes: ReadonlyMap<string, { readonly width: number; readonly height: number }>;
  /**
   * The colours (`fill`, `line`, `color`) a shape took from its part, not
   * from the drawing, by the shape's id. A part's colours are the look of a
   * control, which a dark screen turns round; a colour the author gave the
   * shape itself is a thing they meant, and stays.
   */
  readonly partColours?: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * The style layer as the drawing writes it, before the parts are laid under
   * it. `style` is what a shape is drawn with; this is what its line in the
   * style section says, which is what an edit to that line starts from — so a
   * part's `icon` and `item` are not copied into the drawing by changing a colour.
   * Only set once the parts are applied; before that, `style` is the same.
   */
  readonly ownStyle?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** How each container arranges what it holds, by the container's id. */
  readonly containers: ReadonlyMap<string, Container>;
  /** The `parts { … }` section, for adding one. */
  readonly partsBlock: Section | undefined;
}

/**
 * Whether a group is one an editor made to put shapes side by side at a step:
 * a group at a step with no label. It holds them together and draws no frame;
 * given a label, it is drawn like any other group.
 */
export const isFramelessGroup = (node: Node | undefined): boolean =>
  node?.shape === 'group' && node.inCell === true && node.text === '';

export const DEFAULT_SIZE = { width: 150, height: 56 } as const;
