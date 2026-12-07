import { describe, expect, it } from 'vitest';
import { applyEdit } from '@docpresenter/base';
import { cellAt, parseTable } from '@docpresenter/markdown';
import { boxToCell, cellToBox, setCell } from '../src/index.js';

const SOURCE = [
  '| 用語 | 説明 |',
  '|---|---|',
  '| A | 1 行目<br/>2 行目 |',
  '',
].join('\n');

describe('a line break in a cell', () => {
  it('shows every way of writing <br> as a line break in the box', () => {
    expect(cellToBox('a<br>b<br/>c<br />d<BR>e')).toBe('a\nb\nc\nd\ne');
  });

  it('writes the line breaks typed in the box as <br>, never as a newline in the file', () => {
    expect(boxToCell('a\nb\r\nc')).toBe('a<br>b<br>c');
  });

  it('keeps the cell on its one line of the file', () => {
    const table = parseTable(SOURCE);
    const written = applyEdit(SOURCE, setCell(table, 0, 1, boxToCell('一\n二\n三')));
    expect(written.split('\n')[2]).toMatch(/^\| A \| 一<br>二<br>三 *\|$/);
    expect(cellAt(parseTable(written), 0, 1)?.text).toBe('一<br>二<br>三');
  });

  it('opens and closes a cell unchanged as the same text', () => {
    const text = cellAt(parseTable(SOURCE), 0, 1)?.text ?? '';
    expect(cellToBox(text)).toBe('1 行目\n2 行目');
  });
});
