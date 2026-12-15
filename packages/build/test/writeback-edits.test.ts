// Reading back the edits that change what a drawing holds: lines reconnected,
// drawn and taken away, shapes added and deleted, notes retyped. Each is made
// in the slide's XML, the way PowerPoint saves it.

import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { build, writeBack, type Workspace } from '../src/index.js';

const workspace = (files: Record<string, string>): Workspace => ({
  list: () => Object.keys(files),
  read: path => files[path],
  dataUrl: () => undefined,
});

const FLOW = 'flow {\n  a [受付]\n  b [確定]\n  c [取消]\n  a --> b "在庫引き当て"\n  b --> c\n}\n';

function filesWith(dgm: string, extra: Record<string, string> = {}): Workspace {
  return workspace({
    'docs/a.md': '---\ntitle: T\noutput: [pptx]\n---\n\n# A\n\n@import "flow.dgm" {#fig-flow}\n',
    'docs/flow.dgm': dgm,
    'themes/default/theme.css': 'body { color: #000 }\n',
    ...extra,
  });
}

async function deckOf(files: Workspace): Promise<Uint8Array> {
  return (await build(files)).artifacts.find(a => a.format === 'pptx')!.bytes!;
}

/** The deck with its drawing's slide rewritten by `change`. */
function withSlide(pptx: Uint8Array, change: (xml: string) => string): Uint8Array {
  const parts = unzipSync(pptx);
  const name = Object.keys(parts).find(one =>
    /^ppt\/slides\/slide\d+\.xml$/.test(one) && strFromU8(parts[one]!).includes('flow.dgm'))!;
  const xml = strFromU8(parts[name]!);
  const next = change(xml);
  expect(next).not.toBe(xml);
  parts[name] = strToU8(next);
  return zipSync(parts);
}

/** A shape's number on the slide, by its name. */
const numberOf = (xml: string, name: string): string =>
  new RegExp(`<p:cNvPr id="(\\d+)" name="${name.replace(/>/g, '&gt;')}"`).exec(xml)![1]!;

/** The element (shape or connector) of that name, whole. */
function elementOf(xml: string, name: string): string {
  const escaped = name.replace(/>/g, '&gt;');
  for (const [found] of xml.matchAll(/<p:(sp|cxnSp)>[\s\S]*?<\/p:\1>/g)) {
    if (found.includes(`name="${escaped}"`)) return found;
  }
  throw new Error(`no ${name}`);
}

const back = (files: Workspace, deck: Uint8Array) => {
  const result = writeBack(deck, files);
  return { ...result, flow: result.files.find(file => file.path === 'docs/flow.dgm')! };
};

describe('線', () => {
  it('線は線の名前で書き出され、触っていないデッキを読み戻しても何も変わらない', async () => {
    const files = filesWith(FLOW);
    const deck = await deckOf(files);
    const parts = unzipSync(deck);
    const slide = Object.values(parts).map(strFromU8).find(xml => xml.includes('flow.dgm'))!;
    expect(slide).toContain('name="line a-&gt;b"');
    expect(slide).toContain('name="line b-&gt;c"');
    const result = back(files, deck);
    expect(result.flow.text).toBe(FLOW);
    expect(result.diagnostics).toEqual([]);
  });

  it('線の端を別の図形に付け替えると、その線の行がつなぎ替わる（ラベルは残る）', async () => {
    const files = filesWith(FLOW);
    const deck = withSlide(await deckOf(files), xml => {
      const line = elementOf(xml, 'line a->b');
      return xml.replace(line, line.replace(/<a:endCxn id="\d+"/, `<a:endCxn id="${numberOf(xml, 'c')}"`));
    });
    const result = back(files, deck);
    expect(result.flow.text).toContain('a --> c "在庫引き当て"');
    expect(result.flow.text).not.toContain('a --> b');
    expect(result.flow.changes).toEqual(['線 a → b の接続先を a → c に変更']);
  });

  it('線を消すと線の行が消え、ラベルの箱を消すとラベルが消える', async () => {
    const files = filesWith(FLOW);
    const removed = withSlide(await deckOf(files), xml => xml.replace(elementOf(xml, 'line b->c'), ''));
    const one = back(files, removed);
    expect(one.flow.text).toBe(FLOW.replace('  b --> c\n', ''));
    expect(one.flow.changes).toEqual(['b → c の線を削除']);

    const unlabelled = withSlide(await deckOf(files), xml => xml.replace(elementOf(xml, 'edge a->b'), ''));
    expect(back(files, unlabelled).flow.text).toContain('  a --> b\n');
  });

  it('PowerPoint で両端を図形に付けて引いた線は線になる。端が浮いた線は読み戻せないと言う', async () => {
    const files = filesWith(FLOW);
    const drawn = (xml: string, ends: string): string => xml.replace('</p:spTree>',
      `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="900" name="直線矢印コネクタ 899"/><p:cNvCxnSpPr>${ends}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>`
      + '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom>'
      + '<a:ln><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp></p:spTree>');
    const joined = withSlide(await deckOf(files), xml =>
      drawn(xml, `<a:stCxn id="${numberOf(xml, 'c')}" idx="0"/><a:endCxn id="${numberOf(xml, 'a')}" idx="2"/>`));
    const result = back(files, joined);
    expect(result.flow.text).toContain('  c --> a\n');
    expect(result.flow.changes).toEqual(['c → a の線を追加']);

    const loose = withSlide(await deckOf(files), xml => drawn(xml, `<a:stCxn id="${numberOf(xml, 'c')}" idx="0"/>`));
    const hanging = back(files, loose);
    expect(hanging.flow.text).toBe(FLOW);
    expect(hanging.diagnostics.map(one => one.message)).toEqual([
      'PowerPoint で引かれた線「直線矢印コネクタ 899」は、両端が図形に接続されていないため取り込めません（両端を図形の接続点に接続してください）',
    ]);
  });
});

describe('図形の追加・削除', () => {
  it('図形を消すと、その図形とつながる線が消える', async () => {
    const files = filesWith(FLOW);
    const deck = withSlide(await deckOf(files), xml => xml.replace(elementOf(xml, 'c'), ''));
    const result = back(files, deck);
    expect(result.flow.text).not.toMatch(/^\s*c \[/m);
    expect(result.flow.text).not.toContain('b --> c');
    expect(result.flow.changes).toEqual(['c を削除']);
  });

  it('図形がすべて消えたスライドからは、何も削除しない', async () => {
    const files = filesWith(FLOW);
    const deck = withSlide(await deckOf(files), xml =>
      ['a', 'b', 'c'].reduce((now, id) => now.replace(elementOf(now, id), ''), xml));
    const result = back(files, deck);
    expect(result.flow.text).toBe(FLOW);
    expect(result.diagnostics.map(one => one.message)).toEqual([
      'スライドから図の図形がすべて削除されているため、図形の削除は取り込みません（図ごと差し替えた場合は、図のファイルで修正してください）',
    ]);
  });

  it('PowerPoint で足した図形は、形・文字・位置・大きさごと図形になり、そこへ引いた線もつながる', async () => {
    const files = filesWith(FLOW);
    const shape = (id: number, name: string, preset: string, text: string): string =>
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>`
      + `<p:spPr><a:xfrm><a:off x="2000000" y="300000"/><a:ext cx="1371600" cy="533400"/></a:xfrm>`
      + `<a:prstGeom prst="${preset}"><a:avLst/></a:prstGeom></p:spPr>`
      + `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ja-JP"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
    const deck = withSlide(await deckOf(files), xml => xml.replace('</p:spTree>',
      shape(901, 'フローチャート: 判断 900', 'flowChartDecision', '在庫?')
      + shape(902, '星 5 901', 'star5', '★')
      + `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="903" name="直線矢印コネクタ 902"/><p:cNvCxnSpPr><a:stCxn id="${numberOf(xml, 'b')}" idx="3"/><a:endCxn id="901" idx="1"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>`
      + '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom><a:ln/></p:spPr></p:cxnSp>'
      + '</p:spTree>'));
    const result = back(files, deck);
    expect(result.flow.text).toMatch(/^\s*branch1 \{在庫\?\}$/m);
    expect(result.flow.text).toMatch(/^\s*branch1 @ \(-?\d+, -?\d+\) \d+x\d+$/m);
    expect(result.flow.text).toContain('b --> branch1');
    expect(result.flow.changes).toEqual(['branch1（在庫?）を追加', 'b → branch1 の線を追加']);
    expect(result.diagnostics.map(one => one.message)).toEqual([
      expect.stringContaining('PowerPoint で追加された図形 星 5 901 は、図で使用できない形のため取り込めません'),
    ]);
  });

  it('swim では、足した図形は置かれたセルに入り、消した図形の行は空行になる', async () => {
    const swim = 'swim {\n  lane l1 "顧客" {\n    a [注文]\n  }\n\n  lane l2 "店舗" {\n\n    b [受注]\n  }\n\n  a --> b\n}\n';
    const files = filesWith(swim);
    const deck = withSlide(await deckOf(files), xml => {
      const b = elementOf(xml, 'b');
      // b's copy, renamed and given new words, dropped where b is: its cell.
      const copy = b.replace(/<p:cNvPr id="\d+" name="b"/, '<p:cNvPr id="950" name="正方形/長方形 949"')
        .replace('<a:t>受注</a:t>', '<a:t>確認</a:t>');
      return xml.replace(elementOf(xml, 'a'), '').replace('</p:spTree>', `${copy}</p:spTree>`);
    });
    const result = back(files, deck);
    expect(result.flow.changes).toEqual(['a を削除', 'box1（確認）を追加']);
    expect(result.flow.text).toContain('  lane l1 "顧客" {\n\n  }');
    expect(result.flow.text).toContain('    group group1 "" {\n      b [受注]\n      box1 [確認]\n    }');
  });
});

/**
 * The slide with the named shapes put in a PowerPoint group, as PowerPoint
 * writes one: the group's box on the slide (`off`, `ext`) and the same box in
 * its members' own coordinates (`chOff`, `chExt`). `dx` moves the group, and
 * `scale` stretches it, after the grouping.
 */
function grouped(xml: string, names: readonly string[], dx = 0, scale = 1): string {
  const parts = names.map(name => elementOf(xml, name));
  const frames = parts.map(part => {
    const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(part)!;
    const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(part)!;
    return { x: Number(off[1]), y: Number(off[2]), cx: Number(ext[1]), cy: Number(ext[2]) };
  });
  const x = Math.min(...frames.map(f => f.x));
  const y = Math.min(...frames.map(f => f.y));
  const cx = Math.max(...frames.map(f => f.x + f.cx)) - x;
  const cy = Math.max(...frames.map(f => f.y + f.cy)) - y;
  let out = xml;
  for (const part of parts) out = out.replace(part, '');
  const group = '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="960" name="グループ化 959"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
    + `<p:grpSpPr><a:xfrm><a:off x="${x + dx}" y="${y}"/><a:ext cx="${Math.round(cx * scale)}" cy="${Math.round(cy * scale)}"/>`
    + `<a:chOff x="${x}" y="${y}"/><a:chExt cx="${cx}" cy="${cy}"/></a:xfrm></p:grpSpPr>`
    + parts.join('') + '</p:grpSp>';
  return out.replace('</p:spTree>', `${group}</p:spTree>`);
}

describe('PowerPoint のグループ', () => {
  const FREE = 'free {\n  a [受付]\n  b [確定]\n  c [取消]\n  a --> b\n}\n\nlayout {\n  a @ (0, 0) 150x60\n  b @ (0, 120) 150x60\n  c @ (300, 0) 150x60\n}\n';

  it('グループにしただけなら、図のグループになり、位置は何も変わらない', async () => {
    const files = filesWith(FREE);
    const result = back(files, withSlide(await deckOf(files), xml => grouped(xml, ['a', 'b'])));
    expect(result.flow.changes).toEqual(['a・b をグループ化']);
    expect(result.flow.text).toContain('  group group1 "" {\n    a\n    b\n  }');
    expect(result.flow.text).toContain('  a @ (0, 0) 150x60\n  b @ (0, 120) 150x60\n');
    expect(result.diagnostics).toEqual([]);
  });

  it('グループごと動かすと、中の図形の位置は図の座標に直して書き戻る', async () => {
    const files = filesWith(FREE);
    const deck = await deckOf(files);
    const slide = (pptx: Uint8Array): string => Object.values(unzipSync(pptx)).map(strFromU8).find(xml => xml.includes('flow.dgm'))!;
    // 図の 1 px が何 EMU かは、スライドの名前の scale にある
    const scale = Number(/scale=([\d.]+)/.exec(slide(deck))![1]);
    const result = back(files, withSlide(deck, xml => grouped(xml, ['a', 'b'], Math.round(50 * scale))));
    expect(result.flow.text).toMatch(/^\s*a\s+@ \(50, 0\) 150x60$/m);
    expect(result.flow.text).toMatch(/^\s*b\s+@ \(50, 120\) 150x60$/m);
    expect(result.flow.text).toMatch(/^\s*c\s+@ \(300, 0\) 150x60$/m);
  });

  it('グループを引き伸ばすと、中の図形の大きさも伸びる', async () => {
    const files = filesWith(FREE);
    const result = back(files, withSlide(await deckOf(files), xml => grouped(xml, ['a', 'b'], 0, 2)));
    expect(result.flow.text).toMatch(/^\s*a\s+@ \(0, 0\) 300x120$/m);
    expect(result.flow.text).toMatch(/^\s*b\s+@ \(0, 240\) 300x120$/m);
  });

  it('PowerPoint で足したグラフは、図のスライドでも本文のスライドでも読み戻せないと言う', async () => {
    const files = filesWith(FREE, {
      'docs/a.md': '---\ntitle: T\noutput: [pptx]\n---\n\n# A\n\n@import "flow.dgm" {#fig-flow}\n\n---\n\n本文。\n',
    });
    const chart = '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="970" name="グラフ 969"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
      + '<p:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>';
    const parts = unzipSync(await deckOf(files));
    for (const name of Object.keys(parts).filter(one => /^ppt\/slides\/slide\d+\.xml$/.test(one))) {
      parts[name] = strToU8(strFromU8(parts[name]!).replace('</p:spTree>', `${chart}</p:spTree>`));
    }
    const result = writeBack(zipSync(parts), files);
    expect(result.diagnostics.map(one => one.message).sort()).toEqual([
      'スライド 2: PowerPoint で追加された「グラフ 969」は取り込めません（グラフ・SmartArt・図形・画像などは、文書や図のファイルで修正してください）',
      '取り込めない図形があります: グラフ 969',
    ]);
  });
});

describe('注記', () => {
  it('注記の吹き出しを打ち直すと、その図形の注記が書き換わる', async () => {
    const files = filesWith('flow {\n  a [受付]\n  b [確定]\n  a --> b\n}\n\nstyle {\n  a { note: "あとで確認" }\n}\n');
    const deck = withSlide(await deckOf(files), xml => xml.replace('<a:t>あとで確認</a:t>', '<a:t>確認済み</a:t>'));
    const result = back(files, deck);
    expect(result.flow.text).toContain('a { note: "確認済み" }');
    expect(result.flow.changes).toEqual(['a の注記を「確認済み」に変更']);
  });
});
