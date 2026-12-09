// The places the extension leaves unwatched, as the author names them.

import { describe, expect, it } from 'vitest';
import { excludeGlob, globToRegExp, isExcluded } from '../src/watch-exclude.js';

describe('監視しない場所', () => {
  it('フォルダを指すと、その下すべてが対象になる', () => {
    expect(isExcluded('exports/a/b.xlsx', ['exports'])).toBe(true);
    expect(isExcluded('docs/exports/a.xlsx', ['exports'])).toBe(false);
    expect(isExcluded('docs/exports/a.xlsx', ['**/exports'])).toBe(true);
    expect(isExcluded('exports2/a.md', ['exports'])).toBe(false);
  });
  it('グロブが使える', () => {
    expect(isExcluded('data/x/y.xlsx', ['data/**/*.xlsx'])).toBe(true);
    expect(isExcluded('data/x/y.md', ['data/**/*.xlsx'])).toBe(false);
    expect(isExcluded('a/b.tmp', ['**/*.{tmp,bak}'])).toBe(true);
    expect(globToRegExp('a?c').test('abc')).toBe(true);
  });
  it('何も指定しなければ、何も外れない', () => {
    expect(isExcluded('a.md', [])).toBe(false);
  });
  it('findFiles に渡す形にまとまる', () => {
    expect(excludeGlob(['exports'])).toBe('{**/node_modules/**,**/out/**,**/dist/**,**/.git/**,exports,exports/**}');
  });
});
