// The other documents a document takes in, and nothing more.
//
// The screen used to be handed every `.md` in the workspace when it opened.
// In a folder that is not only DocPresenter's — a project with its READMEs,
// a vendored library, a virtual environment — that is thousands of files read
// one by one and posted to the screen, which then uses the few `@import`
// names. So only those are read: the document's own `@import "….md"`, and
// theirs in turn, as `expandDocument` follows them.
//
// Workbooks the same: a sheet is taken in as `@import "見積.xlsx#内訳"`, and
// only the workbooks so named are read — not every `.xlsx` of the project.
//
// The screen asks for any other it finds it needs later (protocol.ts `want`).

import { isAddress, joinPath, expandDocument, parseDocument } from '@docpresenter/markdown';
import { isWorkbookPath, splitWorkbookPath } from '@docpresenter/xlsx';

/** How many rounds of reading a chain of imports may take; deeper than any real one. */
const ROUNDS = 32;

/**
 * The documents `source` (at `documentPath`, from the workspace's root) takes
 * in, directly or through another, by workspace path. `read` reads one by
 * that path; one it cannot read is left out, and is shown as missing.
 */
export async function importedDocuments(
  documentPath: string,
  source: string,
  read: (path: string) => Promise<string | undefined>,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const tried = new Set<string>();
  const document = parseDocument(source);
  for (let round = 0; round < ROUNDS; round++) {
    // Expanded with what is read so far; each import not read yet is noted,
    // read, and the next round follows what it takes in.
    const wanted = new Set<string>();
    try {
      expandDocument(document, documentPath, path => {
        const text = found.get(path);
        if (text === undefined && /\.md$/i.test(path) && !tried.has(path)) wanted.add(path);
        return text;
      });
    } catch { /* a document that cannot be expanded is shown with what it has */ }
    if (wanted.size === 0) break;
    await Promise.all([...wanted].map(async path => {
      tried.add(path);
      const text = await read(path);
      if (text !== undefined) found.set(path, text);
    }));
  }
  return found;
}

/**
 * The workbooks the documents take a sheet of, by workspace path: `documents`
 * holds each document's text by its workspace path, the one opened among them.
 */
export function importedWorkbooks(documents: ReadonlyMap<string, string>): Set<string> {
  const books = new Set<string>();
  for (const [path, text] of documents) {
    let blocks;
    try { blocks = parseDocument(text).blocks; } catch { continue; }
    for (const block of blocks) {
      if (block.kind !== 'import' || isAddress(block.path) || !isWorkbookPath(block.path)) continue;
      books.add(splitWorkbookPath(joinPath(path, block.path)).file);
    }
  }
  return books;
}

/** Runs `work` over every item, at most `width` at once, keeping the order of the results. */
export async function inParallel<T, R>(items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const at = next++;
      results[at] = await work(items[at]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane));
  return results;
}
