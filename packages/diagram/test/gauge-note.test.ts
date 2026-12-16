// A gauge (a rectangle filled part of the way), a note on a group, and a
// note's balloon put where it was dragged.

import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import {
  formatDiagram, layOutDiagram, levelBox, levelOf, levelSideOf, noteOffset, parseDiagram, renderDiagram, setNodeStyle,
} from '../src/index.js';

const GAUGE = [
  'free {',
  '  cpu@{ shape: gauge, label: "CPU 60%" }',
  '}',
  '',
  'style {',
  '  cpu { level: 60%, level-from: bottom }',
  '}',
  '',
].join('\n');

describe('gauge', () => {
  it('is read by name, and written back the same way', () => {
    const file = parseDiagram(GAUGE);
    expect(file.nodes[0]).toMatchObject({ id: 'cpu', shape: 'gauge', text: 'CPU 60%' });
    expect(formatDiagram(GAUGE).text).toContain('cpu @{ shape: gauge, label: "CPU 60%" }');
  });

  it('reads how full it is and from which side', () => {
    const style = (written: Record<string, string>) => new Map(Object.entries(written));
    expect(levelOf(style({ level: '60%' }))).toBe(0.6);
    expect(levelOf(style({ level: '60' }))).toBe(0.6);
    expect(levelOf(style({ level: '0.25' }))).toBe(0.25);
    expect(levelOf(style({ level: '150%' }))).toBe(1);
    expect(levelOf(style({ level: 'half' }))).toBeUndefined();
    expect(levelSideOf(style({}))).toBe('left');
    expect(levelSideOf(style({ 'level-from': 'Top' }))).toBe('top');
    expect(levelSideOf(style({ 'level-from': 'up' }))).toBe('left');
  });

  it('fills the part of the box from each of the four sides', () => {
    const box = { x: 0, y: 0, width: 100, height: 50 };
    expect(levelBox(box, 0.6, 'left')).toEqual({ x: 0, y: 0, width: 60, height: 50 });
    expect(levelBox(box, 0.6, 'right')).toEqual({ x: 40, y: 0, width: 60, height: 50 });
    expect(levelBox(box, 0.6, 'top')).toEqual({ x: 0, y: 0, width: 100, height: 30 });
    expect(levelBox(box, 0.6, 'bottom')).toEqual({ x: 0, y: 20, width: 100, height: 30 });
  });

  it('draws the filled part inside the outline, from the side written', () => {
    const svg = renderDiagram(parseDiagram(GAUGE));
    const found = /<rect class="dp-gauge-level" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(svg);
    expect(found).not.toBeNull();
    const box = layOutDiagram(parseDiagram(GAUGE)).boxes.get('cpu')!;
    const [, , y, , height] = found!.map(Number);
    // From the bottom: it ends where the box does, and is 60% of it.
    expect(y! + height!).toBeCloseTo(box.y + box.height - 1, 0);
    expect(height!).toBeCloseTo((box.height - 2) * 0.6, 0);
  });

  it('draws nothing filled when no level is written', () => {
    expect(renderDiagram(parseDiagram(GAUGE.replace('level: 60%, ', '')))).not.toContain('dp-gauge-level');
  });
});

const NOTED = [
  'free {',
  '  api [認証 API]',
  '  db [(DB)]',
  '  group back "バックエンド" { api; db }',
  '}',
  '',
  'style {',
  '  back { note: "別チームの管理" }',
  '  api { note: "JWT を検証する" }',
  '}',
  '',
].join('\n');

describe('notes', () => {
  it('can be on a group, drawn over its frame', () => {
    const laid = layOutDiagram(parseDiagram(NOTED));
    const note = laid.annotations.find(one => one.id === 'back');
    expect(note).toBeDefined();
    expect(renderDiagram(parseDiagram(NOTED))).toContain('data-annotation="back"');
  });

  it('stays where it was dragged, from its shape\'s top-left corner', () => {
    const file = parseDiagram(NOTED);
    const shape = layOutDiagram(file).boxes.get('api')!;
    const edit = setNodeStyle(file, NOTED, 'api', { 'note-at': '-30 70' });
    const moved = applyEdit(NOTED, edit);
    expect(moved).toContain('api { note: "JWT を検証する", note-at: -30 70 }');
    const laid = layOutDiagram(parseDiagram(moved));
    const box = laid.boxes.get('api')!;
    const note = laid.annotations.find(one => one.id === 'api')!.box;
    expect(noteOffset(parseDiagram(moved).style.get('api'))).toEqual({ x: -30, y: 70 });
    expect(note.x - box.x).toBeCloseTo(-30);
    expect(note.y - box.y).toBeCloseTo(70);
    expect(shape.width).toBeCloseTo(box.width);
  });
});
