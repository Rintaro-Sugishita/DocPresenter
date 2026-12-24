// Enough of the VS Code API to run the extension without VS Code.
//
// The extension cannot be exercised in this repository's checks any other way
// — there is no editor to launch — and "it compiles" is not a claim that it
// works. So the half that matters is run against a workspace held in a map:
// an edit that arrives from the WebView really does rewrite a file here, in
// exactly the range it named, and the test reads the file back.
//
// Nothing here is a mock of behaviour we wish for. Each piece does what the
// real API documents: `applyEdit` splices the range, `positionAt` counts UTF-16
// units, `asRelativePath` strips the folder.

export class Position {
  constructor(readonly line: number, readonly character: number) {}
}

export class Range {
  constructor(readonly start: Position, readonly end: Position) {}
}

export class Uri {
  private constructor(readonly path: string) {}
  static file(path: string): Uri { return new Uri(path); }
  static parse(text: string): Uri { return new Uri(text); }
  /** As VS Code's: the segments joined, and `.` and `..` resolved. */
  static joinPath(base: Uri, ...parts: string[]): Uri {
    const segments: string[] = [];
    for (const one of [base.path, ...parts].join('/').split('/')) {
      if (one === '..') segments.pop();
      else if (one !== '.' && (one !== '' || segments.length === 0)) segments.push(one);
    }
    return new Uri(segments.join('/'));
  }
  /** As VS Code's, for the part this extension changes: the path. */
  with(change: { path?: string }): Uri { return new Uri(change.path ?? this.path); }
  get fsPath(): string { return this.path; }
  toString(): string { return `file://${this.path}`; }
}

export enum ViewColumn { Active = -1, Beside = -2, One = 1, Two = 2 }

export class SnippetString {
  constructor(readonly value: string) {}
}

export enum CompletionItemKind {
  Method = 1, Function = 2, Constructor = 3, Field = 4, Variable = 5, Class = 6, Struct = 21,
  Interface = 7, Module = 8, Property = 9, Unit = 10, Value = 11, Enum = 12, Keyword = 13,
  Snippet = 14, Color = 15, File = 16, Reference = 17, Folder = 18, EnumMember = 19,
  Constant = 20, Event = 22, Operator = 23, TypeParameter = 24,
}

export class CompletionItem {
  insertText?: string | SnippetString;
  range?: Range;
  sortText?: string;
  command?: { title: string; command: string };
  /** The name the list shows; VS Code's label may also carry the words beside it. */
  readonly label: string;
  /** The words drawn right after the name, on every row (the label's `detail`). */
  readonly labelDetail: string | undefined;
  /** Shown only on the row the cursor is on. */
  readonly description: string | undefined;
  constructor(
    label: string | { label: string; detail?: string; description?: string }, readonly kind?: CompletionItemKind,
  ) {
    this.label = typeof label === 'string' ? label : label.label;
    this.labelDetail = typeof label === 'string' ? undefined : label.detail;
    this.description = typeof label === 'string' ? undefined : label.description;
  }
}

export enum DiagnosticSeverity { Error = 0, Warning = 1, Information = 2, Hint = 3 }

export class Diagnostic {
  constructor(readonly range: Range, readonly message: string, readonly severity: DiagnosticSeverity) {}
}

type CompletionProvider = {
  provideCompletionItems(document: TextDocument, position: Position): Promise<CompletionItem[]>;
};
/** What the extension registered for completions, with the characters that start one. */
export const completions: { selector: unknown; provider: CompletionProvider; triggers: string[] }[] = [];

type FormattingProvider = {
  provideDocumentFormattingEdits(document: TextDocument): Promise<TextEdit[]>;
};
/** What the extension registered for "Format Document". */
export const formatters: { selector: unknown; provider: FormattingProvider }[] = [];

export class DocumentLink {
  tooltip?: string;
  constructor(readonly range: Range, readonly target?: Uri) {}
}
interface LinkProvider { provideDocumentLinks(document: { uri: Uri; getText(): string }): Promise<DocumentLink[]> }
/** What the extension registered to turn text into links. */
export const linkers: { selector: unknown; provider: LinkProvider }[] = [];

export const languages = {
  registerDocumentLinkProvider: (selector: unknown, provider: LinkProvider) => {
    linkers.push({ selector, provider });
    return { dispose: () => undefined };
  },
  registerCompletionItemProvider: (selector: unknown, provider: CompletionProvider, ...triggers: string[]) => {
    completions.push({ selector, provider, triggers });
    return { dispose: () => undefined };
  },
  registerDocumentFormattingEditProvider: (selector: unknown, provider: FormattingProvider) => {
    formatters.push({ selector, provider });
    return { dispose: () => undefined };
  },
  registerRenameProvider: (selector: unknown, provider: unknown) => {
    renamers.push({ selector, provider });
    return { dispose: () => undefined };
  },
  registerHoverProvider: (selector: unknown, provider: HoverProvider) => {
    hovers.push({ selector, provider });
    return { dispose: () => undefined };
  },
};
interface HoverProvider {
  provideHover(
    document: { uri: Uri; lineAt(line: number): { text: string } },
    position: { line: number; character: number },
  ): Promise<Hover | undefined>;
}
/** What the extension registered to show on hover. */
export const hovers: { selector: unknown; provider: HoverProvider }[] = [];
export class MarkdownString {
  supportHtml = false;
  isTrusted = false;
  constructor(readonly value = '') {}
}
export class Hover {
  constructor(readonly contents: MarkdownString, readonly range?: Range) {}
}
/** What the extension registered to rename with F2. */
export const renamers: { selector: unknown; provider: unknown }[] = [];

export class TextEdit {
  constructor(readonly range: Range, readonly newText: string) {}
  static replace(range: Range, newText: string): TextEdit { return new TextEdit(range, newText); }
}

export class RelativePattern {
  constructor(readonly base: Uri, readonly pattern: string) {}
}

export class WorkspaceEdit {
  get size(): number { return this.changes.length + this.renames.length + this.creates.length; }
  readonly changes: { uri: Uri; range: Range; text: string }[] = [];
  readonly renames: { from: Uri; to: Uri; overwrite: boolean }[] = [];
  readonly creates: { uri: Uri; text: string; ignoreIfExists: boolean }[] = [];
  createFile(uri: Uri, options: { ignoreIfExists?: boolean; contents?: Uint8Array } = {}): void {
    this.creates.push({
      uri, text: new TextDecoder().decode(options.contents ?? new Uint8Array()),
      ignoreIfExists: options.ignoreIfExists ?? false,
    });
  }
  replace(uri: Uri, range: Range, text: string): void {
    this.changes.push({ uri, range, text });
  }
  insert(uri: Uri, at: Position, text: string): void {
    this.changes.push({ uri, range: new Range(at, at), text });
  }
  renameFile(from: Uri, to: Uri, options: { overwrite?: boolean } = {}): void {
    this.renames.push({ from, to, overwrite: options.overwrite ?? false });
  }
}

const ROOT = Uri.file('/w');
/** The workspace: every file, by path from the root. */
export const held = new Map<string, string>();
/** Files written through `fs.writeFile` rather than through an edit. */
export const written = new Map<string, Uint8Array>();
export const saved: string[] = [];
/** Files deleted through `fs.delete`, and whether to the bin. */
export const trashed: { path: string; useTrash: boolean }[] = [];
const watchers: { matches(path: string): boolean; fire(uri: Uri, kind?: 'write' | 'create' | 'delete'): void }[] = [];
const renamed: ((event: { files: { oldUri: Uri; newUri: Uri }[] }) => void)[] = [];
/** How the dialogs answer, for a test that drives a command. */
export const picks: {
  dialog?: Uri[] | undefined;
  /** Where a save dialog saves; `null` is the dialog cancelled. */
  save?: Uri | null | undefined;
  quick?: (<T>(items: readonly T[]) => T[] | undefined | Promise<T[] | undefined>) | undefined;
  /** What the next input boxes are typed into, in order. */
  inputs?: string[] | undefined;
  /** What an input box's check said when it refused an answer. */
  refused: string[];
} = { refused: [] };
export const shown: string[] = [];

export class TextDocument {
  /** Nothing here is typed into by hand, so nothing is ever unsaved. */
  readonly isDirty = false;
  constructor(readonly uri: Uri, private body: string) {}
  getText(range?: Range): string {
    return range === undefined ? this.body : this.body.slice(this.offsetAt(range.start), this.offsetAt(range.end));
  }
  /** The run of `pattern` the position is in, as VS Code finds a word. */
  getWordRangeAtPosition(at: Position, pattern: RegExp): Range | undefined {
    const offset = this.offsetAt(at);
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    for (const found of this.body.matchAll(new RegExp(pattern.source, flags))) {
      const start = found.index;
      const end = start + found[0].length;
      if (start <= offset && offset <= end) return new Range(this.positionAt(start), this.positionAt(end));
    }
    return undefined;
  }
  positionAt(offset: number): Position {
    const before = this.body.slice(0, offset);
    const line = before.split('\n').length - 1;
    return new Position(line, offset - (before.lastIndexOf('\n') + 1));
  }
  offsetAt(at: Position): number {
    const lines = this.body.split('\n');
    let offset = 0;
    for (let i = 0; i < at.line; i += 1) offset += (lines[i]?.length ?? 0) + 1;
    return offset + at.character;
  }
  replace(range: Range, text: string): void {
    const start = this.offsetAt(range.start);
    const end = this.offsetAt(range.end);
    this.body = this.body.slice(0, start) + text + this.body.slice(end);
    held.set(relative(this.uri), this.body);
    for (const listen of changed) listen({ document: this });
  }
  async save(): Promise<boolean> {
    saved.push(relative(this.uri));
    for (const watch of watchers) if (watch.matches(relative(this.uri))) watch.fire(this.uri);
    return true;
  }
}

const open = new Map<string, TextDocument>();
const changed: ((event: { document: TextDocument }) => void)[] = [];
const configured: ((event: { affectsConfiguration(key: string): boolean }) => void)[] = [];
let configuration: Record<string, unknown> = {};

function relative(uri: Uri): string {
  return uri.path.startsWith(`${ROOT.path}/`) ? uri.path.slice(ROOT.path.length + 1) : uri.path;
}

export const workspace = {
  workspaceFolders: [{ uri: ROOT, name: 'w', index: 0 }],
  getWorkspaceFolder: () => ({ uri: ROOT, name: 'w', index: 0 }),
  asRelativePath: (uri: Uri) => relative(uri),
  /** The documents opened so far, as VS Code lists the open ones. */
  get textDocuments(): TextDocument[] { return [...open.values()]; },
  findFiles: async (given: string | RelativePattern) => {
    const under = typeof given === 'string' ? '' : `${relative(given.base)}/`;
    const pattern = typeof given === 'string' ? given : given.pattern;
    // Only the part of glob this extension uses: `**/*` for everything,
    // `**/*.{a,b}` for a set of kinds, and `**/*.a` (or `*.a.b`) for one.
    const kinds = /\{([^}]*)\}/.exec(pattern)?.[1]?.split(',') ?? /\*\.([\w.]+)$/.exec(pattern)?.slice(1);
    return [...held.keys(), ...written.keys()]
      .filter((path, at, all) => all.indexOf(path) === at && path.startsWith(under))
      .filter(path => kinds === undefined
        || kinds.some(kind => path.toLowerCase().endsWith(`.${kind}`)))
      .map(path => Uri.joinPath(ROOT, path));
  },
  fs: {
    readFile: async (uri: Uri) => {
      // A binary — a deck — is held as the bytes that were written.
      const bytes = written.get(relative(uri));
      if (bytes && !held.has(relative(uri))) return bytes;
      const text = held.get(relative(uri));
      if (text === undefined) throw new Error(`no such file: ${relative(uri)}`);
      return new TextEncoder().encode(text);
    },
    stat: async (uri: Uri) => {
      const path = relative(uri);
      if (held.has(path) || written.has(path)) return { type: 1 };
      // A folder is there when something is in it.
      if ([...held.keys(), ...written.keys()].some(one => one.startsWith(`${path}/`))) return { type: 2 };
      throw new Error(`no such file: ${path}`);
    },
    /** What a folder holds, one level down: files, and the folders something is in. */
    readDirectory: async (uri: Uri) => {
      const path = relative(uri).replace(/\/$/, '');
      const inside = new Map<string, number>();
      for (const one of [...held.keys(), ...written.keys()]) {
        if (!one.startsWith(`${path}/`)) continue;
        const rest = one.slice(path.length + 1);
        const [name, ...more] = rest.split('/');
        inside.set(name!, more.length > 0 ? 2 : 1);
      }
      if (inside.size === 0) throw new Error(`no such folder: ${path}`);
      return [...inside];
    },
    delete: async (uri: Uri, options: { useTrash?: boolean } = {}) => {
      const path = relative(uri);
      if (!held.has(path) && !written.has(path)) throw new Error(`no such file: ${path}`);
      trashed.push({ path, useTrash: options.useTrash ?? false });
      held.delete(path);
      written.delete(path);
    },
    writeFile: async (uri: Uri, bytes: Uint8Array) => {
      written.set(relative(uri), bytes);
      held.set(relative(uri), new TextDecoder().decode(bytes));
      for (const watch of watchers) if (watch.matches(relative(uri))) watch.fire(uri);
    },
  },
  /** Fires for a file written through `fs.writeFile` or saved, whose path ends as the glob's does. */
  createFileSystemWatcher: (pattern: string) => {
    const tail = /\*([^*]*)$/.exec(pattern)?.[1] ?? '';
    // `**/*` is everything, folders too; `**/*.{a,b}` is not worked out, and hears nothing.
    const heard: { on: 'create' | 'change' | 'delete'; listen: (uri: Uri) => void }[] = [];
    const watch = {
      matches: (path: string) => path.endsWith(tail),
      fire: (uri: Uri, kind: 'write' | 'create' | 'delete' = 'write') => {
        for (const one of [...heard]) {
          // A write is both to a listener that asks for one kind: which it was is not kept.
          if (kind === 'write' ? one.on !== 'delete' : one.on === kind) one.listen(uri);
        }
      },
    };
    watchers.push(watch);
    const on = (kind: 'create' | 'change' | 'delete') => (listen: (uri: Uri) => void) => {
      heard.push({ on: kind, listen });
      return { dispose: () => undefined };
    };
    return {
      onDidChange: on('change'), onDidCreate: on('create'), onDidDelete: on('delete'),
      dispose: () => { watchers.splice(watchers.indexOf(watch), 1); },
    };
  },
  openTextDocument: async (uri: Uri) => {
    const path = relative(uri);
    const already = open.get(path);
    if (already) return already;
    const made = new TextDocument(uri, held.get(path) ?? '');
    open.set(path, made);
    return made;
  },
  applyEdit: async (edit: WorkspaceEdit) => {
    // As VS Code does: a rename onto a file that is there is refused, and the
    // whole edit with it.
    for (const one of edit.renames) {
      if (!one.overwrite && held.has(relative(one.to))) return false;
    }
    for (const one of edit.creates) {
      if (held.has(relative(one.uri))) { if (one.ignoreIfExists) continue; return false; }
      held.set(relative(one.uri), one.text);
    }
    for (const one of edit.renames) {
      held.set(relative(one.to), held.get(relative(one.from)) ?? '');
      held.delete(relative(one.from));
      open.delete(relative(one.from));
    }
    for (const one of edit.changes) {
      const document = await workspace.openTextDocument(one.uri);
      document.replace(one.range, one.text);
    }
    return true;
  },
  // `inspect` says what a setting is when no extension registered it: nothing.
  getConfiguration: () => ({ get: (key: string) => configuration[key], inspect: () => undefined }),
  onDidChangeTextDocument: (listen: (event: { document: TextDocument }) => void) => {
    changed.push(listen);
    return { dispose: () => changed.splice(changed.indexOf(listen), 1) };
  },
  onDidRenameFiles: (listen: (event: { files: { oldUri: Uri; newUri: Uri }[] }) => void) => {
    renamed.push(listen);
    return { dispose: () => renamed.splice(renamed.indexOf(listen), 1) };
  },
  onDidChangeConfiguration: (listen: (event: { affectsConfiguration(key: string): boolean }) => void) => {
    configured.push(listen);
    return { dispose: () => configured.splice(configured.indexOf(listen), 1) };
  },
};

const carets: ((event: unknown) => void)[] = [];

/** Puts the caret of a text editor on a file at a character of its text. */
export async function moveCaret(path: string, at: number): Promise<void> {
  const document = await documentAt(path);
  const active = document.positionAt(at);
  for (const listen of [...carets]) listen({ textEditor: { document }, selections: [{ active }] });
}

export const window = {
  showErrorMessage: (message: string) => { shown.push(message); },
  showWarningMessage: (message: string) => { shown.push(message); },
  showInformationMessage: (message: string) => { shown.push(message); },
  /** A line in the status bar: recorded with the messages, as a test reads what was said. */
  setStatusBarMessage: (message: string) => { shown.push(message); return { dispose: () => undefined }; },
  showTextDocument: async () => undefined,
  /** A cursor moved in a text editor, by `moveCaret`. */
  onDidChangeTextEditorSelection: (listen: (event: unknown) => void) => {
    carets.push(listen);
    return { dispose: () => carets.splice(carets.indexOf(listen), 1) };
  },
  /** What the next file dialog answers. */
  showOpenDialog: async () => picks.dialog,
  /** Where the next save dialog saves: what the test said, or the place it offered. */
  showSaveDialog: async (options: { defaultUri?: Uri } = {}) =>
    (picks.save === null ? undefined : picks.save ?? options.defaultUri),
  /**
   * Answers with the next of `picks.inputs`, as if typed, after asking the box's
   * own check — an answer the check refuses is recorded and the box is cancelled.
   */
  showInputBox: async (options: { validateInput?: (value: string) => unknown } = {}) => {
    const value = picks.inputs?.shift();
    if (value === undefined) return undefined;
    const refused = await options.validateInput?.(value);
    if (refused) { picks.refused.push(String(refused)); return undefined; }
    return value;
  },
  /** Picks what the test said to, or every item that was offered as picked. */
  // As VS Code does: a list back when many may be picked, one item otherwise.
  showQuickPick: async <T extends { picked?: boolean }>(items: readonly T[], options: { canPickMany?: boolean } = {}) => {
    const chosen = picks.quick ? await picks.quick(items) : items.filter(item => item.picked);
    return options.canPickMany ? chosen : chosen?.[0];
  },
  createOutputChannel: () => ({
    lines: [] as string[],
    clear() { this.lines.length = 0; },
    show() { /* 画面は無い */ },
    appendLine(line: string) { this.lines.push(line); },
    dispose() { /* 何も持たない */ },
  }),
};

export const commands = {
  registerCommand: () => ({ dispose: () => undefined }),
  registerTextEditorCommand: () => ({ dispose: () => undefined }),
  executeCommand: async () => undefined,
};

/** How a quick pick's items are told apart: a separator, or something to pick. */
export const QuickPickItemKind = { Separator: -1, Default: 0 } as const;
export const FileType = { File: 1, Directory: 2 } as const;

export const Disposable = { from: () => ({ dispose: () => undefined }) };

/** VS Code's display language. Japanese, as the tests read; a test may change it. */
export const env = { language: 'ja', openExternal: async () => true };

/** Sets up a workspace for one test. */
export function give(files: Readonly<Record<string, string>>, config: Record<string, unknown> = {}): void {
  held.clear(); written.clear(); open.clear(); saved.length = 0; shown.length = 0; trashed.length = 0;
  picks.dialog = undefined; picks.save = undefined; picks.quick = undefined; picks.inputs = undefined; picks.refused.length = 0;
  changed.length = 0; configured.length = 0; renamed.length = 0;
  configuration = config;
  for (const [path, text] of Object.entries(files)) held.set(path, text);
}

/**
 * Moves a file or a folder as the Explorer does: the disk first, then one
 * report of the move and one from the watchers — for a folder, of the folder
 * alone, as VS Code gives it.
 */
export function moveInExplorer(from: string, to: string): void {
  for (const path of [...held.keys()]) {
    if (path !== from && !path.startsWith(`${from}/`)) continue;
    held.set(to + path.slice(from.length), held.get(path)!);
    held.delete(path);
    open.delete(path);
  }
  const [oldUri, newUri] = [Uri.joinPath(ROOT, from), Uri.joinPath(ROOT, to)];
  for (const watch of watchers) {
    if (watch.matches(from)) watch.fire(oldUri, 'delete');
    if (watch.matches(to)) watch.fire(newUri, 'create');
  }
  for (const listen of [...renamed]) listen({ files: [{ oldUri, newUri }] });
}

/** The document the editor is opened on, as VS Code would hand it over. */
export async function documentAt(path: string): Promise<TextDocument> {
  return workspace.openTextDocument(Uri.joinPath(ROOT, path));
}
