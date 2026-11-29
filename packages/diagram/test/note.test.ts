// A note: words about a shape in a balloon beside it, written in its style.

import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import {
  formatDiagram, hasNotes, layOutDiagram, noteOf, noteValue, parseDiagram, renderDiagram, setNodeStyle, withoutNotes,
} from '../src/index.js';

const SOURCE = [
  'free {',
  '  api [API]',
  '  db  [(DB)]',
  '  api --> db',
  '}',
  '',
  'layout {',
  '  api @ (40, 80) 120x48',
  '  db  @ (240, 80) 120x48',
  '}',
  '',
  'style {',
  '  api { fill: tint-1, note: "JWT を検証する, 失敗は {401}" }',
  '}',
].join('\n');

describe('注釈', () => {
  it('style の note: に、カンマや波かっこを含む文を書ける', () => {
    const file = parseDiagram(SOURCE);
    expect(noteOf(file.style.get('api'))).toBe('JWT を検証する, 失敗は {401}');
    expect(file.style.get('api')?.get('fill')).toBe('tint-1');
    expect(hasNotes(file)).toBe(true);
  });

  it('図形ではない: 図形も線も増えず、吹き出しが図形の右上に出る', () => {
    const file = parseDiagram(SOURCE);
    expect(file.nodes.map(n => n.id)).toEqual(['api', 'db']);
    const laid = layOutDiagram(file);
    const [note] = laid.annotations;
    const api = laid.boxes.get('api')!;
    expect(note?.id).toBe('api');
    expect(note!.box.y + note!.box.height).toBeLessThan(api.y);
    expect(note!.box.x).toBeGreaterThan(api.x);
  });

  it('吹き出しを描き、図形にはツールチップとして同じ文を持たせる', () => {
    const svg = renderDiagram(parseDiagram(SOURCE));
    expect(svg).toContain('class="dp-annotation" data-annotation="api"');
    expect(svg).toMatch(/data-node="api"[^>]*><title>JWT を検証する, 失敗は \{401\}<\/title>/);
  });

  it('書き出しで外すと、注釈の無い図になる', () => {
    const plain = withoutNotes(parseDiagram(SOURCE));
    expect(hasNotes(plain)).toBe(false);
    expect(renderDiagram(plain)).not.toContain('dp-annotation');
    expect(plain.style.get('api')?.get('fill')).toBe('tint-1');
  });

  it('キャンバスからの書き込みは引用符で囲み、整形しても変わらない', () => {
    const file = parseDiagram(SOURCE);
    const written = applyEdit(SOURCE, setNodeStyle(file, SOURCE, 'db', { note: noteValue('バックアップは "毎晩"') }));
    expect(written).toContain('db { note: "バックアップは \\"毎晩\\"" }');
    expect(noteOf(parseDiagram(written).style.get('db'))).toBe('バックアップは "毎晩"');
    const formatted = formatDiagram(written).text;
    expect(noteOf(parseDiagram(formatted).style.get('api'))).toBe('JWT を検証する, 失敗は {401}');
    expect(noteOf(parseDiagram(formatted).style.get('db'))).toBe('バックアップは "毎晩"');
  });

  it('非表示の図形の注釈は描かない', () => {
    const hidden = SOURCE.replace('fill: tint-1,', 'visible: false,');
    expect(renderDiagram(parseDiagram(hidden))).not.toContain('dp-annotation');
  });
});
