import { describe, expect, it } from 'vitest';
import { parseDocument, renderDocument, resolveDocument } from '../src/index.js';

const render = (source: string, files: Record<string, string> = {}): string => {
  const doc = parseDocument(source);
  return renderDocument(doc, resolveDocument(doc), { loader: { read: path => files[path] } });
};
const files = { 'a.dgm': 'flow {\n  a [入力]\n  b [出力]\n  a -> b\n}\n' };
const sizeOf = (html: string): [number, number] => {
  const found = /<svg class="dp-diagram"[^>]*? width="([\d.]+)" height="([\d.]+)"/.exec(html)!;
  return [Number(found[1]), Number(found[2])];
};

describe('図の印刷倍率（zoom）', () => {
  it('zoom="150%" で図の大きさが 1.5 倍になり、viewBox は変わらない', () => {
    const [w, h] = sizeOf(render('@import "a.dgm"', files));
    const html = render('@import "a.dgm" {zoom="150%"}', files);
    const [zw, zh] = sizeOf(html);
    expect(zw).toBeCloseTo(w * 1.5, 1);
    expect(zh).toBeCloseTo(h * 1.5, 1);
    expect(html).toContain(`viewBox="0 0 ${w} ${h}"`);
  });

  it('割合でない値は無視する', () => {
    const plain = render('@import "a.dgm"', files);
    expect(sizeOf(render('@import "a.dgm" {zoom="2"}', files))).toEqual(sizeOf(plain));
    expect(sizeOf(render('@import "a.dgm" {zoom="url(x)"}', files))).toEqual(sizeOf(plain));
  });
});
