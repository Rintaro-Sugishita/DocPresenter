import { describe, expect, it } from 'vitest';
import { addAction, addDecision, addTime, clockTime, type MinutesChange } from '../src/minutes.js';

const apply = (source: string, change: MinutesChange | undefined): { text: string; caret: string } => {
  if (!change) throw new Error('no change');
  const text = source.slice(0, change.start) + change.text + source.slice(change.end);
  return { text, caret: text.slice(0, change.caret) + '|' + text.slice(change.caret) };
};

const MINUTES = [
  '---', 'title: 定例', 'kind: minutes', '---', '', '# 定例', '',
  '## 決定事項', '', '- 〈決まったこと〉', '',
  '## 議事内容', '', '### 〈議題〉', '', '〈話し合われたこと〉', '',
  '## 宿題（アクションアイテム）', '', '| No. | 内容 | 担当 | 期限 |', '| ---- | ---- | ---- | ---- |', '| 1 |  |  |  |', '',
  '## 次回予定', '', '',
].join('\n');

describe('the minutes mode', () => {
  it('fills the placeholder decision first, then adds one after the last', () => {
    const first = apply(MINUTES, addDecision(MINUTES));
    expect(first.caret).toContain('## 決定事項\n\n- |\n\n## 議事内容');
    const typed = first.text.replace('## 決定事項\n\n- ', '## 決定事項\n\n- 予算を承認');
    const second = apply(typed, addDecision(typed));
    expect(second.caret).toContain('- 予算を承認\n- |\n\n## 議事内容');
  });

  it('numbers an ordered list on, and starts a list under an empty heading', () => {
    const ordered = '## 決定事項\n\n1. 一\n2. 二\n\n## 次\n';
    expect(apply(ordered, addDecision(ordered)).caret).toContain('2. 二\n3. |\n');
    const empty = '## Decisions\n\n## Next\n';
    expect(apply(empty, addDecision(empty)).caret).toBe('## Decisions\n\n- |\n\n## Next\n');
  });

  it('puts the caret in the empty action row, then adds a numbered row', () => {
    const first = apply(MINUTES, addAction(MINUTES));
    expect(first.text).toBe(MINUTES);
    expect(first.caret).toContain('| 1 | | |  |  |');
    const typed = MINUTES.replace('| 1 |  |  |  |', '| 1 | 資料作成 | 佐藤 | 12/10 |');
    expect(apply(typed, addAction(typed)).caret).toContain('| 1 | 資料作成 | 佐藤 | 12/10 |\n| 2 | | |  |  |\n');
  });

  it('adds a task item where the actions are a list', () => {
    const list = '## 宿題\n\n- [ ] 一\n';
    expect(apply(list, addAction(list)).caret).toBe('## 宿題\n\n- [ ] 一\n- [ ] |\n');
  });

  it('finds nothing when the section is not there', () => {
    expect(addDecision('# 題\n\n本文\n')).toBeUndefined();
    expect(addAction('# 題\n\n本文\n')).toBeUndefined();
  });

  it('writes the time at the end of the discussion', () => {
    expect(apply(MINUTES, addTime(MINUTES, '14:05')).caret).toContain('〈話し合われたこと〉\n\n14:05 |\n\n## 宿題');
    expect(clockTime(new Date(2026, 0, 1, 9, 3))).toBe('09:03');
  });
});
