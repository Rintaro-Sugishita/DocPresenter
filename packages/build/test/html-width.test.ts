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
    expect(html).toContain("root.classList.add('dp-full-width')");
    expect(html).toContain('@media screen { html.dp-full-width body { max-width: none;');
    // The theme's own column is still there for print.
    expect(html).toContain('body { max-width: 48em; margin: 3em auto; }');
  });

  it('用紙の幅を選べば、テーマの段の幅で開く。ボタンで広げられる', async () => {
    const html = (await build(workspace(), { htmlWidth: 'paper' })).artifacts[0]!.text!;
    expect(html).not.toContain("root.classList.add('dp-full-width')");
    expect(html).toContain('class="dp-screen-width"');
  });
});

describe('HTML のライト / ダーク', () => {
  it('ページのボタンで切り替える。ダークの規則は画面だけで、テーマから作る', async () => {
    const html = (await build(workspace())).artifacts[0]!.text!;
    expect(html).toContain('class="dp-screen-scheme"');
    expect(html).toContain('<style>@media screen {');
    // The theme's body is turned dark too, and the ground under it.
    expect(html).toMatch(/html\.dp-dark \{[^}]*background/);
    expect(html).toContain("localStorage.getItem('docpresenter.colorScheme')");
    // Printed, the buttons are not there.
    expect(html).toContain('@media print { .dp-screen-bar { display: none; } }');
  });
});
