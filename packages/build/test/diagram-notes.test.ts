// A drawing's notes in what is written: drawn, with a switch on the page, or
// left out when the build is told to.

import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { build, type Workspace } from '../src/index.js';

const DRAWING = [
  'free {', '  api [API]', '}', '', 'layout {', '  api @ (40, 80) 120x48', '}', '',
  'style {', '  api { note: "JWT を検証する" }', '}',
].join('\n');

const workspace = (output: string): Workspace => {
  const files: Record<string, string> = {
    'docs/a.md': `---\ntitle: T\noutput: ${output}\n---\n\n# A\n\n## 図\n\n@import "a.dgm"\n`,
    'docs/a.dgm': DRAWING,
    'themes/default/theme.css': 'body { color: #000 }',
  };
  return { list: () => Object.keys(files), read: path => files[path], dataUrl: () => undefined };
};

describe('書き出しの注釈', () => {
  it('HTML には吹き出しと、表示・非表示の切り替えが入る', async () => {
    const html = (await build(workspace('[html]'))).artifacts[0]!.text!;
    expect(html).toContain('class="dp-annotation"');
    expect(html).toContain('dp-notes-switch');
  });

  it('外すように言われれば、吹き出しも切り替えも入らない', async () => {
    const html = (await build(workspace('[html]'), { diagramNotes: false })).artifacts[0]!.text!;
    expect(html).not.toContain('class="dp-annotation"');
    expect(html).not.toContain('dp-notes-switch');
    expect(html).not.toContain('<title>JWT');
  });

  it('PowerPoint では吹き出しの図形になる', async () => {
    const slides = async (diagramNotes?: boolean): Promise<string> => {
      const result = await build(workspace('[pptx]'), diagramNotes === undefined ? {} : { diagramNotes });
      const files = unzipSync(result.artifacts[0]!.bytes!);
      return Object.entries(files).filter(([name]) => /ppt\/slides\/slide\d+\.xml$/.test(name)).map(([, data]) => strFromU8(data)).join('');
    };
    expect(await slides()).toContain('prst="wedgeRoundRectCallout"');
    expect(await slides()).toContain('JWT を検証する');
    expect(await slides(false)).not.toContain('wedgeRoundRectCallout');
  });
});
