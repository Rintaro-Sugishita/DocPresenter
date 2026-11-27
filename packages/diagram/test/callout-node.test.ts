// A callout: a balloon of words pointing at a shape.

import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import {
  addCallout, formatDiagram, layOutDiagram, parseDiagram, removeNodes, renderDiagram, setNodeText,
} from '../src/index.js';

const FLOW = 'flow LR {\n  a [受付]\n  b [審査]\n  a --> b\n  callout n1 b "2 営業日以内"\n}\n';

describe('吹き出し', () => {
  it('callout 行は、指す図形を持つ図形として読む', () => {
    const node = parseDiagram(FLOW).nodes.find(one => one.id === 'n1')!;
    expect(node).toMatchObject({ shape: 'callout', target: 'b', text: '2 営業日以内' });
  });

  it('置き場所が無ければ指す図形の右上に置き、配置にも線にも関わらない', () => {
    const laid = layOutDiagram(parseDiagram(FLOW));
    const b = laid.boxes.get('b')!;
    const n1 = laid.boxes.get('n1')!;
    expect(n1.y + n1.height).toBeLessThan(b.y);
    expect(n1.x).toBeGreaterThan(b.x);
    const without = layOutDiagram(parseDiagram(FLOW.replace('  callout n1 b "2 営業日以内"\n', '')));
    expect(without.routes[0]!.points.length).toBe(laid.routes[0]!.points.length);
    expect(renderDiagram(parseDiagram(FLOW))).toContain('dp-shape-callout');
  });

  it('付ける・書き換える・指す図形と一緒に消える', () => {
    const plain = 'free {\n  a [A]\n}\n\nlayout {\n  a @ (0, 0) 100x40\n}\n';
    const added = addCallout(parseDiagram(plain), plain, 'a', '注釈');
    const text = applyEdit(plain, added.edit);
    expect(text).toContain('  callout memo1 a "注釈"');
    const renamed = applyEdit(text, setNodeText(parseDiagram(text), added.id, 'ここは "重要"', text));
    expect(renamed).toContain('callout memo1 a "ここは \\"重要\\""');
    expect(parseDiagram(renamed).nodes.find(one => one.id === added.id)?.text).toBe('ここは "重要"');
    const gone = applyEdit(renamed, removeNodes(parseDiagram(renamed), renamed, ['a']));
    expect(gone).not.toContain('callout');
  });

  it('整形しても callout 行のまま', () => {
    expect(formatDiagram(FLOW).text).toContain('  callout n1 b "2 営業日以内"');
  });
});
