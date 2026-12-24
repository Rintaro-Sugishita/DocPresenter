// The index: every document of the workspace, numbered, with its labels, the
// references between them, and the review comments made on them
// (design/index-model.md).
//
// A build numbers one document at a time, and so cannot say what
// `@SD-AUTH-001:fig-login` reads as: that number belongs to another document.
// The index numbers them all first. A build then reads a reference into
// another document from it, and a program — a project tracker, a CI job — reads
// the whole thing as JSON: which requirement is designed where, which design
// is tested, which comments are open.
//
// Like every list the build makes, it is made anew each time and never written
// into the sources (design/decisions.md P1).

import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import {
  describe, isBuildRoot, numberOfDocument, parseReviewFile,
  type DocumentFile, type ElementKind, type Reference, type StoredComment,
} from '@docpresenter/markdown';
import { prepare, type PreparedDocument } from './build.js';
import { readGraph, type ReferenceGraph } from './graph.js';
import { BUILD_MESSAGES, said } from './messages.js';
import { asLf, type BuildDiagnostic, type Workspace } from './workspace.js';

/** The JSON a program reads. `version` rises when a field changes meaning or goes. */
export interface DocumentIndex {
  readonly format: 'docpresenter-index';
  readonly version: 1;
  /** The commit the workspace was read at, when the caller knows it. */
  readonly commit?: string;
  /** False when the working tree held changes the commit does not. */
  readonly clean?: boolean;
  readonly documents: readonly IndexedDocument[];
  readonly references: readonly IndexedReference[];
  readonly reviews: readonly StoredComment[];
}

export interface IndexedDocument {
  /** Workspace path of the document. */
  readonly path: string;
  /** Its frontmatter `document:`, the name other documents and review comments use. */
  readonly number?: string;
  readonly title?: string;
  readonly version?: string;
  readonly status?: string;
  /** Whether it is built (has `output:`); a part that is only included is not listed on its own. */
  readonly root: boolean;
  /** Its labelled elements, in the order they appear once its imports are expanded. */
  readonly elements: readonly IndexedElement[];
}

export interface IndexedElement {
  readonly label: string;
  /** From the label's prefix: `fig-` a figure, `req-` a requirement, and so on. */
  readonly kind: ElementKind;
  /** `3.2` for a section, `2` for a figure; absent when it has none. */
  readonly number?: string;
  /** What a reference to it reads as in its own document: `図 2`, `3.2 節`. */
  readonly words: string;
  readonly caption?: string;
  /** The file it is written in: the document, or a part the document includes. */
  readonly file: string;
  /** Byte range in that file. */
  readonly span: { readonly start: number; readonly end: number };
}

export interface IndexedReference {
  /** The document whose build the reference is read in. */
  readonly path: string;
  /** The file it is written in, and where. */
  readonly file: string;
  readonly span: { readonly start: number; readonly end: number };
  /**
   * The label of the section it is written under, when that section has one:
   * the `des-` section that refers to a `req-` is what makes a trace.
   */
  readonly within?: string;
  /** The number written before the label (`@SD-AUTH-001:…`); absent for one in the same document. */
  readonly document?: string;
  readonly label: string;
  /** Where the label was found — a document path — or absent when it was not found. */
  readonly target?: string;
}

/** Every document numbered, read once. */
export function readIndex(given: Workspace, locale: Locale = DEFAULT_LOCALE, graph?: ReferenceGraph): DocumentIndex {
  return indexOf(given, locale, graph).index;
}

/** The index, and the documents prepared on the way, so a build need not prepare them twice. */
export function indexOf(
  given: Workspace, locale: Locale = DEFAULT_LOCALE, graph?: ReferenceGraph,
): { index: DocumentIndex; prepared: ReadonlyMap<string, PreparedDocument> } {
  const workspace = asLf(given);
  const read = graph ?? readGraph(workspace, locale);

  // A document is listed when it is built or has a number to be referred to
  // by. A part without either is listed inside the documents that include it.
  const listed = [...read.documents]
    .filter(([, document]) => isBuildRoot(document) || numberOfDocument(document) !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));

  const prepared = new Map<string, PreparedDocument>();
  const documents: IndexedDocument[] = [];
  for (const [path, document] of listed) {
    const ready = prepare(workspace, { path, document, formats: document.frontmatter.output }, locale);
    prepared.set(path, ready);
    documents.push(indexedDocument(path, document, ready));
  }

  const byNumber = numbered(documents);
  const references: IndexedReference[] = [];
  for (const document of documents) {
    const ready = prepared.get(document.path)!;
    let within: string | undefined;
    for (const block of ready.document.blocks) {
      if (block.kind === 'heading') within = block.label;
      const written: readonly Reference[] = block.kind === 'prose' || block.kind === 'heading' ? block.references : [];
      for (const reference of written) {
        const across = reference.document !== undefined && reference.document !== document.number;
        const into = across ? byNumber.get(reference.document!) : document;
        const found = into?.elements.some(one => one.label === reference.label) ? into.path : undefined;
        references.push({
          path: document.path,
          file: block.doc ?? document.path,
          span: { start: reference.span.start, end: reference.span.end },
          ...(within === undefined || within === reference.label ? {} : { within }),
          ...(reference.document === undefined ? {} : { document: reference.document }),
          label: reference.label,
          ...(found === undefined ? {} : { target: found }),
        });
      }
    }
  }

  const reviews: StoredComment[] = [];
  for (const round of workspace.list().filter(path => /\.review\.yml$/i.test(path)).sort()) {
    reviews.push(...parseReviewFile(workspace.read(round) ?? '', round));
  }

  return {
    index: { format: 'docpresenter-index', version: 1, documents, references, reviews },
    prepared,
  };
}

/**
 * Reads every `@<number>:label` of a prepared document through the index:
 * what it reads as, and an error for a label the other document does not have.
 * A number no document has is the graph's to report (graph.ts), once for the
 * whole workspace.
 */
export function linkAcross(prepared: PreparedDocument, index: DocumentIndex): PreparedDocument {
  const { resolved } = prepared;
  const t = BUILD_MESSAGES.in(resolved.locale);
  const byNumber = numbered(index.documents);
  const across = new Map<string, string>();
  const diagnostics: BuildDiagnostic[] = [];
  for (const block of prepared.document.blocks) {
    const written: readonly Reference[] = block.kind === 'prose' || block.kind === 'heading' ? block.references : [];
    for (const reference of written) {
      if (reference.document === undefined || reference.document === resolved.number) continue;
      const into = byNumber.get(reference.document);
      if (into === undefined) continue;
      const title = into.title ?? into.number ?? into.path;
      const element = into.elements.find(one => one.label === reference.label);
      if (element === undefined) {
        diagnostics.push({
          severity: 'error', path: block.doc ?? prepared.root,
          ...said(resolved.locale, 'build.missingAcross', { target: `@${reference.document}:${reference.label}`, title }),
          span: reference.span,
        });
        continue;
      }
      across.set(`${reference.document}:${reference.label}`, t('build.across', { title, words: element.words }));
    }
  }
  if (across.size === 0 && diagnostics.length === 0) return prepared;
  return {
    ...prepared,
    resolved: { ...resolved, across },
    diagnostics: [...prepared.diagnostics, ...diagnostics],
  };
}

function indexedDocument(path: string, document: DocumentFile, ready: PreparedDocument): IndexedDocument {
  const { raw } = document.frontmatter;
  const text = (key: string): string | undefined => {
    const value = raw[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
  };
  const first = ready.document.blocks[0];
  const title = text('title') ?? (first?.kind === 'heading' && first.level === 1 ? first.text : undefined);
  const number = numberOfDocument(document);
  const version = text('version');
  const status = text('status');
  const elements: IndexedElement[] = [];
  const seen = new Set<string>();
  for (const element of ready.resolved.elements) {
    // A label written twice is an error the build reports; the index keeps the first.
    if (element.label === undefined || seen.has(element.label)) continue;
    seen.add(element.label);
    elements.push({
      label: element.label,
      kind: element.kind,
      ...(element.number === undefined ? {} : { number: element.number }),
      words: describe(element, ready.resolved.locale),
      ...(element.caption === undefined ? {} : { caption: element.caption }),
      file: element.block.doc ?? path,
      span: { start: element.block.span.start, end: element.block.span.end },
    });
  }
  return {
    path,
    ...(number === undefined ? {} : { number }),
    ...(title === undefined ? {} : { title }),
    ...(version === undefined ? {} : { version }),
    ...(status === undefined ? {} : { status }),
    root: isBuildRoot(document),
    elements,
  };
}

/** The documents by number; the first of two that share one, as the graph warns. */
function numbered(documents: readonly IndexedDocument[]): ReadonlyMap<string, IndexedDocument> {
  const found = new Map<string, IndexedDocument>();
  for (const document of documents) {
    if (document.number !== undefined && !found.has(document.number)) found.set(document.number, document);
  }
  return found;
}
