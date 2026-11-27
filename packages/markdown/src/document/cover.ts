// The cover's facts: which front matter fields it lists, under what names.
//
// The repository says which (`cover: fields:` in .docpresenter/settings.yml),
// the document says what they are. Shared by the build, which sets the cover
// on a page of its own, and the editor's preview, which shows it the same way.

import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { MARKDOWN_MESSAGES } from '../messages.js';

/** A front matter key the cover lists, and the name it is listed under (the shipped one when none). */
export interface CoverField {
  readonly key: string;
  readonly label?: string;
}

/** What the cover lists when the repository says nothing. */
export const COVER_FIELDS: readonly CoverField[] = ['document', 'version', 'status', 'author', 'updated'].map(key => ({ key }));

/**
 * The cover's fields from the repository's settings, already read:
 *
 *   cover:
 *     fields: [document, version, author, { reviewer: 承認 }]
 *
 * An empty list shows none; settings that say nothing give the shipped list.
 */
export function coverFieldsFrom(settings: unknown): readonly CoverField[] {
  const listed = (settings as { cover?: { fields?: unknown } } | null | undefined)?.cover?.fields;
  if (!Array.isArray(listed)) return COVER_FIELDS;
  const out: CoverField[] = [];
  for (const one of listed) {
    if (typeof one === 'string' && one.trim() !== '') out.push({ key: one.trim() });
    else if (one && typeof one === 'object') {
      for (const [key, label] of Object.entries(one as Record<string, unknown>)) {
        out.push(label === null || label === undefined ? { key } : { key, label: String(label) });
      }
    }
  }
  return out;
}

/** A front matter value as the cover writes it: a date as a day, nothing as nothing. */
function asText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return text === '' ? undefined : text;
}

/** The cover's rows, name and value, for the fields the document fills in. */
export function coverRows(
  frontmatter: Readonly<Record<string, unknown>>, fields: readonly CoverField[], locale: Locale = DEFAULT_LOCALE,
): readonly (readonly [string, string])[] {
  const t = MARKDOWN_MESSAGES.in(locale);
  const shipped: Readonly<Record<string, string>> = {
    document: t('markdown.cover.document'), version: t('markdown.cover.version'), status: t('markdown.cover.status'),
    author: t('markdown.cover.author'), updated: t('markdown.cover.updated'),
  };
  const rows: [string, string][] = [];
  for (const { key, label } of fields) {
    const value = asText(frontmatter[key]);
    if (value !== undefined) rows.push([label ?? shipped[key] ?? key, value]);
  }
  return rows;
}
