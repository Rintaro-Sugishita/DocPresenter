import { applyEdit } from '@docpresenter/base';
import { afterEach, describe, expect, it } from 'vitest';
import {
  colourOf, coloursIn, CONNECTORS, connectorOf, equalSpacing, fixedOf, hsvOf, layOutDiagram, normalColour,
  parseDiagram, recentColours, rememberColour, setConnector, useRecentColours,
} from '../src/index.js';

const box = (x: number, y: number, width = 100, height = 40) => ({ x, y, width, height });

describe('等間隔のガイド', () => {
  it('左右の図形のちょうど中央で止まる', () => {
    const found = equalSpacing(box(203, 0), [box(0, 0), box(400, 0)], 'x', 5);
    expect(found?.start).toBe(200);
    expect(found?.gaps).toEqual([{ from: 100, to: 200 }, { from: 300, to: 400 }]);
  });

  it('既にある間隔と同じ間隔で止まる（右側・左側）', () => {
    const others = [box(0, 0), box(130, 0)];
    expect(equalSpacing(box(262, 5), others, 'x', 5)?.start).toBe(260);
    expect(equalSpacing(box(-133, 5), others, 'x', 5)?.start).toBe(-130);
    expect(equalSpacing(box(262, 5), others, 'x', 5)?.gaps).toEqual([{ from: 100, to: 130 }, { from: 230, to: 260 }]);
  });

  it('縦にも同じように効く', () => {
    expect(equalSpacing(box(0, 118), [box(0, 0), box(0, 60)], 'y', 5)?.start).toBe(120);
  });

  it('離れていれば何もしない。別の行の図形は数えない', () => {
    expect(equalSpacing(box(280, 0), [box(0, 0), box(130, 0)], 'x', 5)).toBeUndefined();
    expect(equalSpacing(box(260, 200), [box(0, 0), box(130, 0)], 'x', 5)).toBeUndefined();
  });

  it('自分を囲む枠と、隣の図形の中身は間隔に数えない', () => {
    const others = [box(-50, -50, 600, 200), box(0, 0), box(10, 10, 20, 20), box(400, 0)];
    expect(equalSpacing(box(202, 0), others, 'x', 5)?.gaps).toEqual([{ from: 100, to: 200 }, { from: 300, to: 400 }]);
  });
});

describe('線の種類の変更', () => {
  const text = 'flow {\n  a [A]\n  b [B]\n  a   -->  b  "はい" ~\n}\n';

  it('接続の記号だけを書き換え、文字・空白・末尾の ~ は残す', () => {
    const file = parseDiagram(text);
    for (const connector of CONNECTORS.filter(one => one !== '-->')) {
      const after = applyEdit(text, setConnector(file, text, 'a', 'b', connector));
      expect(after).toBe(text.replace('-->', connector));
      expect(connectorOf(parseDiagram(after).edges[0]!)).toBe(connector);
    }
  });

  it('同じ種類は変更なし、線が無ければエラー', () => {
    const file = parseDiagram(text);
    expect(() => setConnector(file, text, 'a', 'b', '-->')).toThrow();
    expect(() => setConnector(file, text, 'b', 'a', '--')).toThrow();
  });

  it('日本語の id でも正しい場所を書き換える', () => {
    const source = 'flow {\n  受付 [受付]\n  審査 [審査]\n  受付 -.-> 審査\n}\n';
    expect(applyEdit(source, setConnector(parseDiagram(source), source, '受付', '審査', '<-->'))).toContain('受付 <--> 審査');
  });
});

describe('固定されている図形', () => {
  it('位置・サイズ・ロックを見分ける', () => {
    const file = parseDiagram('flow {\n  a [A]\n  b [B]\n  c [C]\n  d [D]\n}\nlayout {\n  a @ (10, 20)\n  b @ (10, 90) 120x50\n  c @ (10, 160) lock\n}\n');
    expect(fixedOf(file, 'a')).toEqual({ place: true, size: false, locked: false });
    expect(fixedOf(file, 'b')).toEqual({ place: true, size: true, locked: false });
    expect(fixedOf(file, 'c')).toMatchObject({ place: true, locked: true });
    expect(fixedOf(file, 'd')).toBeUndefined();
  });
});

describe('色', () => {
  afterEach(() => useRecentColours([], () => undefined));

  it('HEX をそろえ、読めないものは undefined', () => {
    expect(normalColour('ABC')).toBe('#aabbcc');
    expect(normalColour('#1F5fa8')).toBe('#1f5fa8');
    expect(normalColour('red')).toBeUndefined();
    expect(normalColour('#12345')).toBeUndefined();
  });

  it('HSV にして戻しても同じ色になる', () => {
    for (const colour of ['#000000', '#ffffff', '#1f5fa8', '#b3261e', '#2e7d32', '#808080', '#ff00ff', '#fff8e1']) {
      expect(colourOf(hsvOf(colour))).toBe(colour);
    }
  });

  it('図で使われている色を、多い順に挙げる', () => {
    const source = 'free {\n  a [A]\n  b [{color=#00AA00}緑{/color}]\n  c [C]\n}\nstyle {\n  a { fill: #FF0000; line: #123456 }\n  c { fill: #f00 }\n}\n';
    expect(coloursIn(parseDiagram(source), source)).toEqual(expect.arrayContaining(['#ff0000', '#123456']));
    expect(coloursIn(parseDiagram(source), source)[0]).toBe('#ff0000');
  });

  it('最近使った色は新しい順で重複なし。変わるたびに保存先へ伝える', () => {
    const kept: (readonly string[])[] = [];
    useRecentColours(['#111111', 'こわれた値', 3], colours => kept.push(colours));
    rememberColour('#222222');
    rememberColour('#111111');
    rememberColour('#111111');
    expect(recentColours()).toEqual(['#111111', '#222222']);
    expect(kept).toHaveLength(2);
    for (let i = 0; i < 20; i++) rememberColour(`#0000${String(i + 10)}`);
    expect(recentColours()).toHaveLength(12);
  });
});

describe('フローで曲がらなくてよい線は曲げない', () => {
  const corners = (source: string): Record<string, number> => Object.fromEntries(
    layOutDiagram(parseDiagram(source)).routes.map(one => [`${one.edge.from}->${one.edge.to}`, one.points.length - 2]));

  for (const direction of ['', ' LR', ' BT', ' RL']) {
    it(`隣に別の図形があっても、1 対 1 でつながる図形は真っすぐ並ぶ${direction}`, () => {
      const found = corners(`flow${direction} {\n  a [A]\n  b [B]\n  x [とても長い名前の処理をここに置く]\n  c [C]\n  d [D]\n  a --> b\n  a --> x\n  b --> c\n  c --> d\n}`);
      expect(found['b->c']).toBe(0);
      expect(found['c->d']).toBe(0);
    });
  }

  it('同じ辺から別の線が出ていても、真下への線は真ん中から出る', () => {
    const found = corners('flow {\n  a {判定}\n  b [承認]\n  c [発注]\n  a --> b "はい"\n  a --> c "いいえ"\n  b --> c\n}');
    expect(found['a->b']).toBe(0);
    expect(found['b->c']).toBe(0);
  });

  it('図形どうしは重ならず、段の間隔も保つ', () => {
    const laid = layOutDiagram(parseDiagram('flow {\n  a [A]\n  b [B]\n  c [C]\n  d [D]\n  e [E]\n  f [F]\n  a --> c\n  a --> d\n  b --> d\n  b --> e\n  c --> f\n  d --> f\n  e --> f\n}'));
    const boxes = [...laid.boxes.values()];
    boxes.forEach((p, i) => boxes.slice(i + 1).forEach(q => {
      expect(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y).toBe(true);
    }));
  });
});
