// A swim: lanes as blocks, every line of a lane a step (a blank line an
// empty one). Lanes are columns, steps are rows; lines are free. Every edit
// changes only the lines it is about, so work done in parallel merges.

import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import {
  addLane, addNode, cellOf, DiagramParseError, duplicateInSwim, formatDiagram, insertRow, insertStepIn, insertSteps, layOutDiagram, removeStepIn, removeSteps, stepsEmpty, moveToCell, parseDiagram,
  removeNodes, removeRow, renameNode, renderDiagram, setNodeText,
} from '../src/index.js';

const SOURCE = [
  'swim 受注処理 {',
  '  lane cust "顧客" {',
  '    order [注文する]',
  '',
  '',
  '',
  '    recv ([受取])',
  '  }',
  '',
  '  lane shop "店舗" {',
  '',
  '    accept [受注]',
  '    check {在庫?}',
  '    ship [発送]',
  '  }',
  '',
  '  lane wh "倉庫" {',
  '',
  '',
  '',
  '    group prep "出荷準備" {',
  '      pick [ピック]',
  '      pack [梱包]',
  '    }',
  '  }',
  '',
  '  order  --> accept',
  '  accept --> check',
  '  check  --> pick  "あり"',
  '  pick   --> pack',
  '  pack   --> ship',
  '  ship   --> recv',
  '  check  --> order "なし"',
  '}',
].join('\n');

const centre = (laid: ReturnType<typeof layOutDiagram>, id: string): { x: number; y: number } => {
  const box = laid.boxes.get(id)!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const steps = (text: string): Record<string, string> => {
  const file = parseDiagram(text);
  return Object.fromEntries(file.nodes.filter(n => n.shape !== 'group').map(n => {
    const at = cellOf(file, n.id);
    return [n.id, at ? `${at.row + 1}@${file.grid!.lanes[at.column]!.id}` : '-'];
  }));
};
/** The lines of `after` not in `before`, and of `before` not in `after`, as a diff counts them. */
function changed(before: string, after: string): { added: string[]; removed: string[] } {
  const a = before.split('\n');
  const b = after.split('\n');
  // Longest common subsequence, for a diff's idea of what changed.
  const m = a.length;
  const n = b.length;
  const table = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) {
    table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  }
  const added: string[] = [];
  const removed: string[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) { i++; j++; } else if (table[i + 1]![j]! >= table[i]![j + 1]!) removed.push(a[i++]!); else added.push(b[j++]!);
  }
  removed.push(...a.slice(i));
  added.push(...b.slice(j));
  return { added, removed };
}

const EXPECTED = { order: '1@cust', recv: '5@cust', accept: '2@shop', check: '3@shop', ship: '4@shop', pick: '4@wh', pack: '4@wh' };

describe('swim: レーンの 1 行が 1 段', () => {
  it('行が段、空行は空の段。同じ段に並べるのはグループ', () => {
    expect(steps(SOURCE)).toEqual(EXPECTED);
    const file = parseDiagram(SOURCE);
    expect(file.nodes.find(n => n.id === 'cust')).toMatchObject({ lane: true, text: '顧客', children: ['order', 'recv'] });
    expect(file.nodes.find(n => n.id === 'prep')).toMatchObject({ shape: 'group', inCell: true, children: ['pick', 'pack'] });
    expect(file.grid?.rows).toHaveLength(5);
  });

  it('コメントは段に数えず、段を番号で書くと読めないと言う', () => {
    const commented = SOURCE.replace('    check {在庫?}', '    # 在庫を見る\n    check {在庫?}');
    expect(steps(commented)).toEqual(EXPECTED);
    expect(() => parseDiagram(SOURCE.replace('    ship [発送]', '    4: ship [発送]'))).toThrow(DiagramParseError);
    expect(() => parseDiagram('swim {\n  lanes {\n    a\n  }\n}')).toThrow(DiagramParseError);
  });

  it('段は上から下、レーンは左から右。グループの中は横並びで、矢印は段を変えない', () => {
    const laid = layOutDiagram(parseDiagram(SOURCE));
    expect(laid.diagnostics).toEqual([]);
    const ys = ['order', 'accept', 'check', 'ship', 'recv'].map(id => centre(laid, id).y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(centre(laid, 'pick').x).toBeLessThan(centre(laid, 'pack').x);
    expect(Math.abs(centre(laid, 'pick').y - centre(laid, 'ship').y)).toBeLessThan(30);
    expect(laid.routes.some(route => route.edge.from === 'check' && route.edge.to === 'order')).toBe(true);
  });

  it('同じ段で間に図形がある線は、図の外を回らず段のすぐ下を通る', () => {
    const laid = layOutDiagram(parseDiagram(SOURCE));
    const route = laid.routes.find(one => one.edge.from === 'pack' && one.edge.to === 'ship')!;
    const lowest = Math.max(...route.points.map(p => p.y));
    const pack = laid.boxes.get('pack')!;
    expect(lowest).toBeGreaterThan(pack.y + pack.height);
    expect(lowest).toBeLessThan(centre(laid, 'recv').y);
    expect(Math.min(...route.points.map(p => p.y))).toBeGreaterThan(centre(laid, 'check').y);
  });

  it('整形しても空行（段）は残り、最後の図形の後ろの空行だけが消える', () => {
    const messy = SOURCE.replace('    accept [受注]', 'accept [受注]').replace('    ship [発送]\n  }', '    ship [発送]\n\n\n  }');
    const result = formatDiagram(messy);
    expect(steps(result.text)).toEqual(EXPECTED);
    expect(result.text).toContain('  lane shop "店舗" {\n\n    accept [受注]\n    check {在庫?}\n    ship [発送]\n  }');
    expect(formatDiagram(result.text).text).toBe(result.text);
  });
});

describe('レーンの編集は、その行だけを変える', () => {
  const file = parseDiagram(SOURCE);

  it('段を挿入すると、届くレーンに空行が 1 行ずつ増えるだけ', () => {
    const inserted = applyEdit(SOURCE, insertRow(file, SOURCE, 1));
    expect(steps(inserted)).toMatchObject({ order: '1@cust', accept: '3@shop', check: '4@shop', pick: '5@wh', recv: '6@cust' });
    const diff = changed(SOURCE, inserted);
    expect(diff.removed).toEqual([]);
    expect(diff.added).toEqual(['', '', '']);
    const back = applyEdit(inserted, removeRow(parseDiagram(inserted), inserted, 1));
    expect(steps(back)).toEqual(EXPECTED);
    expect(() => removeRow(file, SOURCE, 0)).toThrow();
  });

  it('グループの図形をすべて消すと、グループも消えて段が空く', () => {
    const removed = applyEdit(SOURCE, removeNodes(file, SOURCE, ['pick', 'pack']));
    expect(removed).not.toContain('group prep');
    const after = parseDiagram(removed);
    // 4 段目の倉庫レーン（店舗レーンには ship がある）。
    expect(stepsEmpty(after, 3, 1, [2])).toBe(true);
    expect(() => removeSteps(after, removed, 3, 1, [2])).not.toThrow();
  });

  it('中身の無いグループだけの段は空の段として消せる', () => {
    const hollow = SOURCE.replace('      pick [ピック]\n      pack [梱包]\n', '');
    const after = parseDiagram(hollow);
    expect(stepsEmpty(after, 3, 1, [2])).toBe(true);
    const back = applyEdit(hollow, removeSteps(after, hollow, 3, 1, [2]));
    expect(back).not.toContain('group prep');
  });

  it('移すと、元の行が空行に、行き先の空行がその図形になる。ほかの行は変わらない', () => {
    const moved = applyEdit(SOURCE, moveToCell(file, SOURCE, ['check'], { row: 1, column: 0 }));
    expect(steps(moved)).toMatchObject({ check: '2@cust', accept: '2@shop', ship: '4@shop', recv: '5@cust' });
    const diff = changed(SOURCE, moved);
    expect(diff.removed.sort()).toEqual(['', '    check {在庫?}'].sort());
    expect(diff.added.sort()).toEqual(['', '    check {在庫?}'].sort());
    // レーンの最後より下へ
    const below = applyEdit(SOURCE, moveToCell(file, SOURCE, ['accept'], { row: 6, column: 1 }));
    expect(steps(below)).toMatchObject({ accept: '7@shop', check: '3@shop', ship: '4@shop' });
    // グループを動かすと、グループごと動く
    const group = applyEdit(SOURCE, moveToCell(file, SOURCE, ['prep'], { row: 1, column: 2 }));
    expect(steps(group)).toMatchObject({ pick: '2@wh', pack: '2@wh' });
  });

  it('グループの中の図形だけを動かすと、それだけがグループを出る。残りが 1 つならグループは解ける', () => {
    const out = applyEdit(SOURCE, moveToCell(file, SOURCE, ['pick'], { row: 1, column: 2 }));
    expect(steps(out)).toMatchObject({ pick: '2@wh', pack: '4@wh' });
    expect(parseDiagram(out).nodes.some(n => n.id === 'prep')).toBe(false);
    expect(changed(SOURCE, out).removed.sort()).toEqual(['', '    group prep "出荷準備" {', '      pick [ピック]', '      pack [梱包]', '    }'].sort());
    // 3 つのうち 1 つなら、グループは残ってその行だけが消える
    const three = SOURCE.replace('      pack [梱包]\n', '      pack [梱包]\n      label [ラベル]\n');
    const left = applyEdit(three, moveToCell(parseDiagram(three), three, ['pack'], { row: 0, column: 2 }));
    expect(parseDiagram(left).nodes.find(n => n.id === 'prep')?.children).toEqual(['pick', 'label']);
    expect(steps(left)).toMatchObject({ pack: '1@wh', pick: '4@wh' });
    expect(changed(three, left)).toEqual({ removed: expect.arrayContaining(['      pack [梱包]']), added: ['    pack [梱包]'] });
    // 中身を全部選べば、グループごと動く
    const all = applyEdit(SOURCE, moveToCell(file, SOURCE, ['pick', 'pack'], { row: 1, column: 2 }));
    expect(parseDiagram(all).nodes.find(n => n.id === 'prep')?.children).toEqual(['pick', 'pack']);
  });

  it('選んだレーンだけに段を挿入すると、そのレーンに空行が 1 行増えるだけ', () => {
    const one = applyEdit(SOURCE, insertStepIn(file, SOURCE, [{ row: 2, column: 1 }]));
    expect(steps(one)).toMatchObject({ accept: '2@shop', check: '4@shop', ship: '5@shop', order: '1@cust', pick: '4@wh', recv: '5@cust' });
    expect(changed(SOURCE, one)).toEqual({ removed: [], added: [''] });
    const two = applyEdit(SOURCE, insertStepIn(file, SOURCE, [{ row: 1, column: 1 }, { row: 1, column: 2 }]));
    expect(steps(two)).toMatchObject({ accept: '3@shop', pick: '5@wh', order: '1@cust', recv: '5@cust' });
    expect(changed(SOURCE, two).added).toEqual(['', '']);
    // そのレーンでその段より下に何もなければ、挿入するものはない
    expect(() => insertStepIn(file, SOURCE, [{ row: 5, column: 1 }])).toThrow();
  });

  it('選んだ段の数だけまとめて挿入・削除する。レーンを絞ることもでき、図形のある段は削除しない', () => {
    const three = applyEdit(SOURCE, insertSteps(file, SOURCE, 1, 3));
    expect(steps(three)).toMatchObject({ order: '1@cust', accept: '5@shop', pick: '7@wh', recv: '8@cust' });
    expect(changed(SOURCE, three)).toEqual({ removed: [], added: ['', '', '', '', '', '', '', '', ''] });
    const back = applyEdit(three, removeSteps(parseDiagram(three), three, 1, 3));
    expect(back).toBe(SOURCE);
    const lanes = applyEdit(SOURCE, insertSteps(file, SOURCE, 1, 2, [1]));
    expect(steps(lanes)).toMatchObject({ accept: '4@shop', ship: '6@shop', pick: '4@wh', recv: '5@cust' });
    expect(changed(SOURCE, lanes).added).toEqual(['', '']);
    // 1〜3 段目は顧客レーンでは空いているが、店舗レーンには図形がある
    expect(stepsEmpty(file, 1, 3)).toBe(false);
    expect(stepsEmpty(file, 1, 3, [0])).toBe(true);
    expect(() => removeSteps(file, SOURCE, 1, 3)).toThrow();
    expect(steps(applyEdit(SOURCE, removeSteps(file, SOURCE, 1, 3, [0])))).toMatchObject({ recv: '2@cust', accept: '2@shop' });
  });

  it('選んだレーンだけ空いた段を削除すると、そのレーンの空行が 1 行消えるだけ。図形のある段は消さない', () => {
    const one = applyEdit(SOURCE, removeStepIn(file, SOURCE, [{ row: 0, column: 1 }]));
    expect(steps(one)).toMatchObject({ accept: '1@shop', check: '2@shop', order: '1@cust', pick: '4@wh' });
    expect(changed(SOURCE, one)).toEqual({ removed: [''], added: [] });
    const two = applyEdit(SOURCE, removeStepIn(file, SOURCE, [{ row: 1, column: 0 }, { row: 1, column: 2 }]));
    expect(steps(two)).toMatchObject({ recv: '4@cust', pick: '3@wh', accept: '2@shop' });
    expect(() => removeStepIn(file, SOURCE, [{ row: 1, column: 1 }])).toThrow();
  });

  it('図形のある段へ移すと、2 つをグループにまとめる。グループのある段なら、その中へ入れる', () => {
    const paired = applyEdit(SOURCE, moveToCell(file, SOURCE, ['order'], { row: 3, column: 1 }));
    expect(steps(paired)).toMatchObject({ order: '4@shop', ship: '4@shop', check: '3@shop' });
    const made = parseDiagram(paired).nodes.find(n => n.shape === 'group' && n.inCell && n.children.includes('order'))!;
    expect(made.text).toBe('');
    // 移して自動でできたグループは名前がなく、枠を描かない。名前を付ければ描く
    const drawn = renderDiagram(parseDiagram(paired));
    expect(drawn).toContain(`dp-group-bare" data-node="${made.id}"`);
    expect(renderDiagram(file)).not.toContain('dp-group-bare');
    const joined = applyEdit(SOURCE, moveToCell(file, SOURCE, ['ship'], { row: 3, column: 2 }));
    expect(parseDiagram(joined).nodes.find(n => n.id === 'prep')?.children).toEqual(['pick', 'pack', 'ship']);
  });

  it('図形を足す・消すと、空行が図形に、図形が空行になる', () => {
    const added = applyEdit(SOURCE, addNode(file, SOURCE, { shape: 'rect', text: '確認', cell: { row: 2, column: 0 } }));
    expect(steps(added)).toMatchObject({ box1: '3@cust', order: '1@cust', recv: '5@cust' });
    expect(changed(SOURCE, added).added).toEqual(['    box1 [確認]']);
    const removed = applyEdit(SOURCE, removeNodes(file, SOURCE, ['check']));
    expect(steps(removed)).toMatchObject({ accept: '2@shop', ship: '4@shop' });
    expect(changed(SOURCE, removed).added).toEqual(['']);
  });

  it('グループから図形が 1 つになると、その図形がグループの段に残る', () => {
    const member = applyEdit(SOURCE, removeNodes(file, SOURCE, ['pick']));
    expect(parseDiagram(member).nodes.find(n => n.id === 'prep')?.children).toEqual(['pack']);
    const alone = parseDiagram(member);
    const ungrouped = applyEdit(member, removeNodes(alone, member, ['prep']));
    expect(steps(ungrouped)).toMatchObject({ pack: '4@wh' });
    expect(() => removeNodes(file, SOURCE, ['prep'])).toThrow();
  });

  it('文字・名前を直す。レーンを足す。図形のあるレーンは消せない', () => {
    expect(applyEdit(SOURCE, setNodeText(file, 'accept', '受け付け', SOURCE))).toContain('    accept [受け付け]\n');
    expect(applyEdit(SOURCE, setNodeText(file, 'prep', '準備', SOURCE))).toContain('    group prep "準備" {');
    expect(applyEdit(SOURCE, setNodeText(file, 'cust', 'お客様', SOURCE))).toContain('  lane cust "お客様" {');
    const renamed = applyEdit(SOURCE, renameNode(file, SOURCE, 'check', 'stock'));
    expect(renamed).toContain('    stock {在庫?}');
    expect(renamed).toContain('accept --> stock');
    const added = addLane(file, SOURCE, 'レーン {n}');
    const written = applyEdit(SOURCE, added.edit);
    expect(parseDiagram(written).grid?.lanes.map(lane => lane.id)).toEqual(['cust', 'shop', 'wh', 'lane4']);
    expect(() => removeNodes(file, SOURCE, ['wh'])).toThrow();
    const again = parseDiagram(written);
    expect(parseDiagram(applyEdit(written, removeNodes(again, written, ['lane4']))).grid?.lanes).toHaveLength(3);
  });
});

describe('swim の複製（Ctrl+ドラッグ、Ctrl+C / V、Ctrl+D）', () => {
  const file = parseDiagram(SOURCE);
  const copy = (ids: string[], shift?: { row: number; column: number }) => {
    const made = duplicateInSwim(file, SOURCE, { file, source: SOURCE, ids, places: new Map() }, shift);
    const text = applyEdit(SOURCE, made.edit);
    return { text, ids: made.ids };
  };

  it('落とした段・レーンに新しい名前で書かれ、元はそのまま。ほかの行は変わらない', () => {
    const { text, ids } = copy(['check'], { row: -1, column: -1 });
    expect(ids).toEqual(['check1']);
    expect(steps(text)).toMatchObject({ check: '3@shop', check1: '2@cust' });
    const diff = changed(SOURCE, text);
    expect(diff.removed).toEqual(['']);
    expect(diff.added).toEqual(['    check1 {在庫?}']);
  });

  it('図形のある段に落とすと、その段のグループに並ぶ', () => {
    const { text } = copy(['order'], { row: 1, column: 1 });
    expect(steps(text)).toMatchObject({ order1: '2@shop', accept: '2@shop', order: '1@cust' });
  });

  it('レーンの最後より下へ。複数なら段の離れ方を保ち、選んだもの同士の線も写す', () => {
    const { text } = copy(['accept', 'check'], { row: 4, column: 0 });
    expect(steps(text)).toMatchObject({ accept1: '6@shop', check1: '7@shop', accept: '2@shop' });
    expect(text).toContain('  accept1 --> check1');
    expect(text).not.toContain('order  --> accept1');
  });

  it('グループはグループごと写る', () => {
    const { text, ids } = copy(['prep'], { row: 1, column: 0 });
    expect(ids).toEqual(['prep1']);
    const after = parseDiagram(text);
    expect(after.nodes.find(n => n.id === 'prep1')?.children).toEqual(['pick1', 'pack1']);
    expect(steps(text)).toMatchObject({ pick1: '5@wh', pack1: '5@wh', pick: '4@wh' });
    expect(text).toMatch(/\n  pick1 +--> pack1\n/);
  });

  it('貼り付け（ずらしなし）は同じレーンの、空いている次の段へ', () => {
    const { text } = copy(['accept']);
    expect(steps(text)).toMatchObject({ accept1: '5@shop', accept: '2@shop' });
    const order = copy(['order']);
    expect(steps(order.text)).toMatchObject({ order1: '2@cust' });
  });

  it('レーンは写さない', () => {
    expect(() => copy(['cust'])).toThrow();
  });
});
