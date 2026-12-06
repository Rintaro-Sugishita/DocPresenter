// `- [ ]` and `- [x]`: a list item that is a task, shown with its box.
//
// GitHub's notation. The box is a mark the page draws (a span with a border),
// not a form control: the PDF is made from what the browser drew, and it draws
// boxes and fills, not widgets. The item carries the byte range of its first
// line, so an editor can tick it by rewriting the one character between the
// brackets — the file stays the notation it was.

import type { MarkdownIt, StateCore, Token } from 'markdown-it';
import type { RenderEnv } from './markdown.js';

/** `[ ]`, `[x]` or `[X]` opening an item's text, and the space after it (or the end). */
const TASK = /^\[([ xX])\](?=\s|$)/;

export function taskList(md: MarkdownIt): void {
  md.core.ruler.after('inline', 'dp_task', state => { tasks(state); });
}

function tasks(state: StateCore): void {
  const tokens = state.tokens;
  const env = state.env as RenderEnv | undefined;
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]!;
    if (inline.type !== 'inline' || tokens[i - 1]!.type !== 'paragraph_open') continue;
    const item = tokens[i - 2]!;
    if (item.type !== 'list_item_open') continue;
    const first = inline.children?.[0];
    if (!first || first.type !== 'text') continue;
    const found = TASK.exec(first.content);
    if (!found) continue;
    const checked = found[1] !== ' ';
    first.content = first.content.slice(found[0].length).replace(/^[ \t]/, '');
    const line = item.map?.[0];
    const span = line === undefined ? undefined : env?.lineSpan?.(line);
    const box = new state.Token('html_inline', '', 0);
    box.content = `<span class="dp-task-box" role="checkbox" aria-checked="${checked}"`
      + ` data-checked="${checked}"${span ? ` data-task="${span.start},${span.end}"` : ''}></span>`;
    inline.children!.unshift(box);
    item.attrJoin('class', 'dp-task');
    if (checked) item.attrJoin('class', 'dp-task-done');
    const list = listOf(tokens, i - 2);
    if (list && !String(list.attrGet('class') ?? '').split(' ').includes('dp-task-list')) list.attrJoin('class', 'dp-task-list');
  }
}

/** The list an item opened at `at` belongs to. */
function listOf(tokens: readonly Token[], at: number): Token | undefined {
  const level = tokens[at]!.level - 1;
  for (let i = at - 1; i >= 0; i--) {
    const token = tokens[i]!;
    if (token.level === level && (token.type === 'bullet_list_open' || token.type === 'ordered_list_open')) return token;
  }
  return undefined;
}

/**
 * A task's line with its box ticked or cleared: the character between the
 * brackets, and nothing else, rewritten. Undefined when the line is not a task
 * (it changed since the page was drawn).
 */
export function toggleTaskLine(line: string): string | undefined {
  const found = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])(\])/.exec(line);
  if (!found) return undefined;
  const next = found[2] === ' ' ? 'x' : ' ';
  return found[1]! + next + line.slice(found[1]!.length + 1);
}

/**
 * How a task's box looks unless the theme says otherwise: at no specificity,
 * so any theme rule wins. The tick is a fill the PDF can carry, and a check
 * mark on top of it for the screen.
 */
export const TASK_STYLE = [
  ':where(li.dp-task) { list-style: none; }',
  ':where(.dp-task-box) { display: inline-block; position: relative; box-sizing: border-box;'
    + ' width: 0.95em; height: 0.95em; margin: 0 0.45em 0 -1.4em; vertical-align: -0.12em;'
    + ' border: 1.5px solid #6b7280; border-radius: 2px; background: #fff; }',
  ':where(.dp-task-box[data-checked="true"]) { background: #1f5fa8; border-color: #1f5fa8; }',
  ':where(.dp-task-box[data-checked="true"])::after { content: ""; position: absolute; left: 0.27em; top: 0.06em;'
    + ' width: 0.24em; height: 0.48em; border: solid #fff; border-width: 0 0.13em 0.13em 0; transform: rotate(45deg); }',
].join('\n');
