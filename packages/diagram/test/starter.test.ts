// A new drawing of each kind reads back as that kind.

import { describe, expect, it } from 'vitest';
import { layOutDiagram, parseDiagram, starterDiagram } from '../src/index.js';

describe('新しい図のひな形', () => {
  it('swim は 2 本のレーンに分かれ、線がレーンをまたぐ', () => {
    const file = parseDiagram(starterDiagram('swim', 'ja'));
    expect(file.swim).toBe(true);
    expect(file.nodes.filter(n => n.lane).map(n => [n.id, n.text])).toEqual([['lane1', '担当 1'], ['lane2', '担当 2']]);
    expect(file.edges.map(e => `${e.from}->${e.to}`)).toContain('step1->step2');
    expect(layOutDiagram(file).boxes.has('finish')).toBe(true);
  });

  it('flow と free も読める', () => {
    expect(parseDiagram(starterDiagram('flow', 'en')).mode).toBe('flow');
    expect(parseDiagram(starterDiagram('free', 'en')).mode).toBe('free');
  });
});
