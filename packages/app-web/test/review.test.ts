// Comments made in the web viewer: kept, named and written as a new review file.
import { describe, expect, it } from 'vitest';
import { parseReviewFile } from '@docpresenter/markdown';
import { isoNow, readDrafts, relativePath, reviewFileName, reviewFileText, type DraftComment } from '../src/review.js';

const DRAFT: DraftComment = {
  id: 1, precision: 'text', body: '表記を統一してください', tags: ['誤記'], date: '2026-12-16T10:00:00+09:00',
  anchor: { file: 'docs/a.md', start: 10, end: 16, quote: '会員', prefix: 'の', suffix: 'が' },
};

describe('reviewFileName', () => {
  it('is the date and the document', () => {
    expect(reviewFileName('auth-design', new Date(2026, 11, 16), [])).toBe('2026-12-16-auth-design.review.yml');
  });

  it('does not take a name already in reviews/', () => {
    const taken = ['reviews/2026-12-16-auth-design.review.yml', 'reviews/2026-12-16-auth-design-2.review.yml'];
    expect(reviewFileName('auth-design', new Date(2026, 11, 16), taken)).toBe('2026-12-16-auth-design-3.review.yml');
  });

  it('keeps characters a file name cannot hold out', () => {
    expect(reviewFileName('a b:c', new Date(2026, 0, 2), [])).toBe('2026-01-02-a-b-c.review.yml');
  });
});

describe('readDrafts', () => {
  it('reads what was kept, and nothing from damage', () => {
    const store = (value: string | null) => ({ getItem: () => value });
    expect(readDrafts(store(JSON.stringify([DRAFT, { id: 'x' }])), 'k')).toEqual([DRAFT]);
    expect(readDrafts(store('{not json'), 'k')).toEqual([]);
    expect(readDrafts(store(null), 'k')).toEqual([]);
    expect(readDrafts(undefined, 'k')).toEqual([]);
  });
});

describe('relativePath', () => {
  it('writes a path from the root as the document at `from` would', () => {
    expect(relativePath('docs/a.md', 'docs/a/t.table')).toBe('a/t.table');
    expect(relativePath('docs/a.md', 'shared/x.dgm')).toBe('../shared/x.dgm');
    expect(relativePath('README.md', 'shared/x.dgm')).toBe('shared/x.dgm');
    expect(relativePath('docs/deep/a.md', 'docs/x.dgm')).toBe('../x.dgm');
  });
});

describe('reviewFileText', () => {
  it('writes a review file the reader reads back with the same anchors', async () => {
    const text = await reviewFileText([DRAFT, { ...DRAFT, id: 2, body: '二つ目', tags: [] }], {
      round: 'docs/a.md へのレビュー', document: 'docs/a.md', number: 'SD-1', author: '山田',
      commit: 'c'.repeat(40), uncommitted: false,
    });
    const comments = parseReviewFile(text, 'reviews/x.review.yml');
    expect(comments).toHaveLength(2);
    expect(comments[0]).toMatchObject({
      id: 1, file: 'docs/a.md', start: 10, end: 16, quote: '会員', prefix: 'の', suffix: 'が',
      body: '表記を統一してください', status: 'open', author: '山田', tags: ['誤記'], commit: 'c'.repeat(40),
      document: 'docs/a.md', number: 'SD-1',
    });
    expect(comments[1]?.id).toBe(2);
    expect(text).not.toContain('uncommitted');
  });

  it('marks a working folder\'s comments as not on the commit', async () => {
    const text = await reviewFileText([DRAFT], { round: 'r', document: 'docs/a.md', commit: 'c'.repeat(40), uncommitted: true });
    expect(text).toContain('uncommitted: true');
    const none = await reviewFileText([DRAFT], { round: 'r', document: 'docs/a.md', uncommitted: true });
    expect(none).not.toContain('commit:');
  });
});

describe('isoNow', () => {
  it('writes the time with the offset', () => {
    expect(isoNow(new Date(2026, 11, 16, 9, 5, 7))).toMatch(/^2026-12-16T09:05:07[+-]\d{2}:\d{2}$/);
  });
});
