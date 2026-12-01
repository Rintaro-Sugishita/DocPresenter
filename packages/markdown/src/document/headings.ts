// The document's headings, in reading order.
//
// A table of contents, a PDF's bookmarks and the tab strip all want the same
// answer — what the sections are and what they are called — and none of them
// should work it out from rendered HTML. Imports are already folded into the
// block list by expansion, so a section that lives in another file is here too,
// numbered as the reader will see it.

import type { NumberedElement, ResolvedDocument } from '../numbering/model.js';
import type { Block, DocumentFile, Heading } from './model.js';

export interface SectionHeading {
  /** 1 for `#`, 2 for `##`, and so on. */
  readonly level: number;
  /** `3.1`, or undefined when the heading is not numbered. */
  readonly number: string | undefined;
  /** The heading as written, without its number. */
  readonly text: string;
  /** The anchor a reference, a link or a table of contents lands on. */
  readonly id: string;
}

/**
 * The anchor each heading is given: its label (`{#sec-x}`) when it has one,
 * otherwise one made from its words the way GitHub makes them — so a link
 * written `[背景](#背景)` or `[Usage](#usage)` lands where it does on GitHub.
 * The same words twice get `-1`, `-2` after them.
 */
export function headingIdsOf(document: DocumentFile): Map<Heading, string> {
  const ids = new Map<Heading, string>();
  const taken = new Set<string>();
  for (const block of document.blocks) if (block.kind === 'heading' && block.label) taken.add(block.label);
  for (const block of document.blocks) {
    if (block.kind !== 'heading') continue;
    if (block.label) { ids.set(block, block.label); continue; }
    const base = slugOf(block.text) || 'section';
    let id = base;
    for (let n = 1; taken.has(id); n += 1) id = `${base}-${n}`;
    taken.add(id);
    ids.set(block, id);
  }
  return ids;
}

/** A heading's words as an anchor: lower case, marks and punctuation gone, spaces as `-`. */
export function slugOf(text: string): string {
  return text
    .replace(/\[(.*?)\]\([^)]*\)/g, '$1')
    .replace(/[*`~]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

export function headingsOf(document: DocumentFile, resolved?: ResolvedDocument): readonly SectionHeading[] {
  const numbered = new Map<unknown, NumberedElement>(
    (resolved?.elements ?? []).map(element => [element.block, element]),
  );
  const ids = headingIdsOf(document);
  const found: SectionHeading[] = [];
  for (const block of document.blocks) {
    if (block.kind !== 'heading') continue;
    found.push({
      level: block.level,
      number: numbered.get(block)?.number,
      text: block.text,
      id: ids.get(block)!,
    });
  }
  return found;
}

/** Which way a part of the document is printed, when not as the document's paper. */
export type PageTurn = 'landscape' | 'portrait';

/**
 * The paper each block is printed on, for the blocks under a heading that
 * says (`## 一覧 {page="landscape"}`): the heading itself and everything
 * after it up to the next heading as high or higher. A heading inside the
 * range that says otherwise has its own range, and the outer one resumes
 * after it. Blocks under no such heading are not in the map.
 */
export function pagesOf(document: DocumentFile): Map<Block, PageTurn> {
  const pages = new Map<Block, PageTurn>();
  // The ranges open at this point, outermost first.
  const open: { level: number; page: PageTurn }[] = [];
  for (const block of document.blocks) {
    if (block.kind === 'heading') {
      while (open.length > 0 && open[open.length - 1]!.level >= block.level) open.pop();
      const asked = block.attributes.get('page');
      if (asked === 'landscape' || asked === 'portrait') open.push({ level: block.level, page: asked });
    }
    const page = open[open.length - 1]?.page;
    if (page !== undefined) pages.set(block, page);
  }
  return pages;
}
