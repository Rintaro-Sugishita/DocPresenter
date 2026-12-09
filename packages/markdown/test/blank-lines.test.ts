// Blank lines past the first are room the author asked for.

import { describe, expect, it } from 'vitest';
import { markdown } from '../src/html/markdown.js';

const gaps = (source: string): number => (markdown.render(source).match(/dp-gap/g) ?? []).length;

describe('重ねた空行', () => {
  it('空行 1 つは余白にならない', () => {
    expect(gaps('a\n\nb\n')).toBe(0);
  });
  it('2 つ目からは 1 つにつき 1 行分の余白になる', () => {
    expect(gaps('a\n\n\nb\n')).toBe(1);
    expect(gaps('a\n\n\n\n\nb\n')).toBe(3);
  });
  it('コードブロックの中の空行は余白にならない', () => {
    expect(gaps('```\na\n\n\n\nb\n```\n')).toBe(0);
  });
  it('先頭や末尾の空行は余白にならない', () => {
    expect(gaps('\n\n\na\n\n\n\n')).toBe(0);
  });
});
