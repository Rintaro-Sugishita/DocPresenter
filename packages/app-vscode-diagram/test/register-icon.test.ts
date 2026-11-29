// Naming a picture as an icon from the canvas: the name it starts with, what
// is refused, and the line added to the set.

import { describe, expect, it } from 'vitest';
import { iconNameOf, iconNameProblem, withIcon } from '../src/register-icon.js';

describe('画像をアイコンとして登録', () => {
  it('名前はファイル名から作り、使えない文字と使用中の名前は断る', () => {
    expect(iconNameOf('assets/icons/DB Server.png')).toBe('db-server');
    expect(iconNameProblem('', new Set())).toBe('empty');
    expect(iconNameProblem('a b', new Set())).toBe('characters');
    expect(iconNameProblem('db', new Set(['db']))).toBe('taken');
    expect(iconNameProblem('net/db', new Set(['db']))).toBeUndefined();
  });

  it('対応表に 1 行足す。無ければ見出しの注釈付きで作る', () => {
    expect(withIcon('# x\ndb: a.png\n', 'logo', 'assets/logo.svg')).toBe('# x\ndb: a.png\nlogo: assets/logo.svg\n');
    expect(withIcon('db: a.png', 'logo', 'b.svg')).toBe('db: a.png\nlogo: b.svg\n');
    expect(withIcon('db: a.png\r\n', 'logo', 'b.svg')).toBe('db: a.png\r\nlogo: b.svg\r\n');
    expect(withIcon(undefined, 'logo', 'b.svg')).toMatch(/^# .*\nlogo: b\.svg\n$/);
  });
});

describe('フォルダの画像をまとめて登録', () => {
  it('名前はファイル名から。登録済みの画像は外し、重なる名前には -2 を付ける', async () => {
    const { namesFor, withIcons } = await import('../src/register-icon.js');
    const named = namesFor(
      ['icons/net/DB.png', 'icons/db.svg', 'icons/router.svg', 'icons/old.png'],
      new Set(['router']), new Set(['icons/old.png']),
    );
    expect(named).toEqual([['db', 'icons/db.svg'], ['db-2', 'icons/net/DB.png'], ['router-2', 'icons/router.svg']]);
    expect(withIcons('a: x.png\n', named)).toBe('a: x.png\ndb: icons/db.svg\ndb-2: icons/net/DB.png\nrouter-2: icons/router.svg\n');
  });
});
