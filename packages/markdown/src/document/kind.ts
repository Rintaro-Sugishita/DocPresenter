// What kind of document this is (`kind:` in the front matter).
//
// Only one kind is told apart: minutes. Minutes are read from the top, as
// they were written in the meeting — no cover page, no lists at the front —
// and the editor offers what writing them in the room needs.

/** The kinds a document can say it is. A document that says nothing is a design document. */
export type DocumentKind = 'document' | 'minutes';

export function documentKind(frontmatter: Readonly<Record<string, unknown>>): DocumentKind {
  const written = frontmatter['kind'];
  return typeof written === 'string' && written.trim().toLowerCase() === 'minutes' ? 'minutes' : 'document';
}

/** Whether the document is minutes of a meeting. */
export function isMinutes(frontmatter: Readonly<Record<string, unknown>>): boolean {
  return documentKind(frontmatter) === 'minutes';
}
