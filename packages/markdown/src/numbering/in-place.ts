// Numbers a document that is shown as written, its imported documents not
// taken apart: the editing screen's side of what a build does.
//
// A build folds every `@import "….md"` in before it numbers, so the headings,
// figures and tables of an imported document take numbers of their own and
// everything after them moves on. The screen keeps the import as one block,
// but its numbers must be the ones the reader of the PDF will see. So the
// numbering runs over the expanded document, and is then given back to the
// blocks of the one on screen.

import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { expandDocument, importsDocument, type DocumentReader } from '../document/expand.js';
import type { Block, DocumentFile } from '../document/model.js';
import type { NumberedElement, ResolvedDocument } from './model.js';
import { resolveDocument } from './resolve.js';

/** `read` reads a file by the path the document writes for it. */
export function resolveInPlace(
  document: DocumentFile, read: DocumentReader, locale: Locale = DEFAULT_LOCALE,
): ResolvedDocument {
  // The document is placed in its own folder, so the paths it writes are the
  // paths `read` takes.
  const expanded = expandDocument(document, 'document.md', read, locale).document;
  const resolved = resolveDocument(expanded, locale);

  // Expansion keeps the order and marks what came from another file with
  // `doc`, so the document's own blocks are the unmarked ones, one for one —
  // except its imports of documents, which stand as the run that replaced them.
  const written = new Map<Block, Block>();
  const importedHeadings = new Map<Block, NumberedElement>();
  const elementOf = new Map<Block, NumberedElement>(resolved.elements.map(element => [element.block, element]));
  let at = 0;
  for (const block of document.blocks) {
    if (!importsDocument(block)) {
      written.set(expanded.blocks[at]!, block);
      at += 1;
      continue;
    }
    for (; expanded.blocks[at]?.doc !== undefined; at += 1) {
      const one = expanded.blocks[at]!;
      const element = elementOf.get(one);
      if (one.kind === 'heading' && element && !importedHeadings.has(block)) importedHeadings.set(block, element);
    }
  }

  const back = (element: NumberedElement): NumberedElement => {
    const block = written.get(element.block);
    return block === undefined || block === element.block ? element : { ...element, block };
  };
  return {
    ...resolved,
    elements: resolved.elements.map(back),
    byLabel: new Map([...resolved.byLabel].map(([label, element]) => [label, back(element)])),
    importedHeadings,
  };
}
