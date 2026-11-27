// Locking a shape in place, and putting it in front of or behind the others.

import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import {
  DiagramEditError, formatDiagram, layOutDiagram, parseDiagram, pinNode, restack, setLocked,
} from '../src/index.js';

const FREE = [
  'free {',
  '  back [背景]',
  '  a    [A]',
  '  b    [B]',
  '}',
  '',
  'layout {',
  '  back @ (0, 0) 400x300  z:-1',
  '  a    @ (20, 20) 100x40',
  '  b    @ (200, 20) 100x40',
  '}',
  '',
].join('\n');

describe('位置とサイズのロック', () => {
  it('配置の行の末尾に lock と書き、読み戻せる', () => {
    const locked = applyEdit(FREE, setLocked(parseDiagram(FREE), FREE, ['back'], true));
    expect(locked).toContain('  back @ (0, 0) 400x300  z:-1  lock');
    expect(parseDiagram(locked).layout.get('back')?.locked).toBe(true);
    expect(parseDiagram(locked).layout.get('a')?.locked).toBeUndefined();
    const unlocked = applyEdit(locked, setLocked(parseDiagram(locked), locked, ['back'], false));
    expect(unlocked).toBe(FREE);
  });

  it('動かしてもロックは外れない', () => {
    const locked = applyEdit(FREE, setLocked(parseDiagram(FREE), FREE, ['a'], true));
    const moved = applyEdit(locked, pinNode(parseDiagram(locked), locked, 'a', { x: 40, y: 40 }));
    expect(parseDiagram(moved).layout.get('a')).toMatchObject({ x: 40, y: 40, locked: true });
  });

  it('整形してもロックは残る', () => {
    const locked = applyEdit(FREE, setLocked(parseDiagram(FREE), FREE, ['b'], true));
    expect(formatDiagram(locked).text).toContain('lock');
    expect(parseDiagram(formatDiagram(locked).text).layout.get('b')?.locked).toBe(true);
  });

  it('位置の無い図形はロックできない', () => {
    const flow = 'flow {\n  a [A]\n}\n';
    expect(() => setLocked(parseDiagram(flow), flow, ['a'], true)).toThrow(DiagramEditError);
  });
});

describe('重なり順', () => {
  const depths = (source: string) => new Map([...layOutDiagram(parseDiagram(source)).boxes].map(([id, box]) => [id, box.z]));

  it('最前面へは一番手前の図形より 1 つ手前に', () => {
    const front = applyEdit(FREE, restack(parseDiagram(FREE), FREE, ['back'], 'front', depths(FREE)));
    expect(parseDiagram(front).layout.get('back')?.z).toBe(1);
  });

  it('最背面へは一番奥の図形より奥に、選んだ同士の順は保つ', () => {
    const back = applyEdit(FREE, restack(parseDiagram(FREE), FREE, ['a', 'b'], 'back', depths(FREE)));
    const file = parseDiagram(back);
    expect(file.layout.get('a')?.z).toBe(-3);
    expect(file.layout.get('b')?.z).toBe(-2);
  });
});
