// Tables that came back changed from PowerPoint, written into their files.
//
// A table on a slide is a native table named after the `.table` it was written
// from, with a sum of what its cells said. A table whose sum no longer matches
// was retyped in PowerPoint: its cells are compared with what the slide was
// written with, and the ones that differ are written into the file by the same
// merge Excel's edits go through (packages/xlsx/src/write-back.ts) — so a cell
// keeps its line's padding, and nothing outside the changed cells moves.
//
// What cannot be lined up is said rather than guessed: a row or a column
// added or taken away in PowerPoint, a table that showed only some of its
// rows, a table written in a document or taken from a workbook.

import { toLf, type Locale } from '@docpresenter/base';
import { parseRuns } from '@docpresenter/diagram';
import { parseTable } from '@docpresenter/markdown';
import type { ReadTable } from '@docpresenter/pptx';
import { roundTrip, writeBack as mergeGrid, type Grid } from '@docpresenter/xlsx';
import { said } from './messages.js';
import type { BuildDiagnostic, Workspace } from './workspace.js';
import type { WriteBack } from './writeback.js';

/** What a cell shows on a slide: its runs, their marks gone. */
const plain = (text: string): string => parseRuns(text).map(run => run.text).join('');

export function writeBackTables(
  tables: readonly ReadTable[], workspace: Workspace, locale: Locale, diagnostics: BuildDiagnostic[],
): WriteBack[] {
  const files: WriteBack[] = [];
  for (const table of tables) {
    if (!table.changed) continue;
    const warn = (id: Parameters<typeof said>[1], params: Record<string, string | number> = {}): void => {
      diagnostics.push({
        severity: 'warning', path: table.source,
        ...said(locale, id, { path: table.source, slide: table.slide, ...params }),
      });
    };
    if (!/\.table$/i.test(table.source)) {
      warn('build.writeback.table');
      continue;
    }
    const source = workspace.read(table.source);
    if (source === undefined) {
      diagnostics.push({ severity: 'error', path: table.source, ...said(locale, 'build.writeback.missing') });
      continue;
    }
    const measured = toLf(source);
    const base = roundTrip(parseTable(measured));
    const read = table.rows;
    const width = base.header.length;
    if (read.length !== base.rows.length + 1 || read.some(row => row.length !== width)) {
      warn('build.writeback.tableShape');
      continue;
    }
    // The grid as PowerPoint left it: a cell retyped there takes the slide's
    // words, and one that still shows what it showed keeps its own text —
    // marks and all, which the slide never carried.
    let changed = 0;
    const take = (was: string, now: string, at: string): string => {
      if (plain(was) === now) return was;
      changed += 1;
      if (plain(was) !== was) warn('build.writeback.formatted', { id: at, from: was, to: now });
      return now;
    };
    const edited: Grid = {
      ...base,
      header: base.header.map((was, c) => take(was, read[0]![c]!, cellName(0, c))),
      rows: base.rows.map((row, r) => row.map((cell, c) => {
        const text = take(cell.text, read[r + 1]![c]!, cellName(r + 1, c));
        return text === cell.text ? cell : { ...cell, text };
      })),
    };
    if (changed === 0) continue;
    const merged = mergeGrid(measured, base, edited);
    if (merged.refused) {
      warn('build.writeback.tableShape');
      continue;
    }
    const text = source.includes('\r\n') ? merged.text.replace(/\r?\n/g, '\r\n') : merged.text;
    files.push({
      path: table.source, source, text,
      changes: [said(locale, 'build.writeback.tableCells', { slide: table.slide, count: changed }).message],
    });
  }
  return files;
}

/** A cell named as a reader finds it: the header row is row 0, then A1-style column letters. */
function cellName(row: number, column: number): string {
  let letters = '';
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${row + 1}`;
}
