// Reading a review file (`reviews/*.review.yml`), the 指摘管理表.
//
// The file is written by people as much as by the tool — an engineer types
// `reply:` and `status:` into it — so it is read forgivingly: an entry missing
// a field is still a comment, and one this reader cannot make sense of is
// skipped rather than taking the file down with it.

import { parse as parseYaml } from 'yaml';

export interface StoredComment {
  /** The review file it is in, as a workspace path. */
  readonly round: string;
  readonly id: number;
  /** The anchor (design/review-model.md §3). Absent for one that never had a place. */
  readonly file?: string | undefined;
  readonly start?: number | undefined;
  readonly end?: number | undefined;
  readonly quote?: string | undefined;
  /** The words just before and after the range, to tell copies of the quote apart. */
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  readonly commit?: string | undefined;
  readonly uncommitted?: boolean | undefined;
  /**
   * The git object of the file the anchor was measured on. On changes never
   * committed, the file kept as it was then (`git hash-object -w`), so the
   * comment can be followed through the edits since as one on a commit is.
   * On a commit, the file's object in it: the comment is still followed when
   * the commit itself is gone (amended, rebased, not in this clone).
   */
  readonly snapshot?: string | undefined;
  /** The document the reviewer was reading (§3.5): comments show only there. */
  readonly document?: string | undefined;
  /** Its number: the comment follows the document even when its file is moved. */
  readonly number?: string | undefined;
  readonly body: string;
  /** `open`, `resolved`, `wontfix`, `question`, `orphaned`… */
  readonly status: string;
  readonly reply?: string | undefined;
  readonly author?: string | undefined;
  readonly date?: string | undefined;
  readonly replies: readonly { readonly body: string; readonly author?: string | undefined; readonly date?: string | undefined }[];
  /**
   * `comment` for a note the author wrote on the editing screen: shown on the
   * screen, never put in a PDF. Absent for a review finding (指摘), which is.
   */
  readonly type?: 'comment' | undefined;
  /** Labels a reviewer put on it (`誤記`, `仕様`…), to sort and filter by. */
  readonly tags?: readonly string[] | undefined;
}

/**
 * The tags of a comment as written: a list, or one line parted by commas
 * (a person typing into the file writes either). Blank ones and repeats are dropped.
 *
 * A tag may be a key and its value, `重要度: 高`: written as a string, or as
 * the map YAML makes of `- 重要度: 高` in a list, it reads as that one string.
 * A comment carries one value for a key (withTag).
 */
export function tagsOf(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,、，]/u) : [];
  const out: string[] = [];
  const add = (text: string): void => { if (text !== '' && !out.includes(text)) out.push(text); };
  for (const one of raw) {
    if (one && typeof one === 'object' && !Array.isArray(one)) {
      for (const [key, inner] of Object.entries(one as Record<string, unknown>)) {
        const said = typeof inner === 'string' ? inner.trim() : typeof inner === 'number' || typeof inner === 'boolean' ? String(inner) : '';
        add(said === '' ? key.trim() : `${key.trim()}: ${said}`);
      }
      continue;
    }
    add(typeof one === 'string' ? one.trim().replace(/\s*[:：]\s*/u, ': ').trim() : typeof one === 'number' ? String(one) : '');
  }
  return out;
}

/** A tag that is a key and its value (`重要度: 高`); undefined for a plain tag. */
export function tagPair(tag: string): { readonly key: string; readonly value: string } | undefined {
  const found = /^(.+?)\s*[:：]\s*(.+)$/u.exec(tag.trim());
  return found ? { key: found[1]!, value: found[2]! } : undefined;
}

/**
 * The tags with one more: a key and value takes the place of the value the
 * key had, since a comment is, say, of one 重要度 only. Already there, the
 * tags as they were.
 */
export function withTag(tags: readonly string[], tag: string): string[] {
  const [written] = tagsOf([tag]);
  if (written === undefined || tags.includes(written)) return [...tags];
  const pair = tagPair(written);
  return [...tags.filter(one => pair === undefined || tagPair(one)?.key !== pair.key), written];
}

/**
 * The tags a repository offers for review comments, from its settings
 * (`.docpresenter/settings.yml`):
 *
 * ```yaml
 * review:
 *   tags: [誤記, 仕様, 体裁, 質問]
 * ```
 */
export function reviewTagsFrom(settings: unknown): string[] {
  const review = (settings as { review?: unknown } | null | undefined)?.review;
  return tagsOf((review as { tags?: unknown } | null | undefined)?.tags);
}

/**
 * Whether a comment is about a document: made on it by path, or by number —
 * a document renamed or moved since keeps its number, and its comments.
 */
export function isAbout(comment: Pick<StoredComment, 'document' | 'number'>, path: string, number?: string): boolean {
  return comment.document === path || (number !== undefined && number !== '' && comment.number === number);
}

/**
 * The file a comment's words are in now. A comment on the document's own text
 * names the document's path as it was; when the document has moved since (and
 * was found by its number), its words are in the document where it is now.
 */
export function anchorFileOf(comment: Pick<StoredComment, 'file' | 'document'>, path: string): string | undefined {
  return comment.file !== undefined && comment.file === comment.document ? path : comment.file;
}

/** The comments in a review file, in the order they were written. */
export function parseReviewFile(text: string, round: string): StoredComment[] {
  let data: unknown;
  try { data = parseYaml(text); } catch { return []; }
  const comments = (data as { comments?: unknown } | null)?.comments;
  if (!Array.isArray(comments)) return [];
  const str = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined;
  const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

  return comments.flatMap((raw: unknown, index): StoredComment[] => {
    if (!raw || typeof raw !== 'object') return [];
    const entry = raw as Record<string, unknown>;
    const anchor = (entry['anchor'] ?? {}) as Record<string, unknown>;
    const context = (entry['context'] ?? {}) as Record<string, unknown>;
    const replies = Array.isArray(entry['replies']) ? entry['replies'] as Record<string, unknown>[] : [];
    return [{
      round,
      id: num(entry['id']) ?? index + 1,
      file: str(anchor['file']),
      start: num(anchor['start']),
      end: num(anchor['end']),
      quote: str(anchor['quote']),
      prefix: str(anchor['prefix']),
      suffix: str(anchor['suffix']),
      commit: str(anchor['commit']),
      uncommitted: anchor['uncommitted'] === true,
      snapshot: str(anchor['snapshot']),
      document: str(context['document']),
      number: str(context['number']),
      body: str(entry['body']) ?? '',
      status: str(entry['status']) ?? 'open',
      reply: str(entry['reply']),
      author: str(entry['author']),
      date: str(entry['date']),
      replies: replies.filter(one => one && typeof one === 'object').map(one => ({
        body: str(one['body']) ?? '', author: str(one['author']), date: str(one['date']),
      })),
      ...(entry['type'] === 'comment' ? { type: 'comment' as const } : {}),
      ...(tagsOf(entry['tags']).length > 0 ? { tags: tagsOf(entry['tags']) } : {}),
    }];
  });
}
