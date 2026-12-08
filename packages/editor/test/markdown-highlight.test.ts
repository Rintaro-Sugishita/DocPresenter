import { describe, expect, it } from 'vitest';
import { highlightMarkdown, inline, type MarkdownRun } from '../src/markdown-highlight.js';

/** Each run as `text:looks`, for reading in a failure. */
const show = (runs: readonly MarkdownRun[]): string[] =>
  runs.map(run => `${run.text}:${run.looks.join('+')}${run.color ? `@${run.color}` : ''}`);

describe('highlightMarkdown', () => {
  it('keeps every character: the runs joined are the text', () => {
    const text = '## 見出し\n\n- **太字** と *斜体*\n| a | `b` |\n```js\nconst a = 1;\n```\n[赤]{color=#c00}';
    const joined = highlightMarkdown(text).map(line => line.runs.map(run => run.text).join('')).join('\n');
    expect(joined).toBe(text);
  });

  it('sets a heading line by its level, its # dimmed', () => {
    const [line] = highlightMarkdown('### 認証の流れ');
    expect(line!.kind).toBe('h3');
    expect(show(line!.runs)).toEqual(['### :mark', '認証の流れ:']);
  });

  it('dims the attribute block that ends a heading', () => {
    const [line] = highlightMarkdown('## 概要 {#sec-overview}');
    expect(show(line!.runs)).toEqual(['## :mark', '概要 :', '{#sec-overview}:mark']);
  });

  it('reads a # without a space as text, not a heading', () => {
    expect(highlightMarkdown('#タグ')[0]!.kind).toBeUndefined();
  });

  it('marks a list marker and leaves the item as prose', () => {
    const [line] = highlightMarkdown('  - [x] **済**');
    expect(show(line!.runs)).toEqual(['  :', '-:list', ' :', '[x] :list', '**:mark', '済:b', '**:mark']);
  });

  it('reads the lines between fences as code, marks and all', () => {
    const lines = highlightMarkdown('```\n**not bold**\n```\nafter');
    expect(lines.map(line => line.kind)).toEqual(['fence', 'code-block', 'fence', undefined]);
    expect(show(lines[1]!.runs)).toEqual(['**not bold**:']);
  });

  it('dims the pipes of a table row and reads its cells', () => {
    const [row, rule] = highlightMarkdown('| **a** | b |\n|---|:-:|');
    expect(row!.kind).toBe('table');
    expect(show(row!.runs)).toEqual(['|:mark', ' :', '**:mark', 'a:b', '**:mark', ' :', '|:mark', ' b :', '|:mark']);
    expect(show(rule!.runs)).toEqual(['|---|:-:|:mark']);
  });

  it('dims a quote marker', () => {
    const [line] = highlightMarkdown('> 引用');
    expect(line!.kind).toBe('quote');
    expect(show(line!.runs)).toEqual(['> :mark', '引用:']);
  });
});

describe('inline', () => {
  it('bold, italic and both', () => {
    expect(show(inline('**太** *斜*'))).toEqual(['**:mark', '太:b', '**:mark', ' :', '*:mark', '斜:i', '*:mark']);
    expect(show(inline('**a *b* c**'))).toEqual(['**:mark', 'a :b', '*:b+mark', 'b:b+i', '*:b+mark', ' c:b', '**:mark']);
  });

  it('nothing in code is a mark', () => {
    expect(show(inline('`**x**` y'))).toEqual(['`:mark', '**x**:code', '`:mark', ' y:']);
  });

  it('a colour run takes its colour; the braces are dimmed', () => {
    expect(show(inline('[赤]{color=#c00}'))).toEqual(['[:mark', '赤:@#c00', ']{color=#c00}:mark']);
  });

  it('underline, strike, sup and sub', () => {
    expect(show(inline('[下]{.underline}'))).toEqual(['[:mark', '下:u', ']{.underline}:mark']);
    expect(show(inline('~~消~~'))).toEqual(['~~:mark', '消:s', '~~:mark']);
    expect(show(inline('x^2^ H~2~O'))).toEqual(['x:', '^:mark', '2:sup', '^:mark', ' H:', '~:mark', '2:sub', '~:mark', 'O:']);
  });

  it('a link shows its words as a link and dims the address', () => {
    expect(show(inline('[仕様](spec.md)'))).toEqual(['[:mark', '仕様:link', '](spec.md):mark']);
  });

  it('a backslash keeps a mark from being one', () => {
    expect(show(inline('\\*a*'))).toEqual(['\\:mark', '*a*:']);
  });

  it('a lone * or _ in a word is text', () => {
    expect(show(inline('2 * 3 = snake_case_name'))).toEqual(['2 * 3 = snake_case_name:']);
  });

  it('a cross-reference stands out', () => {
    expect(show(inline('@fig:login を参照'))).toEqual(['@fig:login:ref', ' を参照:']);
  });
});
