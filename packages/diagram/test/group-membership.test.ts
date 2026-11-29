// Into a group that is already there, and out of the one that holds a shape.

import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import { parseDiagram } from '@docpresenter/diagram';
import { DiagramEditError, groupsToJoin, joinGroup, leaveGroup } from '../src/index.js';

const SOURCE = [
  'free {',
  '  a [A]',
  '  b [B]',
  '  c [C]',
  '  group outer "外" {',
  '    a',
  '    inner',
  '  }',
  '  group inner "内" {',
  '    b',
  '  }',
  '}',
  '',
  'layout {',
  '  a @ (10, 10)',
  '  b @ (10, 90)',
  '  c @ (200, 10)',
  '}',
].join('\n');

const children = (text: string, id: string): readonly string[] =>
  parseDiagram(text).nodes.find(n => n.id === id)!.children;

describe('既にあるグループに入れる・出す', () => {
  it('入れると名前が増え、位置は動かない', () => {
    const written = applyEdit(SOURCE, joinGroup(parseDiagram(SOURCE), SOURCE, 'inner', ['c']));
    expect(children(written, 'inner')).toEqual(['b', 'c']);
    expect(written).toContain('  group inner "内" {\n    b\n    c\n  }');
    expect(parseDiagram(written).layout.get('c')).toMatchObject({ x: 200, y: 10 });
  });

  it('入れたグループの外のグループからは名前が消える', () => {
    const written = applyEdit(SOURCE, joinGroup(parseDiagram(SOURCE), SOURCE, 'inner', ['a']));
    expect(children(written, 'outer')).toEqual(['inner']);
    expect(children(written, 'inner')).toEqual(['b', 'a']);
  });

  it('出すと 1 つ外のグループへ、外が無ければどのグループにも入らない', () => {
    let written = applyEdit(SOURCE, leaveGroup(parseDiagram(SOURCE), SOURCE, ['b']));
    expect(children(written, 'inner')).toEqual([]);
    expect(children(written, 'outer')).toEqual(['a', 'inner', 'b']);
    written = applyEdit(written, leaveGroup(parseDiagram(written), written, ['b']));
    expect(children(written, 'outer')).toEqual(['a', 'inner']);
  });

  it('自分自身や中身のグループは候補に出ず、入れようとすると断る', () => {
    const file = parseDiagram(SOURCE);
    expect(groupsToJoin(file, ['outer']).map(n => n.id)).toEqual([]);
    expect(groupsToJoin(file, ['c']).map(n => n.id)).toEqual(['outer', 'inner']);
    expect(groupsToJoin(file, ['b']).map(n => n.id)).toEqual(['outer']);
    expect(() => joinGroup(file, SOURCE, 'inner', ['outer'])).toThrow(DiagramEditError);
    expect(() => leaveGroup(file, SOURCE, ['c'])).toThrow(DiagramEditError);
  });
});
