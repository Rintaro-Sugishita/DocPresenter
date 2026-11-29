// A project's own icons, named once in .docpresenter/icons.yml.

import { describe, expect, it } from 'vitest';
import { iconPicture, iconSetFor, parseDiagram, readIconSet, renderDiagram, withParts } from '../src/index.js';

const SET = [
  '# 名前: 画像（リポジトリのルートから）',
  'main-db: assets/icons/db.png',
  'logo: "assets/logo.svg"   # 会社のロゴ',
  'aws/ec2: ./assets/aws/ec2.svg',
  'broken: assets/readme.txt',
  'no colon here',
].join('\n');

describe('アイコンの対応表', () => {
  it('名前と画像のパスを読む。画像でないものや読めない行は飛ばす', () => {
    expect([...readIconSet(SET)]).toEqual([
      ['main-db', 'assets/icons/db.png'],
      ['logo', 'assets/logo.svg'],
      ['aws/ec2', 'assets/aws/ec2.svg'],
    ]);
  });

  it('図の場所から上へ探し、図から見たパスにする', () => {
    const files: Record<string, string> = { '../../.docpresenter/icons.yml': SET };
    const icons = iconSetFor(path => files[path]);
    expect(icons?.get('main-db')).toBe('../../assets/icons/db.png');
    expect(iconSetFor(() => undefined)).toBeUndefined();
  });

  it('icon: に名前を書けば、その画像で描く', () => {
    const source = 'free {\n  db [会員 DB]\n  r [ルータ]\n}\n\nlayout {\n  db @ (0, 0) 100x90\n  r @ (200, 0) 100x90\n}\n\nstyle {\n  db { icon: main-db }\n  r { icon: net/router }\n}\n';
    const files: Record<string, string> = { '../.docpresenter/icons.yml': SET };
    const file = withParts(parseDiagram(source), path => files[path]);
    expect(iconPicture(file, 'main-db')).toBe('../assets/icons/db.png');
    expect(iconPicture(file, 'net/router')).toBeUndefined();
    const svg = renderDiagram(file, path => `url:${path}`);
    expect(svg).toContain('href="url:../assets/icons/db.png"');
    // 同梱の絵はそのまま
    expect(svg).toContain('dp-part-art');
    // 対応表が無ければ、知らない名前として ? で描く
    expect(renderDiagram(withParts(parseDiagram(source), () => undefined))).toContain('dp-missing-part');
  });
});
