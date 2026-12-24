// A picture on a drawing goes into the slide as the fill of its own shape.
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { parseDiagram } from '@docpresenter/diagram';
import { drawingOf, readDrawings, writePptx } from '../src/index.js';

/** The head of a PNG 200 across and 100 down; only its size is read. */
const png = (() => {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, 200);
  new DataView(bytes.buffer).setUint32(20, 100);
  return `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
})();
const source = 'free {\n  a [ ]\n  b [B]\n}\n\nlayout {\n  a @ (0, 0) 200x200\n  b @ (300, 0)\n}\n\nstyle {\n  a { icon: images/shot.png }\n}\n';

describe('図の中の画像を PPTX に出す', () => {
  it('図形の塗りとして、縦横比を保って入る', () => {
    const diagnostics: string[] = [];
    const block = drawingOf(parseDiagram(source), {
      diagnostics, source: 'a.dgm', picture: path => (path === 'images/shot.png' ? png : undefined),
    });
    expect(diagnostics).toEqual([]);
    expect(block.shapes.find(one => one.id === 'a')?.picture).toMatchObject({ left: 0, top: 0.25, right: 0, bottom: 0.25 });
    const pptx = writePptx({ title: 't', slides: [{ blocks: [block] }] });
    const files = unzipSync(pptx);
    expect(Object.keys(files)).toContain('ppt/media/image1.png');
    const slide = strFromU8(files['ppt/slides/slide1.xml']!);
    expect(slide).toContain('<a:fillRect l="0" t="25000" r="0" b="25000"/>');
    expect(strFromU8(files['ppt/slides/_rels/slide1.xml.rels']!)).toContain('../media/image1.png');
    // It comes back as the shape it was.
    expect(readDrawings(pptx).drawings[0]?.shapes.map(one => one.id).sort()).toEqual(['a', 'b']);
  });
  it('入れられない形式は、入らなかったと伝える', () => {
    const diagnostics: string[] = [];
    drawingOf(parseDiagram(source), { diagnostics, picture: () => 'data:image/svg+xml;base64,PHN2Zy8+' });
    expect(diagnostics).toHaveLength(1);
  });
});
