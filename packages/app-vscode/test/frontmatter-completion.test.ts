// The front matter's keys offered as they are written: those the document does
// not have yet, and after a key, the values it takes.

import { describe, expect, it } from 'vitest';
import { registerMarkdownEditing } from '../src/markdown-editing.js';
import { TextDocument, Uri, completions, give } from './fake-vscode.js';

registerMarkdownEditing();
const provider = completions.at(-1)!.provider;

/** What is offered with the cursor at `|`. */
async function offered(text: string): Promise<{ label: string; insertText?: unknown }[] | undefined> {
  const at = text.indexOf('|');
  const document = new TextDocument(Uri.file('/w/docs/a.md'), text.replace('|', ''));
  return (await provider.provideCompletionItems(document, document.positionAt(at))) as never;
}

describe('frontmatter の入力補完', () => {
  it('行頭ではキーを出し、文書にすでにあるキーは出さない', async () => {
    give({});
    const items = (await offered('---\ndocument: SD-001\ntitle: T\n|\npaper: A4\n---\n\n# T\n'))!;
    const labels = items.map(one => one.label);
    expect(labels).toEqual(['version', 'status', 'author', 'updated', 'date', 'theme', 'output', 'contents', 'figures', 'kind']);
    expect(items[0]!.insertText).toBe('version: ');
  });

  it('書きかけのキーの行では、その行のキーは「ある」に数えない', async () => {
    give({});
    const labels = (await offered('---\ntitle: T\ncon|\n---\n'))!.map(one => one.label);
    expect(labels).toContain('contents');
    expect(labels).not.toContain('title');
  });

  it('表紙に載せる項目（settings.yml）もキーとして出す', async () => {
    give({ '.docpresenter/settings.yml': 'cover:\n  fields: [document, version, { reviewer: 承認者 }]\n' });
    const labels = (await offered('---\n|\n---\n'))!.map(one => one.label);
    expect(labels.at(-1)).toBe('reviewer');
  });

  it('キーのあとでは値を出す（目次・形式・テーマ）', async () => {
    give({ '.docpresenter/themes/default/theme.css': '', '.docpresenter/themes/corp/theme.css': '' });
    expect((await offered('---\ncontents: |\n---\n'))!.map(one => one.label)).toEqual(['true', 'false']);
    expect((await offered('---\noutput: |\n---\n'))!.map(one => one.label)[0]).toBe('[html, pdf]');
    expect((await offered('---\ntheme: |\n---\n'))!.map(one => one.label)).toEqual(['corp', 'default']);
    expect((await offered('---\npaper: A|\n---\n'))!.map(one => one.label)).toContain('A4 landscape');
  });

  it('frontmatter の外や、閉じたあとでは出さない', async () => {
    give({});
    expect(await offered('---\ntitle: T\n---\n\n|\n')).toBeUndefined();
    expect(await offered('# T\n\n|\n')).toBeUndefined();
  });
});
