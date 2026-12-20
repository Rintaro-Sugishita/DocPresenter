import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import { parseDiagram, setItems, setNodeStyle, withParts } from '../src/index.js';

const source = 'use "default"\n\nfree {\n  sex radios:"性別" {\n    - 男性 *\n    - 女性\n  }\n}\n\nlayout {\n  sex @ (0, 0) 200x104\n}\n';
const resolved = (text: string) => withParts(parseDiagram(text), () => undefined);

describe('部品を使う図形の見た目を変える', () => {
  it('部品の icon や item は style の行に書き写さない', () => {
    const next = applyEdit(source, setNodeStyle(resolved(source), source, 'sex', { orientation: 'horizontal' }));
    expect(next).toContain('  sex { orientation: horizontal }');
    expect(next).not.toMatch(/icon: ui\/radios|item: 入力/);
    // 部品の見た目は、書き写さなくても効いている
    expect(resolved(next).style.get('sex')?.get('icon')).toBe('ui/radios');
  });

  it('図に書いた値だけを消し、最後の 1 つを消すと行ごと消える', () => {
    const once = applyEdit(source, setNodeStyle(resolved(source), source, 'sex', { orientation: 'horizontal', fill: '#fff3c4' }));
    const twice = applyEdit(once, setNodeStyle(resolved(once), once, 'sex', { orientation: undefined }));
    expect(twice).toContain('  sex { fill: #fff3c4 }');
    const gone = applyEdit(twice, setNodeStyle(resolved(twice), twice, 'sex', { fill: undefined }));
    expect(gone).not.toContain('sex {');
    expect(gone).not.toContain('fill');
  });
});

describe('行を持てる図形', () => {
  it('絵だけをラジオグループにした図形には行を書かず、読めない図にしない', () => {
    const flow = 'flow {\n  a [ここに図形]\n  radios1 [図形]\n}\n\nstyle {\n  radios1 { icon: ui/radios }\n}\n';
    const row = { text: '項目', depth: 0, closed: false, picked: false };
    expect(() => setItems(resolved(flow), flow, 'radios1', [row])).toThrow(/部品として置いた図形/);
  });

  it('部品集にラジオグループがあれば、絵だけの図形は最初の行でその部品に書き換わる', () => {
    const free = 'use "default"\n\nfree {\n  radios1 "性別"\n}\n\nstyle {\n  radios1 { icon: ui/radios }\n}\n';
    const row = { text: '男性', depth: 0, closed: false, picked: false };
    const next = applyEdit(free, setItems(resolved(free), free, 'radios1', [row]));
    expect(next).toContain('  radios1 radios:"性別" {\n    - 男性\n  }');
    expect(resolved(next).partOf.get('radios1')).toBe('radios');
  });

  it('部品として置いたラジオグループには行が書ける', () => {
    const row = { text: '回答しない', depth: 0, closed: false, picked: false };
    const file = resolved(source);
    const items = [...file.nodes.find(node => node.id === 'sex')!.items, row];
    const next = applyEdit(source, setItems(file, source, 'sex', items));
    expect(next).toContain('sex radios:"性別" {\n    - 男性 *\n    - 女性\n    - 回答しない\n  }');
    expect(() => resolved(next)).not.toThrow();
  });
});
