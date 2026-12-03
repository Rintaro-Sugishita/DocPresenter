// The files a document names, as written in it.
//
// `@import "…"` lines, and the targets of links and pictures (`[…](path)`,
// `![…](path)`). Read the way a person reads the text, not the way the build
// expands it: fenced code and code spans name nothing, an address on the web
// or an anchor in the page is not a file, and a link's `%20` is the space it
// stands for. The editor asks with these what a removed line or sheet leaves
// behind; the VS Code editor shows the pictures among them on hover.

/** A file named in the text, where its path sits (offsets into the string, in UTF-16 units). */
export interface FileReference {
  readonly start: number;
  readonly end: number;
  /** As written, with a link's escapes read back. */
  readonly path: string;
  readonly kind: 'import' | 'link';
}

export function fileReferences(text: string): FileReference[] {
  const found: FileReference[] = [];
  let fence: string | undefined;
  let offset = 0;
  for (const line of text.split('\n')) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === undefined) fence = marker;
      else if (marker.startsWith(fence)) fence = undefined;
    } else if (fence === undefined) {
      const imported = /^(\s*@import\s+")([^"]+)"/.exec(line);
      if (imported) {
        const start = offset + imported[1]!.length;
        found.push({ start, end: start + imported[2]!.length, path: imported[2]!, kind: 'import' });
      }
      // Code spans are not links.
      const plain = line.replace(/`[^`]*`/g, piece => ' '.repeat(piece.length));
      for (const link of plain.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g)) {
        const written = link[1]!;
        const bare = written.startsWith('<') ? written.slice(1, -1) : written;
        const path = bare.replace(/[?#].*$/, '');
        // A scheme (`https:`, `mailto:`) is not a file; a drive letter (`C:`) is.
        if (path === '' || /^[a-z][a-z0-9+.-]+:/i.test(path)) continue;
        const start = offset + link.index + link[0].indexOf(written) + (written.startsWith('<') ? 1 : 0);
        let decoded = path;
        try { decoded = decodeURI(path); } catch { /* 書いたまま */ }
        found.push({ start, end: start + path.length, path: decoded, kind: 'link' });
      }
    }
    offset += line.length + 1;
  }
  return found;
}

/**
 * Whether a path names a file of the workspace — relative to the document or
 * from the folder's top — rather than one elsewhere on this machine or on a
 * shared drive. Only those are the document's own to offer to delete.
 */
export function isWorkspacePath(path: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(path) && !path.startsWith('\\\\') && !path.startsWith('//');
}

/**
 * The workspace files `before` names that `after` no longer does: what an
 * edit that took text out has left unnamed. Each once, in the order met.
 */
export function droppedReferences(before: string, after: string): string[] {
  const key = (path: string): string => path.replace(/\\/g, '/').replace(/^\.\//, '');
  const kept = new Set(fileReferences(after).map(one => key(one.path)));
  const dropped = new Map<string, string>();
  for (const one of fileReferences(before)) {
    const k = key(one.path);
    if (!kept.has(k) && !dropped.has(k) && isWorkspacePath(one.path)) dropped.set(k, one.path);
  }
  return [...dropped.values()];
}
