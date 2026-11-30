// Reading a deck back.
//
// The general problem — understanding any .pptx — is hard. This is the narrow
// one: understanding a deck we wrote ourselves, which is a different problem
// because every shape carries the id of the node it came from and the slide
// records where the drawing was put. What comes back is where each shape now
// sits, in the drawing's own coordinates, and what its label now says.
//
// That covers the edits people actually make in PowerPoint: moving a box,
// resizing it, retyping a label (design/pptx-model.md §8.1). Anything else —
// a new shape, an effect, a colour picked from PowerPoint's palette — is not
// read, and is reported rather than quietly lost.

import { unzipSync, strFromU8 } from 'fflate';
import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { PPTX_MESSAGES } from './messages.js';
import { tableSum } from './shapes.js';

export interface ReadShape {
  /** Its name on the slide: the node it was written for, or what PowerPoint named one added there. */
  readonly id: string;
  /** Its number on the slide, which a connector's ends refer to. */
  readonly number: number;
  /** The preset it is drawn with, and how: for a shape added in PowerPoint, what it is. */
  readonly preset?: string;
  readonly adjust?: number;
  readonly flipV: boolean;
  readonly textBox: boolean;
  /** The outermost PowerPoint group it was put in, by its number and name on the slide. */
  readonly group?: { readonly number: number; readonly name: string };
  /** In the drawing's own pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The label as plain text; the marks it was written with are not in a slide. */
  readonly text: string;
}

export interface ReadDrawing {
  /** The `.dgm` this slide was made from. */
  readonly source: string;
  readonly slide: number;
  readonly shapes: readonly ReadShape[];
  /** Shapes on the slide that carry no id: added in PowerPoint, or ours. */
  readonly unknown: readonly string[];
  /** The labels of connections, as the slide has them now. */
  readonly edgeLabels: readonly { readonly from: string; readonly to: string; readonly text: string }[];
  /** The connectors on the slide: ours, named after their connection, and any drawn in PowerPoint. */
  readonly connectors: readonly ReadConnector[];
  /** Whether the slide names its connectors after their connections, as decks now written do (older ones number them). */
  readonly namedLines: boolean;
}

/** A connector as the slide has it now. */
export interface ReadConnector {
  /** The connection it was written for (`line a->b`); none for one drawn in PowerPoint. */
  readonly edge?: { readonly from: string; readonly to: string };
  /** The numbers of the shapes its ends are fixed to, when they are fixed to one. */
  readonly from?: number;
  readonly to?: number;
  /** Whether it ends in an arrowhead. */
  readonly arrow: boolean;
  readonly name: string;
}

/** A table we wrote, and whether what it says now is what we wrote. */
export interface ReadTable {
  /** The file it was written in. */
  readonly source: string;
  readonly slide: number;
  readonly changed: boolean;
  /** What each cell says now, row by row, the header row first; a merged-away cell is empty. */
  readonly rows: readonly (readonly string[])[];
}

/**
 * A text box of a document's words, named after where they were written, and
 * what its paragraphs say now.
 */
export interface ReadText {
  /** The document it came from. */
  readonly source: string;
  readonly slide: number;
  /** The document the deck was built from, whose numbering the slide shows. */
  readonly root: string;
  /** Where in the document each paragraph was written, as the box's name gave it. */
  readonly lines: readonly ({ readonly start: number; readonly end: number; readonly kind: 'prose' | 'code' | 'heading' } | undefined)[];
  /** What each paragraph says now, its runs run together. */
  readonly paragraphs: readonly string[];
  /** A sum of what the paragraphs said when the deck was written. */
  readonly sum: string;
}

export interface ReadResult {
  readonly drawings: readonly ReadDrawing[];
  /** The document's own words, in the boxes that say where they came from. */
  readonly texts: readonly ReadText[];
  /** The tables we wrote, what they say now, and whether that is what we wrote. */
  readonly tables: readonly ReadTable[];
  readonly diagnostics: readonly string[];
}

const MARK = /dp:drawing=([^;]*);scale=([\d.]+);x=(-?\d+);y=(-?\d+)/;
const TEXT = /^dp:text=([^;]*);root=([^;]*);at=([^;]*);sum=([0-9a-f]+)$/;
const KINDS = { p: 'prose', c: 'code', h: 'heading' } as const;

/** A text box's paragraphs, each its runs run together. */
function paragraphsOf(xml: string): string[] {
  const body = xml.slice(xml.indexOf('<p:txBody>'));
  return [...body.matchAll(/<a:p>([\s\S]*?)<\/a:p>|<a:p\/>/g)].map(found =>
    [...(found[1] ?? '').matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(one => unescapeXml(one[1] ?? '')).join(''));
}

export function readDrawings(bytes: Uint8Array, locale: Locale = DEFAULT_LOCALE): ReadResult {
  const files = unzipSync(bytes);
  const diagnostics: string[] = [];
  const drawings: ReadDrawing[] = [];
  const tables: ReadTable[] = [];
  const texts: ReadText[] = [];

  const slides = Object.keys(files)
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => number(a) - number(b));

  for (const name of slides) {
    const xml = strFromU8(files[name]!);
    const index = number(name);
    // Everything on the slide, a PowerPoint group's members included, each
    // with where it really is: a group keeps its members in its own
    // coordinates, which are put back into the slide's here.
    const elements = elementsOf(xml);
    const all = (tag: Element['tag']): Element[] => elements.filter(one => one.tag === tag);
    const nameIn = (one: Element): string => unescapeXml(attribute(one.xml, 'p:cNvPr', 'name') ?? '');
    // A document's words, in boxes named after the lines they came from.
    for (const one of all('sp')) {
      const named = TEXT.exec(nameIn(one));
      if (!named) continue;
      const lines = named[3]!.split(',').map(at => {
        const found = /^([pch])(\d+)-(\d+)$/.exec(at);
        return found ? { kind: KINDS[found[1] as 'p' | 'c' | 'h'], start: Number(found[2]), end: Number(found[3]) } : undefined;
      });
      texts.push({ source: named[1]!, root: named[2]!, slide: index, lines, paragraphs: paragraphsOf(one.xml), sum: named[4]! });
    }
    // A table carries the file it came from and a sum of what it said. What it
    // says now is summed the same way: cell by cell, row by row.
    const unread: string[] = [];
    for (const one of all('graphicFrame')) {
      const named = /^dp:table=(.*?);sum=([0-9a-f]+)$/.exec(nameIn(one));
      if (!named) {
        // A chart, a SmartArt, a table PowerPoint made: nothing a file of ours holds.
        if (!/^table \d+$/.test(nameIn(one))) unread.push(nameIn(one));
        continue;
      }
      const rows = [...one.xml.matchAll(/<a:tr\b[\s\S]*?<\/a:tr>/g)].map(row =>
        [...row[0].matchAll(/<a:tc\b[\s\S]*?<\/a:tc>/g)].map(cell =>
          [...cell[0].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(found => unescapeXml(found[1] ?? '')).join('')));
      tables.push({ source: named[1]!, slide: index, changed: tableSum(rows) !== named[2], rows });
    }
    const marked = MARK.exec(nameOf(xml) ?? '');
    if (!marked) {
      if (all('sp').length > 0 && /prstGeom prst="(?!rect)/.test(xml)) {
        diagnostics.push(PPTX_MESSAGES.in(locale)('pptx.unnamed', { index }));
      }
      // Off a drawing's slide, a shape or a picture added in PowerPoint has no
      // file to go into. Said, rather than passed over.
      for (const one of [...all('sp'), ...all('pic'), ...all('cxnSp')]) {
        const name = nameIn(one);
        if (name === '' || OURS.test(name) || TEXT.test(name) || /^(edge|line) .+->.+$/.test(name)) continue;
        unread.push(name);
      }
      for (const name of unread) diagnostics.push(PPTX_MESSAGES.in(locale)('pptx.unread', { index, name }));
      continue;
    }
    const [, source, scaleText, xText, yText] = marked;
    const scale = Number(scaleText);
    const originX = Number(xText);
    const originY = Number(yText);

    const shapes: ReadShape[] = [];
    const unknown: string[] = [...unread];
    const edgeLabels: { from: string; to: string; text: string }[] = [];
    const connectors: ReadConnector[] = [];
    let namedLines = false;
    for (const one of all('cxnSp')) {
      const name = nameIn(one);
      // A line the author drew on its own is ours and joins nothing.
      if (/^line \d+$/.test(name)) continue;
      const edge = /^line (.+?)->(.+)$/.exec(name);
      if (edge) namedLines = true;
      const from = /<a:stCxn id="(\d+)"/.exec(one.xml)?.[1];
      const to = /<a:endCxn id="(\d+)"/.exec(one.xml)?.[1];
      connectors.push({
        name,
        ...(edge ? { edge: { from: edge[1]!, to: edge[2]! } } : {}),
        ...(from !== undefined ? { from: Number(from) } : {}),
        ...(to !== undefined ? { to: Number(to) } : {}),
        arrow: /<a:(?:tail|head)End type="(?!none)/.test(one.xml),
      });
    }
    // A picture added in PowerPoint has nowhere to go in a drawing.
    for (const one of all('pic')) {
      const name = nameIn(one);
      if (name !== '' && !/^picture \d+$/.test(name)) unknown.push(name);
    }
    // Each shape up to its own end: what follows it on the slide — a table, a
    // picture, the next text box — is not part of it, and its text is not the
    // shape's label.
    for (const one of all('sp')) {
      const shape = one.xml;
      const id = nameIn(one);
      // A connection's label is a text box of its own, named after the connection.
      const edge = /^edge (.+?)->(.+)$/.exec(id);
      if (edge) {
        edgeLabels.push({ from: edge[1]!, to: edge[2]!, text: textOf(shape) });
        continue;
      }
      // A connection whose path turns more than a connector can is drawn as a
      // freeform of the same name. It is still the line, and its ends are free.
      const path = /^line (.+?)->(.+)$/.exec(id);
      if (path) {
        namedLines = true;
        connectors.push({ name: id, edge: { from: path[1]!, to: path[2]! }, arrow: /<a:(?:tail|head)End type="(?!none)/.test(shape) });
        continue;
      }
      const frame = xfrmOf(shape);
      if (!frame) continue;
      // Our own text boxes are named `text 7` or after the document lines they
      // hold; the drawing's shapes are named after the node they came from.
      if (id === '' || OURS.test(id) || id.startsWith('dp:text=')) continue;
      const placed = one.place(frame);
      const preset = /<a:prstGeom prst="([^"]+)"/.exec(shape)?.[1];
      const adjust = /<a:gd name="adj1?" fmla="val (-?\d+)"/.exec(shape)?.[1];
      shapes.push({
        id,
        number: Number(attribute(shape, 'p:cNvPr', 'id') ?? 0),
        ...(preset !== undefined ? { preset } : {}),
        ...(adjust !== undefined ? { adjust: Number(adjust) } : {}),
        flipV: /<a:xfrm[^>]*\sflipV="1"/.test(shape),
        textBox: /<p:cNvSpPr[^>]*\stxBox="1"/.test(shape),
        ...(one.group ? { group: one.group } : {}),
        x: round((placed.x - originX) / scale),
        y: round((placed.y - originY) / scale),
        width: round(placed.cx / scale),
        height: round(placed.cy / scale),
        text: textOf(shape),
      });
    }
    drawings.push({ source: source ?? '', slide: index, shapes, unknown, edgeLabels, connectors, namedLines });
  }

  return { drawings, tables, texts, diagnostics };
}

/** Our own text boxes, lines, pictures and tables, numbered rather than named after anything. */
const OURS = /^(text|line|picture|table) \d+$/;

type Frame = { x: number; y: number; cx: number; cy: number };

/** Something on a slide, with where it really is and the PowerPoint group it is in, if any. */
interface Element {
  readonly tag: 'sp' | 'cxnSp' | 'pic' | 'graphicFrame';
  readonly xml: string;
  /** Its frame as written, put into the slide's coordinates. */
  readonly place: (frame: Frame) => Frame;
  /** The outermost PowerPoint group it is in. */
  readonly group?: { readonly number: number; readonly name: string };
}

/**
 * Everything on a slide, in order, PowerPoint's groups opened up. A group
 * writes its members in coordinates of its own (`chOff`, `chExt`) and says
 * where that box is on the slide (`off`, `ext`); a member is put back by
 * scaling from the one box to the other, a group within a group in turn.
 */
function elementsOf(xml: string): Element[] {
  const out: Element[] = [];
  const identity = (frame: Frame): Frame => frame;
  const walk = (
    text: string, place: (frame: Frame) => Frame, group: Element['group'],
  ): void => {
    const open = /<p:(sp|cxnSp|pic|graphicFrame|grpSp)>/g;
    for (let found = open.exec(text); found; found = open.exec(text)) {
      const tag = found[1] as Element['tag'] | 'grpSp';
      const start = found.index;
      if (tag !== 'grpSp') {
        const end = text.indexOf(`</p:${tag}>`, start);
        if (end < 0) break;
        out.push({ tag, xml: text.slice(start, end + tag.length + 5), place, ...(group ? { group } : {}) });
        open.lastIndex = end;
        continue;
      }
      // A group: up to its own closing tag, groups within it counted.
      let depth = 0;
      const tags = /<(\/?)p:grpSp>/g;
      tags.lastIndex = start;
      let end = -1;
      for (let one = tags.exec(text); one; one = tags.exec(text)) {
        depth += one[1] === '/' ? -1 : 1;
        if (depth === 0) { end = one.index; break; }
      }
      if (end < 0) break;
      const inner = text.slice(start + '<p:grpSp>'.length, end);
      const head = inner.slice(0, Math.max(0, inner.indexOf('</p:grpSpPr>')));
      const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(head);
      const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(head);
      const chOff = /<a:chOff x="(-?\d+)" y="(-?\d+)"\/>/.exec(head);
      const chExt = /<a:chExt cx="(\d+)" cy="(\d+)"\/>/.exec(head);
      const sx = ext && chExt && Number(chExt[1]) > 0 ? Number(ext[1]) / Number(chExt[1]) : 1;
      const sy = ext && chExt && Number(chExt[2]) > 0 ? Number(ext[2]) / Number(chExt[2]) : 1;
      const ox = off ? Number(off[1]) : 0;
      const oy = off ? Number(off[2]) : 0;
      const cx = chOff ? Number(chOff[1]) : ox;
      const cy = chOff ? Number(chOff[2]) : oy;
      const inside = (frame: Frame): Frame => place({
        x: ox + (frame.x - cx) * sx, y: oy + (frame.y - cy) * sy, cx: frame.cx * sx, cy: frame.cy * sy,
      });
      const named = {
        number: Number(attribute(inner, 'p:cNvPr', 'id') ?? 0),
        name: unescapeXml(attribute(inner, 'p:cNvPr', 'name') ?? ''),
      };
      walk(inner.slice(head.length), inside, group ?? named);
      open.lastIndex = end;
    }
  };
  walk(xml, identity, undefined);
  return out;
}

function number(path: string): number {
  return Number(/slide(\d+)\.xml$/.exec(path)?.[1] ?? 0);
}

function nameOf(xml: string): string | undefined {
  return /<p:cSld[^>]*\sname="([^"]*)"/.exec(xml)?.[1];
}

function attribute(xml: string, element: string, name: string): string | undefined {
  const found = new RegExp(`<${element}[^>]*\\s${name}="([^"]*)"`).exec(xml);
  return found?.[1];
}

function xfrmOf(xml: string): { x: number; y: number; cx: number; cy: number } | undefined {
  const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(xml);
  const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(xml);
  if (!off || !ext) return undefined;
  return { x: Number(off[1]), y: Number(off[2]), cx: Number(ext[1]), cy: Number(ext[2]) };
}

/** The text of a shape, paragraphs joined the way a label holds them. */
function textOf(xml: string): string {
  const body = xml.slice(xml.indexOf('<p:txBody>'));
  return [...body.matchAll(/<a:t>([^<]*)<\/a:t>/g)]
    .map(found => unescapeXml(found[1] ?? ''))
    .join('');
}

function unescapeXml(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function round(value: number): number {
  return Math.round(value);
}
