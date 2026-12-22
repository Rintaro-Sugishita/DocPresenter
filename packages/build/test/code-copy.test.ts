import { describe, expect, it } from 'vitest';
import { parseDocument } from '@docpresenter/markdown';
import { prepare, renderPage, type Workspace } from '../src/index.js';

const page = (source: string, screenControls: boolean): string => {
  const workspace: Workspace = { list: () => ['a.md'], read: path => (path === 'a.md' ? source : undefined), dataUrl: () => undefined };
  const prepared = prepare(workspace, { path: 'a.md', document: parseDocument(source), formats: [] });
  return renderPage({ workspace, document: prepared.document, resolved: prepared.resolved, style: '', root: 'a.md', screenControls });
};

describe('出力した HTML のコードのコピーボタン', () => {
  const code = '# 題\n\n```js\nlet a = 1;\n```\n';
  it('コードブロックのある画面用のページにだけ付く', () => {
    expect(page(code, true)).toContain("'dp-code-copy'");
    // PDF に割り付けるページには付けない
    expect(page(code, false)).not.toContain('dp-code-copy');
    expect(page('# 題\n\n本文\n', true)).not.toContain('dp-code-copy');
  });
});
