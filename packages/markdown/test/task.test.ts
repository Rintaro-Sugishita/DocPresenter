import { describe, expect, it } from 'vitest';
import { parseDocument, renderDocument, resolveDocument, toggleTaskLine } from '../src/index.js';

const render = (text: string): string => {
  const doc = parseDocument(text);
  return renderDocument(doc, resolveDocument(doc, 'ja'), { loader: { read: () => undefined } });
};

describe('task lists', () => {
  it('draws a box for `- [ ]` and `- [x]`, with the range of its line', () => {
    const html = render('# 題\n\n- [ ] 未着手\n- [x] 済み\n- ふつう\n');
    expect(html).toContain('<ul class="dp-task-list">');
    expect(html).toMatch(/<li class="dp-task"><span class="dp-task-box" role="checkbox" aria-checked="false" data-checked="false" data-task="\d+,\d+"><\/span>未着手/);
    expect(html).toContain('data-checked="true"');
    expect(html).toContain('<li>ふつう</li>');
    expect(html).not.toContain('[ ]');
  });

  it('points at the line the task is written on', () => {
    const text = '# 題\n\n- [ ] 一\n- [x] 二\n';
    const html = render(text);
    const bytes = Buffer.from(text, 'utf8');
    const spans = [...html.matchAll(/data-task="(\d+),(\d+)"/g)]
      .map(m => bytes.subarray(Number(m[1]), Number(m[2])).toString('utf8'));
    expect(spans).toEqual(['- [ ] 一', '- [x] 二']);
  });

  it('leaves `[ ]` alone outside a list item', () => {
    expect(render('# 題\n\n[ ] ただの文\n')).toContain('[ ] ただの文');
  });

  it('ticks and clears the one character between the brackets', () => {
    expect(toggleTaskLine('- [ ] a')).toBe('- [x] a');
    expect(toggleTaskLine('  1. [X] a')).toBe('  1. [ ] a');
    expect(toggleTaskLine('> - [ ] a')).toBe('> - [x] a');
    expect(toggleTaskLine('- a')).toBeUndefined();
  });
});
