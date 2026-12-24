// A picture file on a drawing: drawn as large as its box, and put there whole.
import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import { addNode, layOutDiagram, parseDiagram, renderDiagram } from '../src/index.js';
import { fitPicture } from '../src/view/bring-picture.js';

const image = (source: string): { x: number; y: number; width: number; height: number } => {
  const svg = renderDiagram(parseDiagram(source));
  const tag = /<image [^>]*>/.exec(svg)![0];
  const of = (name: string): number => Number(new RegExp(` ${name}="([\\d.-]+)"`).exec(tag)![1]);
  return { x: of('x'), y: of('y'), width: of('width'), height: of('height') };
};
const drawing = (label: string, pin: string, icon = 'images/shot.png'): string =>
  `free {\n  a [${label}]\n}\n\nlayout {\n  a @ (0, 0)${pin}\n}\n\nstyle {\n  a { icon: ${icon} }\n}\n`;

describe('画像ファイルを指す図形', () => {
  it('文字が無ければ箱いっぱいに描く', () => {
    expect(image(drawing(' ', ' 400x300'))).toMatchObject({ width: 400, height: 300 });
  });
  it('大きさを決めて文字を付けると、文字の分を除いた広さに描く', () => {
    const { width, height } = image(drawing('画面', ' 400x300'));
    expect(width).toBe(400);
    expect(height).toBeGreaterThan(250);
    expect(height).toBeLessThan(300);
  });
  it('大きさを決めていない、文字のある図形ではアイコンのまま', () => {
    expect(image(drawing('画面', ''))).toMatchObject({ width: 44, height: 44 });
  });
});

describe('画像を図に置く', () => {
  it('free では座標と大きさを 1 行に書く', () => {
    const source = 'free {\n  a [A]\n}\n\nlayout {\n  a @ (0, 0)\n}\n';
    const edit = addNode(parseDiagram(source), source,
      { shape: 'rect', text: '', icon: 'images/shot.png', at: { x: 40, y: 80 }, size: { width: 320, height: 200 } });
    const file = parseDiagram(applyEdit(source, edit));
    expect(file.layout.get('shot1')).toMatchObject({ x: 40, y: 80, width: 320, height: 200 });
    expect(file.style.get('shot1')?.get('icon')).toBe('images/shot.png');
    expect(file.nodes.find(one => one.id === 'shot1')?.text.trim()).toBe('');
  });
  it('flow では大きさだけを書き、場所は自動配置のまま', () => {
    const source = 'flow {\n  a [A]\n}\n';
    const edit = addNode(parseDiagram(source), source,
      { shape: 'rect', text: '', icon: 'images/shot.png', size: { width: 240, height: 180 } });
    const file = parseDiagram(applyEdit(source, edit));
    expect(file.layout.size).toBe(0);
    expect(layOutDiagram(file).boxes.get('shot1')).toMatchObject({ width: 240, height: 180 });
  });
  it('縦横比を保って上限に収め、小さい画像は引き伸ばさない', () => {
    expect(fitPicture({ width: 1920, height: 1080 }, { width: 480, height: 360 })).toEqual({ width: 480, height: 270 });
    expect(fitPicture({ width: 100, height: 40 }, { width: 480, height: 360 })).toEqual({ width: 100, height: 40 });
  });
});
