// How wide a page written as HTML is on screen: the browser window's width
// unless told otherwise, the theme's paper when told. Printing is the paper's.

import { describe, expect, it } from 'vitest';
import { build, type Workspace } from '../src/index.js';

const workspace = (): Workspace => {
  const files: Record<string, string> = {
    'docs/a.md': '---\ntitle: T\noutput: [html]\n---\n\n# A\n\n本文\n',
    'themes/default/theme.css': 'body { max-width: 48em; margin: 3em auto; }',
  };
  return { list: () => Object.keys(files), read: path => files[path], dataUrl: () => undefined };
};

describe('HTML の幅', () => {
  it('既定ではブラウザの幅いっぱいに広がる。画面だけで、印刷は用紙どおり', async () => {
    const html = (await build(workspace())).artifacts[0]!.text!;
    expect(html).toContain('@media screen { body { max-width: none;');
    // The theme's own column is still there for print.
    expect(html).toContain('body { max-width: 48em; margin: 3em auto; }');
  });

  it('用紙の幅を選べば、テーマの段の幅のまま', async () => {
    const html = (await build(workspace(), { htmlWidth: 'paper' })).artifacts[0]!.text!;
    expect(html).not.toContain('max-width: none');
  });
});
