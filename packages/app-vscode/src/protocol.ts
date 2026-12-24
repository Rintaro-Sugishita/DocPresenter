// What the two halves of the extension say to each other.
//
// The editor runs in a WebView and the files live in the workspace, so every
// edit crosses a postMessage boundary. Both halves import this file, which is
// the whole of the contract: a message that is not here cannot be sent.
//
// The direction is in the name. `ToView` is the host telling the editor what
// the workspace holds; `FromView` is the editor saying what the author did.

import type { ByteSpan, Locale } from '@docpresenter/base';
import type { CommitKey } from '@docpresenter/editor';
import type { PagePlan } from '@docpresenter/pdf';

/** The screen light or dark whatever VS Code's colour theme is, or as it is (`auto`). */
export type ColorScheme = 'auto' | 'light' | 'dark';

/** What the export buttons write. */
export type ExportFormat = 'html' | 'pdf' | 'pptx';

/** A Mermaid drawing as a picture: a PNG data URL and its size in pixels. */
export interface Picture {
  readonly data: string;
  readonly width: number;
  readonly height: number;
}

/** A review comment made on the open document, as the screen is sent it. */
export interface ReviewNoteMessage {
  readonly key: string;
  readonly round: string;
  readonly id: number;
  readonly file?: string;
  readonly start?: number;
  readonly end?: number;
  readonly quote?: string;
  /** The words just before and after the range, as they were. */
  readonly prefix?: string;
  readonly suffix?: string;
  /**
   * The anchored file as the comment was measured on, read as LF: at its
   * commit, or kept as it was when the changes were not committed.
   */
  readonly before?: string;
  readonly body: string;
  readonly status: string;
  readonly reply?: string;
  readonly author?: string;
  readonly date?: string;
  readonly replies: readonly { readonly body: string; readonly author?: string }[];
  /** `comment` for the author's own note; absent for a review finding. */
  readonly type?: 'comment';
  /** The labels put on it. */
  readonly tags?: readonly string[];
}

/** Host → WebView. */
export type ToView =
  | {
    readonly kind: 'open';
    /** The document being edited, as the workspace sees it. */
    readonly path: string;
    readonly source: string;
    /**
     * The text files the document could refer to, by workspace path: every
     * drawing, table and Mermaid file, and of the other documents only those
     * it takes in (any other is asked for with `want`).
     */
    readonly files: Readonly<Record<string, string>>;
    /** Pictures, by workspace path, as URLs the WebView may load. */
    readonly images: Readonly<Record<string, string>>;
    /** The workbooks the document takes a sheet of, by workspace path, base64 (any other is asked for with `want`). */
    readonly workbooks?: Readonly<Record<string, string>>;
    readonly commitKey: CommitKey;
    /** Light or dark, or as VS Code's colour theme is (`docpresenter.colorScheme`). */
    readonly colorScheme?: ColorScheme;
    /** The page as wide as the screen rather than its paper (`docpresenter.screenFullWidth`). */
    readonly fullWidth?: boolean;
    /** VS Code's display language, so the editor speaks the same one as the host. */
    readonly locale: Locale;
    /** The repository's settings (`.docpresenter/settings.yml`), read. */
    readonly settings?: unknown;
    /** The colours the author chose last on a drawing, the newest first. */
    readonly recentColours?: readonly string[];
  }
  /** Somebody else changed a file — the document itself, or one it refers to. */
  | { readonly kind: 'file'; readonly path: string; readonly text: string }
  | { readonly kind: 'image'; readonly path: string; readonly url: string }
  /** A file or a folder deleted, or moved away: what is held under that path is let go of. */
  | { readonly kind: 'gone'; readonly path: string }
  /**
   * Files that came with a folder (moved in, or made by another program), as
   * `open` hands them over. Added to what is held; a file held already is not
   * touched, as its changes are told of one by one.
   */
  | {
    readonly kind: 'arrived';
    readonly files: Readonly<Record<string, string>>;
    readonly images: Readonly<Record<string, string>>;
    readonly workbooks: Readonly<Record<string, string>>;
  }
  /** A workbook saved, or added: its bytes, base64. */
  | { readonly kind: 'workbook'; readonly path: string; readonly data: string }
  | { readonly kind: 'settings'; readonly commitKey: CommitKey; readonly colorScheme?: ColorScheme; readonly fullWidth?: boolean }
  /**
   * The workspace's own theme for the document on screen, in place of the one
   * the extension ships — sent on opening and whenever it is saved. Absent
   * when the workspace has none.
   */
  | {
    readonly kind: 'theme'; readonly css?: string;
    /** The shipped theme's text, which the screen's dark colours are made from when `css` is absent. */
    readonly shipped?: string;
  }
  /**
   * Lay this page out and measure it for a PDF. Only a browser can, and the
   * WebView is the one the extension has; the host writes the PDF from the
   * plan that comes back. `body` is the page's body, theme already loaded.
   */
  | {
    readonly kind: 'measure'; readonly id: number;
    readonly body: string; readonly foot: string; readonly title: string;
    /** The theme to lay it out in, in place of the one the WebView has loaded. */
    readonly style?: string;
    /** The language of the diagnostics that come back. */
    readonly locale: Locale;
  }
  /** Draw one Mermaid source as a picture, for a slide. */
  | { readonly kind: 'picture'; readonly id: number; readonly source: string }
  /** The review comments on this document, sent on opening and whenever a review file changes. */
  | { readonly kind: 'reviews'; readonly notes: readonly ReviewNoteMessage[] }
  /**
   * Open the block at a place of the document for typing: a byte offset into
   * its LF text, as every range here is. From the text editor's caret.
   */
  | { readonly kind: 'edit-at'; readonly offset: number }
  /**
   * Where the caret of a text editor is in a drawing's file, as a byte offset
   * into its LF text: what that line is about is shown on the page.
   */
  | { readonly kind: 'drawing-cursor'; readonly path: string; readonly offset: number }
  /** Where an export stands, for the buttons to show. */
  | { readonly kind: 'export-state'; readonly busy: boolean; readonly message?: string };

/** WebView → host. */
export type FromView =
  | { readonly kind: 'ready' }
  /**
   * One edit. `path` is absent for the document itself and workspace-relative
   * otherwise; `span` is the byte range in the text as it was before, which is
   * what the host rewrites — the whole point of the format.
   *
   * The range and the text are those of the file with its line breaks read as
   * LF, whatever the file has on disk: a range has to mean the same on a CRLF
   * checkout as on an LF one, because a review comment is anchored to one
   * (design/review-model.md §3). The host restates it for the file
   * (`spanInFile`), CRLF and all.
   */
  | {
    readonly kind: 'change';
    readonly path?: string;
    readonly span: ByteSpan;
    readonly description: string;
    readonly text: string;
  }
  /** A new file behind a figure, a table, or a picture that was pasted in. */
  | {
    readonly kind: 'create';
    readonly path: string;
    readonly text?: string;
    /** A picture's bytes, as plain numbers: a WebView message is JSON. */
    readonly bytes?: readonly number[];
  }
  /**
   * Rename a figure's file, both as workspace paths. The host moves the file
   * and points every other document's `@import` at it; the document on screen
   * is rewritten by the editor, with a `change` that follows this message.
   */
  | { readonly kind: 'move'; readonly from: string; readonly to: string }
  /**
   * Delete a figure's file, as a workspace path, after the document stopped
   * naming it. The host keeps a file another document or drawing still uses.
   */
  | { readonly kind: 'delete'; readonly path: string }
  | { readonly kind: 'error'; readonly message: string }
  /** A review comment made in the review mode, on a selection of the document. */
  | {
    readonly kind: 'review-add';
    readonly anchor: { readonly file: string; readonly start: number; readonly end: number; readonly quote: string };
    readonly precision: 'text' | 'block' | 'none';
    readonly body: string;
    /** `comment` when made while editing: the author's own note, never put in a PDF. */
    readonly type?: 'comment';
    /** The labels chosen for it. */
    readonly tags?: readonly string[];
  }
  /** The state of a review comment, or the answer to it, set in the review panel. */
  | {
    readonly kind: 'review-update';
    readonly round: string;
    readonly id: number;
    /** The comment's words, corrected. */
    readonly body?: string;
    readonly status?: string;
    readonly reply?: string;
    /** Every tag it carries now; empty takes them all off. */
    readonly tags?: readonly string[];
  }
  /** A review comment taken out of its review file; the host asks before it does. */
  | { readonly kind: 'review-delete'; readonly round: string; readonly id: number }
  /**
   * Ctrl+S (or Cmd+S) in the view: what was being typed has just been written
   * back as a `change`, and the document is to be saved after it.
   */
  | { readonly kind: 'save' }
  /** The author pressed an export button. */
  | { readonly kind: 'export'; readonly format: ExportFormat }
  /** The author asked for the screen to be drawn again from the files on disk. */
  | { readonly kind: 'reload' }
  /** The author switched the screen light or dark (or back to VS Code's), for every editor. */
  | { readonly kind: 'color-scheme'; readonly scheme: ColorScheme }
  /** The author switched the page as wide as the screen, or back to its paper, for every editor. */
  | { readonly kind: 'full-width'; readonly on: boolean }
  /** The colours the author chose last on a drawing, to be there the next time. */
  | { readonly kind: 'recent-colours'; readonly colours: readonly string[] }
  /** The author asked to export with what changed since an earlier version marked. */
  | { readonly kind: 'export-changes' }
  /** A table of the document, to be opened in Excel and written back when Excel saves it. */
  | { readonly kind: 'open-in-excel'; readonly path: string }
  /** A workbook a sheet is imported from, opened in whatever opens it. */
  | { readonly kind: 'open-external'; readonly path: string }
  /**
   * A document (`.md`) or a workbook (`.xlsx`) the view needs and was not
   * given: one an `@import` written since it opened takes in. The host
   * answers with a `file` or a `workbook`, or nothing when there is no such file.
   */
  | { readonly kind: 'want'; readonly path: string }
  /** A link out of the document clicked in the view: a web address, or a path from the document. */
  | { readonly kind: 'open-link'; readonly href: string }
  /** A file the document uses (a drawing, a table), opened as text beside it. */
  | { readonly kind: 'open-file'; readonly path: string }
  /** A table written in the document, from the line it starts on, moved into a `.table` of its own. */
  | { readonly kind: 'split-table'; readonly line: number }
  /** A table written in the document, opened in Excel as a copy. */
  | { readonly kind: 'table-excel'; readonly text: string }
  | {
    readonly kind: 'measured'; readonly id: number;
    readonly plan?: PagePlan; readonly diagnostics?: readonly string[]; readonly error?: string;
  }
  | { readonly kind: 'pictured'; readonly id: number; readonly picture?: Picture; readonly error?: string };
