import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { DARK_EXTRA_STYLE, DRAWN_PALETTE } from '@docpresenter/base';
import { parseDiagram, renderDiagram, withParts } from '../src/index.js';

const draw = (body: string, style = ''): string => renderDiagram(withParts(parseDiagram(
  `use "default"\n\nfree {\n${body}\n}\n\nlayout {\n  one @ (0, 0) 200x34\n}\n${style}`),
() => undefined));
const styleOf = (svg: string): string => /data-node="one"[^>]*style="([^"]*)"/.exec(svg)?.[1]
  ?? /style="([^"]*)"[^>]*data-node="one"/.exec(svg)?.[1] ?? '';

describe('画面部品のダークモード', () => {
  it('部品から来た明るい色には、ダーク画面で使う色が添えられる', () => {
    const style = styleOf(draw('  one textbox: "入力"'));
    expect(style).toContain('--dp-fill:#fbfbfc');
    expect(style).toMatch(/--dp-fill-dark:#[0-9a-f]{6}/);
    expect(style).toMatch(/--dp-line-dark:#[0-9a-f]{6}/);
  });

  it('作者が図形に付けた色はそのまま残す', () => {
    const style = styleOf(draw('  one textbox: "入力"', '\nstyle {\n  one { fill: #fff3c4 }\n}\n'));
    expect(style).toContain('--dp-fill:#fff3c4');
    expect(style).not.toContain('--dp-fill-dark');
  });

  it('濃い面の部品（主ボタン）は色の組を変えない', () => {
    const style = styleOf(draw('  one primary: "保存"'));
    expect(style).not.toContain('-dark:');
  });

  it('部品の絵が属性で塗る色は、どれもダークの規則を持つ', () => {
    const dir = new URL('../src/draw/', import.meta.url);
    const used = new Set<string>();
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.ts')) continue;
      const text = readFileSync(new URL(name, dir), 'utf8');
      // Constants named for a colour and written into an attribute are found by their value.
      for (const found of text.matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]{6})"/g)) used.add(found[1]!.toLowerCase());
      for (const found of text.matchAll(/const (?:TEXT|MARK_COLOUR) = '(#[0-9a-fA-F]{6})'/g)) used.add(found[1]!.toLowerCase());
    }
    // Marks that read on either ground.
    const either = new Set(['#2f6fb5', '#b3261e']);
    const missing = [...used].filter(colour => !either.has(colour) && !DRAWN_PALETTE.includes(colour));
    expect(missing).toEqual([]);
    expect(DARK_EXTRA_STYLE).toContain('[fill="#ffffff" i]');
  });
});
