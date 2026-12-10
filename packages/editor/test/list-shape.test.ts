// Where list lines stand in the text box: their level and the marker that hangs.

import { describe, expect, it } from 'vitest';
import { listShape } from '../src/view/markdown-box.js';

const shape = (text: string) => listShape(text.split('\n').map(line => ({ kind: undefined, text: line })));

describe('箇条書きの行の形', () => {
  it('項目の深さと、ぶら下げる印の長さ', () => {
    expect(shape('段落\n- 一\n  - 入れ子\n- 二')).toEqual([
      { level: 0, item: false, prefix: 0 },
      { level: 1, item: true, prefix: 2 },
      { level: 2, item: true, prefix: 4 },
      { level: 1, item: true, prefix: 2 },
    ]);
  });
  it('番号付きと、チェックボックス', () => {
    expect(shape('1. 一\n10. 十\n- [ ] 未')).toEqual([
      { level: 1, item: true, prefix: 3 },
      { level: 1, item: true, prefix: 4 },
      { level: 1, item: true, prefix: 6 },
    ]);
  });
  it('項目の下の字下げした行は項目に属し、空行のあとの字下げのない段落は外れる', () => {
    expect(shape('- 一\n  続き\n\n- 二\n\n段落').map(one => one.level)).toEqual([1, 1, 1, 1, 1, 0]);
  });
  it('見出しやコードの行は箇条書きにしない', () => {
    expect(listShape([{ kind: 'code-block', text: '- x' }, { kind: 'h2', text: '## - x' }]).map(one => one.level)).toEqual([0, 0]);
  });
});
