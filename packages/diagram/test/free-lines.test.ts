// How a free drawing's lines run, and lines made level or plumb by moving shapes.

import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import {
  formatDiagram, layOutDiagram, parseDiagram, renderDiagram, setDrawingRoute, setLineRoute, straightenLines,
} from '../src/index.js';

const lines = (...text: string[]): string => `${text.join('\n')}\n`;

// a と c の間に b が立ちはだかる。
const BLOCKED = lines(
  'free {', '  a [A]', '  b [B]', '  c [C]', '  a --> c', '}', '',
  'layout {', '  a @ (0, 0) 100x40', '  b @ (200, 0) 100x40', '  c @ (400, 0) 100x40', '}',
);

describe('free の線の引き方', () => {
  it('既定は直線', () => {
    const route = layOutDiagram(parseDiagram(BLOCKED)).routes[0]!;
    expect(route.points).toHaveLength(2);
  });

  it('route: avoid で図形を避けて直角に曲がる', () => {
    const text = applyEdit(BLOCKED, setDrawingRoute(parseDiagram(BLOCKED), BLOCKED, 'avoid'));
    expect(text).toContain('  route: avoid');
    const file = parseDiagram(text);
    expect(file.route?.value).toBe('avoid');
    const route = layOutDiagram(file).routes[0]!;
    expect(route.points.length).toBeGreaterThan(2);
    // 曲がり角はすべて直角
    for (let i = 0; i + 1 < route.points.length; i++) {
      const p = route.points[i]!; const q = route.points[i + 1]!;
      expect(p.x === q.x || p.y === q.y).toBe(true);
    }
    // 曲がり角は丸く描く
    expect(renderDiagram(file)).toContain('class="dp-edge-line"');
  });

  it('線ごとに上書きでき、整形しても残る', () => {
    const avoid = applyEdit(BLOCKED, setDrawingRoute(parseDiagram(BLOCKED), BLOCKED, 'avoid'));
    const one = applyEdit(avoid, setLineRoute(parseDiagram(avoid), avoid, 'a', 'c', 'straight'));
    expect(one).toContain('a -> c route: straight');
    const file = parseDiagram(one);
    expect(file.bends.get('a->c')).toMatchObject({ points: [], route: 'straight' });
    expect(layOutDiagram(file).routes[0]!.points).toHaveLength(2);
    const formatted = formatDiagram(one).text;
    expect(formatted).toContain('  route: avoid');
    expect(formatted).toContain('  a -> c route: straight');
    // 図全体を直線に戻すと行は消える
    const back = applyEdit(one, setDrawingRoute(file, one, 'straight'));
    expect(parseDiagram(back).route).toBeUndefined();
  });
});

describe('線を水平・垂直にそろえる', () => {
  const SLANT = lines(
    'free {', '  hub [H]', '  r [R]', '  d [D]', '  far [F]', '  hub --> r', '  hub --> d', '  hub --> far', '}', '',
    'layout {', '  hub @ (0, 0) 100x40', '  r @ (300, 12) 100x40', '  d @ (8, 200) 100x40', '  far @ (300, 300) 100x40', '}',
  );

  it('ほぼ水平・垂直な線だけを、線の多い図形から外へそろえる', () => {
    const file = parseDiagram(SLANT);
    const text = applyEdit(SLANT, straightenLines(file, SLANT, layOutDiagram(file)));
    const after = parseDiagram(text);
    expect(after.layout.get('hub')).toMatchObject({ x: 0, y: 0 });
    expect(after.layout.get('r')).toMatchObject({ x: 300, y: 0 });
    expect(after.layout.get('d')).toMatchObject({ x: 0, y: 200 });
    // 斜め 45° の線はわざと: 動かさない
    expect(after.layout.get('far')).toMatchObject({ x: 300, y: 300 });
  });

  it('1 本だけなら傾きによらずそろえ、ロックした側は動かさない', () => {
    const locked = SLANT.replace('  r @ (300, 12) 100x40', '  r @ (300, 12) 100x40  lock');
    const file = parseDiagram(locked);
    const text = applyEdit(locked, straightenLines(file, locked, layOutDiagram(file), ['hub->r']));
    const after = parseDiagram(text);
    expect(after.layout.get('r')).toMatchObject({ x: 300, y: 12 });
    expect(after.layout.get('hub')).toMatchObject({ x: 0, y: 12 });
  });
});
