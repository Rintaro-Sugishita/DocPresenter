// A document whose author left room between paragraphs shows it in the page.

import { describe, expect, it } from 'vitest';
import { build, type Workspace } from '../src/index.js';

const NL = String.fromCharCode(10);

describe('重ねた空行は、出力の余白になる', () => {
  it('段落のあいだの空行が 3 つなら、余白は 2 つ', async () => {
    const files: Record<string, string> = {
      'docs/a.md': ['---', 'title: T', 'output: [html]', '---', '', '# 概要', '', 'あ', '', '', '', 'い', ''].join(NL),
      'themes/default/theme.css': 'body { color: #000 }',
    };
    const workspace: Workspace = { list: () => Object.keys(files), read: path => files[path], dataUrl: () => undefined };
    const page = (await build(workspace)).artifacts[0]!.text!;
    expect(page.match(/class="dp-gap"/g)?.length).toBe(2);
  });
});
