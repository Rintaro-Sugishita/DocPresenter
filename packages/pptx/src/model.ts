// What goes on a slide.
//
// A deck is not a document with page breaks. The point of the PPTX output is
// that the person who receives it can edit the drawing in PowerPoint — so a
// slide holds a title and one thing worth showing, and the drawing arrives as
// native shapes rather than as a picture of itself.

import type { Run } from '@docpresenter/diagram';

/** English Metric Units: 914400 to the inch. All slide geometry is in them. */
export const EMU_PER_INCH = 914400;
export const EMU_PER_PX = EMU_PER_INCH / 96;
export const EMU_PER_PT = EMU_PER_INCH / 72;

/** 16:9, because the drawing is the point and a drawing is wide. */
export const SLIDE = { width: 12192000, height: 6858000 } as const;
/** 4:3, 10 × 7.5 inches: the older slide, still asked for by a projector or a template. */
export const SLIDE_4_3 = { width: 9144000, height: 6858000 } as const;

/** How big a slide is, in EMU. */
export interface SlideSize {
  readonly width: number;
  readonly height: number;
}

export interface TextBlock {
  readonly kind: 'text';
  /** Each paragraph as its runs, so bold and colour survive. */
  readonly paragraphs: readonly (readonly Run[])[];
  /** Where in a document each paragraph was written, so a deck that comes back can be read into it. */
  readonly source?: TextSource;
}

/**
 * The document lines a text box's paragraphs were made from. The box is named
 * after them, with a sum of what it said, and reading the deck back writes a
 * paragraph retyped in PowerPoint into the line it came from.
 */
export interface TextSource {
  /** The document the lines are in, as a workspace path. */
  readonly doc: string;
  /** The document the deck was built from, whose numbering the slide shows. */
  readonly root: string;
  /** Each paragraph's line, in the order of the paragraphs; undefined for one made from no single line. */
  readonly lines: readonly (TextLine | undefined)[];
}

export interface TextLine {
  /** Its bytes in the document, as the build measured them (LF). */
  readonly start: number;
  readonly end: number;
  /** Prose shown with its marks set; code shown as written; a heading shown with its number. */
  readonly kind: 'prose' | 'code' | 'heading';
}

export interface TableBlock {
  readonly kind: 'table';
  readonly columns: readonly number[];          // relative widths
  readonly rows: readonly TableRow[];
  /**
   * The width the author gave a column, as a share of the table (`0.14` for
   * `width: 14%`), or undefined. A table with any of these is as wide as the
   * slide, like the page; one with none is as wide as its contents need.
   */
  readonly widths?: readonly (number | undefined)[];
  /**
   * The file the table was written in, as a workspace path. The slide names
   * the table after it, so a deck that comes back can say which table was
   * changed in PowerPoint — tables are not read back.
   */
  readonly source?: string;
}

export interface TableRow {
  readonly header: boolean;
  readonly cells: readonly TableCell[];
}

export interface TableCell {
  readonly runs: readonly Run[];
  readonly rowSpan: number;
  readonly colSpan: number;
  /** A position covered by a merged cell, which OOXML still requires. */
  readonly covered: 'none' | 'horizontal' | 'vertical';
  readonly fill?: string;
  readonly align?: 'left' | 'center' | 'right';
}

export interface PictureBlock {
  readonly kind: 'picture';
  readonly data: string;                        // a data: URL
  readonly width: number;                       // px
  readonly height: number;
}

/** A drawing, as shapes PowerPoint can edit. */
export interface DrawingBlock {
  readonly kind: 'drawing';
  /** The `.dgm` it came from, so an edited slide can be read back into it. */
  readonly source?: string;
  readonly width: number;                       // px, the drawing's own size
  readonly height: number;
  readonly shapes: readonly DrawnShape[];
  readonly connectors: readonly DrawnConnector[];
  /**
   * A screen's item numbers and "required" marks. Not shapes of the drawing:
   * they are written as our own text boxes, so reading the deck back passes
   * over them as it does over a caption.
   */
  readonly marks?: readonly DrawnMark[];
}

export interface DrawnMark {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** A circle for a number; the `required` part's plate, if it has one, for a mark. */
  readonly round: boolean;
  readonly fill?: string;
  readonly line?: string;
  readonly colour: string;
  readonly fontSize: number;                    // pt
}

export interface DrawnShape {
  readonly id: string;
  /** A DrawingML preset name, so PowerPoint hands it back as a real shape. */
  readonly preset: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly lines: readonly (readonly Run[])[];
  readonly fill?: string;
  readonly line?: string;
  readonly colour?: string;
  readonly dashed: boolean;
  /** Outline thickness in drawing units; the default is the theme's. */
  readonly weight?: number;
  readonly fontSize: number;                    // pt
  readonly align: 'left' | 'center' | 'right';
  /** Behind everything else: a group's container. */
  readonly behind: boolean;
  /** A part's picture, when the shape carries one: the shape is filled with it, its words under it. */
  readonly picture?: DrawnPicture;
  /** The preset's adjustments by guide name (`adj1` …), where the default will not do: a callout's tail. */
  readonly adjust?: readonly (readonly [string, number])[];
  /** Turned upside down: a loop's end is its start the other way up. */
  readonly flipV?: boolean;
}

/** A picture inside a shape, each side's inset a share of the shape's own size. */
export interface DrawnPicture {
  readonly data: string;                        // a data: URL
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface DrawnConnector {
  readonly points: readonly { readonly x: number; readonly y: number }[];
  /** A head at the far end. */
  readonly arrow: boolean;
  /** A head at the near end as well, which only a line drawn alone asks for. */
  readonly startArrow?: boolean;
  readonly dashed: boolean;
  readonly line?: string;
  /** Thickness in drawing units; the default is the one the theme draws with. */
  readonly weight?: number;
  /** The label's lines: broken where the source said `\n`, never wrapped. */
  readonly label?: readonly (readonly Run[])[];
  /**
   * Where the label is set, in drawing units: the plate the screen draws it on,
   * centred where the layout put it. A connector cannot hold text, so the slide
   * carries it as a text box of its own, laid over the line as the screen does.
   */
  readonly labelBox?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /**
   * The ends it joins, by node id: the connector and its label's text box are
   * named after the connection, so reading the deck back knows which line each
   * one is. A line drawn on its own has none.
   */
  readonly between?: { readonly from: string; readonly to: string };
  /** The shape and side each end leaves through, so PowerPoint keeps the line on it. */
  readonly start?: Attachment;
  readonly end?: Attachment;
}

/** Which side of which shape a connection's end is fixed to. */
export interface Attachment {
  /** The `DrawnShape` id. */
  readonly shape: string;
  readonly side: 'top' | 'left' | 'bottom' | 'right';
}

export type Block = TextBlock | TableBlock | PictureBlock | DrawingBlock;

export interface Slide {
  readonly title: string | undefined;
  /** The heading the title was made from. */
  readonly titleSource?: TextSource;
  readonly blocks: readonly Block[];
  /** Printed small at the foot: document number, version, slide number. */
  readonly foot?: string;
}

export interface Deck {
  readonly title: string;
  readonly slides: readonly Slide[];
  readonly diagnostics: readonly string[];
}
