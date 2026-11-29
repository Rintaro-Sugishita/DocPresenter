// A project's icon with a picture for a dark screen, and the icon names offered while typing.

import { describe, expect, it } from 'vitest';
import { completeDiagram, parseDiagram, readIconSet, readThemedIconSet, renderDiagram, withParts } from '../src/index.js';

const SET = [
  '# アイコン',
  'db: assets/db.png',
  'brand:',
  '  light: assets/brand.svg',
  '  dark:  assets/brand-dark.svg   # 暗い画面用',
  'night:',
  '  dark: assets/only-dark.svg',
].join('\n');

describe('ライト・ダーク両対応のアイコン', () => {
  it('名前の下に light: と dark: を書ける。dark だけのものは描けないので外す', () => {
    const icons = readThemedIconSet(SET);
    expect(icons.get('db')).toEqual({ light: 'assets/db.png' });
    expect(icons.get('brand')).toEqual({ light: 'assets/brand.svg', dark: 'assets/brand-dark.svg' });
    expect(icons.has('night')).toBe(false);
    expect(readIconSet(SET).get('brand')).toBe('assets/brand.svg');
  });

  it('図には両方の絵が入り、ダーク用は普段は隠れている', () => {
    const drawing = 'free {\n  b [ブランド]\n}\n\nlayout {\n  b @ (0, 0) 120x80\n}\n\nstyle {\n  b { icon: brand }\n}\n';
    const file = withParts(parseDiagram(drawing), path => (path === '../.docpresenter/icons.yml' ? SET : undefined));
    expect(file.darkIcons?.get('brand')).toBe('../assets/brand-dark.svg');
    const svg = renderDiagram(file);
    expect(svg).toContain('class="dp-part-image dp-part-image-light" href="../assets/brand.svg"');
    expect(svg).toMatch(/class="dp-part-image dp-part-image-dark" href="\.\.\/assets\/brand-dark\.svg"[^>]*style="display: none"/);
  });
});

describe('入力補完', () => {
  it('- を打つと --> が先頭に来て選ばれている', () => {
    const text = 'flow {\n  a [A]\n  b [B]\n  a -\n}\n';
    const found = completeDiagram(text, 3, 5).filter(one => one.kind === 'connector');
    const sorted = [...found].sort((x, y) => (x.sort ?? x.label).localeCompare(y.sort ?? y.label));
    expect(sorted[0]?.label).toBe('-->');
    expect(found.find(one => one.label === '-->')?.preselect).toBe(true);
  });

  it('icon: の値には、このプロジェクトのアイコンが先に出る', () => {
    const text = 'free {\n  a [A]\n}\n\nstyle {\n  a { icon:  }\n}\n';
    const found = completeDiagram(text, 5, 12, { icons: new Map([['main-db', 'assets/db.png']]) });
    const sorted = [...found].sort((x, y) => (x.sort ?? x.label).localeCompare(y.sort ?? y.label));
    expect(sorted[0]?.label).toBe('main-db');
    expect(found.some(one => one.label === 'net/router')).toBe(true);
  });
});
