// What "set this folder up for DocPresenter" writes.
//
// Worked out here, away from VS Code, so that a test can run it over a folder
// held in a map. The command only asks the questions and writes the result.
//
// **Nothing the author already has is overwritten**, with one exception: the
// guide and the format specs under `.docpresenter/` are the extension's own
// reference, not the team's, and are brought up to date. Any other file that
// exists is left alone and named in the report; the files an agent reads its
// instructions from (`CLAUDE.md`, `AGENTS.md`) and `.gitignore` are appended
// to, once — each checks for what it would add, so running the command again
// adds nothing. Run again on a folder set up by an older version, it adds
// what that version did not have.

import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { TABLE_LEDGER } from './table-export.js';
import { SETTINGS_PATH } from './html.js';

// Where a file name is checked lives with the rest of what every shell shares.
export { nameProblem } from '@docpresenter/base';

export interface ScaffoldAnswers {
  /**
   * The document's file name, without `.md`: `auth-design`. A `/` puts it in a
   * folder below `folder`: `order/design`.
   */
  readonly name: string;
  /** The folder the document goes in, from the workspace root. `docs` when absent. */
  readonly folder?: string | undefined;
  readonly title: string;
  /** The document number for the cover, when the author has one. */
  readonly number?: string | undefined;
  /** `2026-10-06`, for `updated:` and the first revision. */
  readonly today: string;
  /** Where builds are written, so that it can be kept out of Git. */
  readonly outDir: string;
  /** The language the starting documents are written in. Japanese when absent. */
  readonly locale?: Locale | undefined;
  /** Whether the document takes in the shared glossary. Yes unless said otherwise. */
  readonly glossary?: boolean | undefined;
}

/**
 * A new document and its revision history, from the repository's templates
 * (`.docpresenter/templates/`) when it has them and the shipped ones when it
 * does not. The number goes in whatever the template says.
 */
export function documentFiles(
  answers: Omit<ScaffoldAnswers, 'outDir'>,
  templates?: { readonly document?: string | undefined; readonly revision?: string | undefined },
): { path: string; text: string }[] {
  const shipped = defaultTemplates(answers.locale ?? DEFAULT_LOCALE, answers.glossary !== false);
  const where = documentPaths(answers.folder, answers.name);
  const values: TemplateValues = {
    title: answers.title, number: answers.number ?? '', name: where.base, today: answers.today, root: where.root,
  };
  const document = withoutTemplateName(renderTemplate(templates?.document ?? shipped.document, values));
  const files = [{ path: where.document, text: answers.number ? ensureNumber(document, answers.number) : document }];
  // A revision history only for a document that takes one in: minutes do not.
  if (document.includes(`${where.base}/revision.md`)) {
    files.push({ path: where.revision, text: renderTemplate(templates?.revision ?? shipped.revision, values) });
  }
  return files;
}

/** Where the repository keeps the templates a new document can be made from. */
export const TEMPLATE_FOLDER = '.docpresenter/templates/';

/** A template a new document can be made from, and what it is called when it is offered. */
export interface DocumentTemplate {
  /** Its file name without `.md`: `document`, `minutes`. */
  readonly id: string;
  /** What it is called: its `template:` line, or a name for the shipped ones. */
  readonly label: string;
  readonly text: string;
}

/**
 * The templates a new document can be made from: the repository's own — every
 * `.md` in `.docpresenter/templates/` but the revision history — and the
 * shipped ones it has none of the same name for. The usual document first.
 */
export function documentTemplates(
  locale: Locale, files: ReadonlyMap<string, string>, glossary = true,
): DocumentTemplate[] {
  const shipped = defaultTemplates(locale, glossary);
  const words = WORDS[locale];
  const found = new Map<string, string>([['document', shipped.document], ['minutes', shipped.minutes]]);
  for (const [path, text] of files) {
    if (!path.startsWith(TEMPLATE_FOLDER) || !/\.md$/i.test(path)) continue;
    const id = path.slice(TEMPLATE_FOLDER.length, -3);
    if (id.includes('/') || id === 'revision') continue;
    found.set(id, text);
  }
  const named: Record<string, string> = { document: words.templateDocument, minutes: words.templateMinutes };
  return [...found].map(([id, text]) => ({ id, label: templateNameOf(text) ?? named[id] ?? id, text }))
    .sort((a, b) => (a.id === 'document' ? -1 : b.id === 'document' ? 1 : 0));
}

const TEMPLATE_LINE = /^template:[ \t]*(.*?)[ \t]*$/m;

/** The name a template gives itself in its front matter (`template: 議事録`). */
export function templateNameOf(text: string): string | undefined {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  const found = front === undefined ? undefined : TEMPLATE_LINE.exec(front)?.[1];
  return found ? found.replace(/^["']|["']$/g, '') : undefined;
}

/** A document made from a template, without the line that named the template. */
function withoutTemplateName(text: string): string {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!front || !TEMPLATE_LINE.test(front[1]!)) return text;
  return text.replace(/^(---\r?\n[\s\S]*?)^template:.*\r?\n/m, '$1');
}

/**
 * Where a document and its revision history go, and what its imports start
 * with to reach the workspace root (`../` from `docs/a.md`, `../../` from
 * `docs/order/a.md`).
 */
export function documentPaths(folder: string | undefined, name: string): {
  document: string; revision: string; base: string; root: string;
} {
  const stem = [folder ?? 'docs', name].map(part => part.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
  const depth = stem.split('/').length - 1;
  return {
    document: `${stem}.md`,
    revision: `${stem}/revision.md`,
    base: stem.slice(stem.lastIndexOf('/') + 1),
    root: '../'.repeat(depth),
  };
}

/** Where a repository keeps its own templates and theme, set up with the folder. */
export const TEMPLATE_DOCUMENT = '.docpresenter/templates/document.md';
export const TEMPLATE_REVISION = '.docpresenter/templates/revision.md';
export const TEMPLATE_MINUTES = '.docpresenter/templates/minutes.md';
export const TEAM_THEME = '.docpresenter/themes/default/theme.css';
/** Where a repository names its own icons (the diagram package reads it). */
export const ICONS_PATH = '.docpresenter/icons.yml';

/** The templates a new document is made from. */
export interface DocumentTemplates {
  /** The document. `{{name}}` is its file name, so it can take in its revision history. */
  readonly document: string;
  readonly revision: string;
  /** Minutes of a meeting: when, where, who, what was decided, what is to be done. */
  readonly minutes: string;
}

/**
 * What a template can say: `{{title}}`, `{{number}}`, `{{name}}` (the file
 * name, without its folder), `{{today}}`, and `{{root}}` — the way from the
 * document up to the workspace root, so that `{{root}}shared/` is found
 * however deep the document sits.
 */
export type TemplateValues = Readonly<Record<'title' | 'number' | 'name' | 'today' | 'root', string>>;

/**
 * The templates the extension ships, in the language given: the same document
 * the folder used to start with, its values left as placeholders for a team
 * to rearrange.
 */
export function defaultTemplates(locale: Locale = DEFAULT_LOCALE, glossary = true): DocumentTemplates {
  const words = WORDS[locale];
  // Plain words a YAML value takes as it is, swapped for the placeholders after.
  const marks = { title: 'DPTITLE', number: 'DPNUMBER', name: 'dpname', today: 'DPTODAY', root: 'DPROOT/' } as const;
  const unmark = (text: string): string => text
    .replaceAll(marks.title, '{{title}}').replaceAll(marks.number, '{{number}}')
    .replaceAll(marks.name, '{{name}}').replaceAll(marks.today, '{{today}}').replaceAll(marks.root, '{{root}}');
  return {
    document: unmark(firstDocument(marks, words, glossary)),
    revision: unmark(revision(marks, words)),
    minutes: unmark(minutes(marks, words)),
  };
}

/**
 * A template with its placeholders filled in. A placeholder that is the whole
 * value of a frontmatter key is written as YAML would want it — a title with
 * a colon in it is quoted — and everywhere else the value goes in as it is. A
 * placeholder this does not know is left as written, to be seen and fixed.
 */
export function renderTemplate(template: string, values: TemplateValues): string {
  const lines = template.replace(/\r\n/g, '\n').split('\n');
  const end = lines[0]?.trim() === '---' ? lines.findIndex((line, i) => i > 0 && line.trim() === '---') : -1;
  const known = (key: string): key is keyof TemplateValues => key in values;
  return lines.flatMap((line, i) => {
    if (i > 0 && i < end) {
      const whole = /^(\s*[A-Za-z_][\w-]*:\s*)\{\{(\w+)\}\}\s*$/.exec(line);
      if (whole && known(whole[2]!)) {
        // A key with nothing to say is left out, not written empty.
        const value = values[whole[2]!];
        return value === '' ? [] : [`${whole[1]}${yamlText(value)}`];
      }
    }
    return [line.replace(/\{\{(\w+)\}\}/g, (all, key: string) => (known(key) ? values[key] : all))];
  }).join('\n');
}

/**
 * The document with its number in the frontmatter, whatever its template
 * said: a number is what review comments are tied to, so no document goes
 * without one.
 */
export function ensureNumber(text: string, number: string): string {
  const lines = text.split('\n');
  const end = lines[0]?.trim() === '---' ? lines.findIndex((line, i) => i > 0 && line.trim() === '---') : -1;
  if (end > 0) {
    const at = lines.findIndex((line, i) => i > 0 && i < end && /^document:/.test(line));
    if (at > 0 && lines[at]!.replace(/^document:\s*/, '').replace(/^["']|["']$/g, '').trim() !== '') return text;
    if (at > 0) lines.splice(at, 1, `document: ${yamlText(number)}`);
    else lines.splice(1, 0, `document: ${yamlText(number)}`);
    return lines.join('\n');
  }
  return `---\ndocument: ${yamlText(number)}\n---\n\n${text}`;
}

/** What the extension ships for the folder: the guide and the format specs. */
export interface Shipped {
  readonly guide: string;
  /** `dgm.md` → its text, and so on. */
  readonly specs: Readonly<Record<string, string>>;
  /** The theme documents are printed in, copied for the team to change. */
  readonly theme?: string | undefined;
}

export interface PlannedFile {
  readonly path: string;
  /** The whole file when it is created or replaced, or what is added to its end. */
  readonly text: string;
  /** `replace`: the shipped guide or a spec, brought up to date. */
  readonly mode: 'create' | 'append' | 'replace';
}

export interface ScaffoldPlan {
  readonly files: readonly PlannedFile[];
  /** Files that were already there and are left as they are. */
  readonly kept: readonly string[];
  /** The document to open once everything is written. */
  readonly document: string;
}

/** Marks the block this command appends, so that it is appended once. */
const MARKER = '<!-- docpresenter:init -->';

export function planScaffold(
  answers: ScaffoldAnswers, shipped: Shipped, existing: (path: string) => string | undefined,
): ScaffoldPlan {
  const files: PlannedFile[] = [];
  const kept: string[] = [];
  const document = documentPaths(answers.folder, answers.name).document;
  const words = WORDS[answers.locale ?? DEFAULT_LOCALE];

  const create = (path: string, text: string): void => {
    if (existing(path) === undefined) files.push({ path, text, mode: 'create' });
    else kept.push(path);
  };
  /** The extension's own reference: created, or replaced when it is out of date. */
  const refresh = (path: string, text: string): void => {
    const now = existing(path);
    if (now === undefined) files.push({ path, text, mode: 'create' });
    else if (now.replace(/\r\n/g, '\n') === text.replace(/\r\n/g, '\n')) kept.push(path);
    else files.push({ path, text, mode: 'replace' });
  };
  /** Adds a block to a file, or creates the file with it. */
  const append = (path: string, block: string, already: (text: string) => boolean): void => {
    const now = existing(path);
    if (now === undefined) files.push({ path, text: block, mode: 'create' });
    else if (already(now)) kept.push(path);
    else files.push({ path, text: `${now === '' || now.endsWith('\n') ? '' : '\n'}\n${block}`, mode: 'append' });
  };

  // The templates and theme go in first and the first document is made from
  // them — the team's own, when the folder already has them.
  const templates = defaultTemplates(answers.locale ?? DEFAULT_LOCALE, answers.glossary !== false);
  create(TEMPLATE_DOCUMENT, templates.document);
  create(TEMPLATE_REVISION, templates.revision);
  create(TEMPLATE_MINUTES, templates.minutes);
  if (shipped.theme !== undefined) create(TEAM_THEME, shipped.theme);
  const made = documentFiles(answers, {
    document: existing(TEMPLATE_DOCUMENT), revision: existing(TEMPLATE_REVISION),
  });
  for (const file of made) create(file.path, file.text);
  create('docs/assets/.gitkeep', '');
  create('shared/glossary.table', glossary(words));
  refresh('.docpresenter/guide.md', shipped.guide);
  create(SETTINGS_PATH, settingsTemplate(answers.locale ?? DEFAULT_LOCALE));
  create(ICONS_PATH, iconsTemplate(answers.locale ?? DEFAULT_LOCALE));
  for (const [name, text] of Object.entries(shipped.specs)) refresh(`.docpresenter/spec/${name}`, text);

  for (const path of ['CLAUDE.md', 'AGENTS.md']) {
    append(path, agentPointer(words), text => text.includes(MARKER));
  }
  // The top folder the builds go in: `out/build` is kept out of Git as `out/`.
  // PDFs and decks are kept out wherever they are written; SVG and PNG are not,
  // since a drawing exported as a picture is often meant to be committed. The
  // ledger of tables written out belongs to this working copy, wherever --out
  // puts it (design/table-model.md §10.3).
  const top = answers.outDir.replace(/^\.?\/+/, '').split('/')[0]!;
  const bare = (line: string): string => line.trim().replace(/^\/|\/$/g, '');
  const missing = (text: string): string[] => {
    const ignored = new Set(text.split(/\r?\n/).map(bare));
    return [`${top}/`, '*.pdf', '*.pptx', TABLE_LEDGER].filter(pattern => !ignored.has(bare(pattern)));
  };
  append('.gitignore', `${words.gitignore}\n${missing(existing('.gitignore') ?? '').join('\n')}\n`,
    text => missing(text).length === 0);

  return { files, kept, document };
}


/**
 * The words of what is written into the folder. They are the start of the
 * author's documents, not chrome, so they come in the language the author's
 * VS Code speaks — the same rule as 図 and 表 in a build (design/decisions.md).
 */
interface Words {
  readonly gitignore: string;
  readonly overview: string;
  readonly purpose: string;
  readonly purposeText: string;
  readonly scope: string;
  readonly scopeIn: string;
  readonly scopeInItem: string;
  readonly scopeOut: string;
  readonly scopeOutItem: string;
  readonly terms: string;
  readonly termsText: string;
  readonly glossaryCaption: string;
  readonly revision: string;
  readonly revisionText: string;
  readonly revisionHead: readonly [string, string, string];
  readonly firstRevision: string;
  readonly glossary: string;
  readonly glossaryHead: readonly [string, string];
  readonly glossaryRow: readonly [string, string];
  readonly agent: readonly string[];
  readonly templateDocument: string;
  readonly templateMinutes: string;
  readonly minutes: Readonly<Record<
    'template' | 'item' | 'content' | 'when' | 'where' | 'attendees' | 'absent' | 'recorder' | 'agenda'
    | 'agendaItem' | 'decisions' | 'decisionItem' | 'discussion' | 'discussionText' | 'actions' | 'task'
    | 'owner' | 'due' | 'next', string>>;
}

const WORDS: Readonly<Record<Locale, Words>> = {
  ja: {
    gitignore: '# DocPresenter の書き出し',
    overview: '概要',
    purpose: '目的',
    purposeText: '本書は、〈対象システム・機能〉の設計を示す。',
    scope: '対象範囲',
    scopeIn: '本書が扱う範囲は次のとおりとする。',
    scopeInItem: '〈対象に含めるもの〉',
    scopeOut: '次のものは本書の対象外とする。',
    scopeOutItem: '〈対象に含めないもの〉',
    terms: '用語',
    termsText: '本書で用いる用語を @tbl-glossary に示す。',
    glossaryCaption: '用語集',
    revision: '改訂履歴',
    revisionText: '版と変更点は Git の履歴が正本である。ここに載せるのは、**読み手が版を名指しするための番号**だけとする。',
    revisionHead: ['版', '日付', '変更点'],
    firstRevision: '初版作成',
    glossary: '用語集（複数の文書から引く）',
    glossaryHead: ['用語', '説明'],
    glossaryRow: ['〈用語〉', '〈説明〉'],
    agent: [
      '## DocPresenter の設計書',
      '',
      '`docs/` と `shared/` の設計書は DocPresenter の形式で書かれている。',
      '設計書を書く・直す前に、必ず [.docpresenter/guide.md](.docpresenter/guide.md) を読み、その規則に従うこと。',
      '図（`.dgm`）と表（`.table`）の形式の詳細は `.docpresenter/spec/` にある。',
    ],
    templateDocument: '設計書（標準）',
    templateMinutes: '議事録',
    minutes: {
      template: '議事録', item: '項目', content: '内容', when: '日時', where: '場所', attendees: '出席者',
      absent: '欠席者', recorder: '記録者', agenda: '議題', agendaItem: '〈議題〉', decisions: '決定事項',
      decisionItem: '〈決まったこと〉', discussion: '議事内容', discussionText: '〈話し合われたこと〉',
      actions: '宿題（アクションアイテム）', task: '内容', owner: '担当', due: '期限', next: '次回予定',
    },
  },
  en: {
    gitignore: '# DocPresenter output',
    overview: 'Overview',
    purpose: 'Purpose',
    purposeText: 'This document describes the design of 〈the system or feature〉.',
    scope: 'Scope',
    scopeIn: 'This document covers the following.',
    scopeInItem: '〈What is in scope〉',
    scopeOut: 'The following is out of scope.',
    scopeOutItem: '〈What is out of scope〉',
    terms: 'Terms',
    termsText: 'The terms used in this document are listed in @tbl-glossary.',
    glossaryCaption: 'Glossary',
    revision: 'Revision history',
    revisionText: 'The Git history is the record of versions and changes. This table holds only **the numbers readers use to name a version**.',
    revisionHead: ['Version', 'Date', 'Changes'],
    firstRevision: 'First draft',
    glossary: 'Glossary (shared by several documents)',
    glossaryHead: ['Term', 'Meaning'],
    glossaryRow: ['〈Term〉', '〈Meaning〉'],
    agent: [
      '## DocPresenter design documents',
      '',
      'The design documents in `docs/` and `shared/` are written in the DocPresenter format.',
      'Before writing or changing one, read [.docpresenter/guide.md](.docpresenter/guide.md) and follow its rules.',
      'The `.dgm` (diagram) and `.table` (table) formats are specified in `.docpresenter/spec/`.',
    ],
    templateDocument: 'Design document (standard)',
    templateMinutes: 'Minutes',
    minutes: {
      template: 'Minutes', item: 'Item', content: 'Details', when: 'Date', where: 'Place', attendees: 'Attendees',
      absent: 'Absent', recorder: 'Minutes by', agenda: 'Agenda', agendaItem: '〈Topic〉', decisions: 'Decisions',
      decisionItem: '〈What was decided〉', discussion: 'Discussion', discussionText: '〈What was discussed〉',
      actions: 'Action items', task: 'Task', owner: 'Owner', due: 'Due', next: 'Next meeting',
    },
  },
};

/**
 * Minutes of a meeting: the meeting's particulars in a table, then the agenda,
 * what was decided, what was said, and what is to be done by whom and when.
 * No revision history: minutes are not revised, they are followed by the next.
 */
function minutes(answers: TemplateValues, words: Words): string {
  const m = words.minutes;
  return [
    '---',
    `template: ${m.template}`,
    `document: ${yamlText(answers.number)}`,
    `title: ${yamlText(answers.title)}`,
    `date: ${answers.today}`,
    'author: ""',
    'theme: default',
    'output: [html, pdf]',
    // Minutes are read from the top: no cover, no table of contents, however
    // many headings — and the editor opens them in its minutes mode.
    'kind: minutes',
    '---',
    '',
    `# ${answers.title}`,
    '',
    `| ${m.item} | ${m.content} |`,
    '| ---- | ---- |',
    `| ${m.when} | ${answers.today} 00:00–00:00 |`,
    `| ${m.where} |  |`,
    `| ${m.attendees} |  |`,
    `| ${m.absent} |  |`,
    `| ${m.recorder} |  |`,
    '',
    `## ${m.agenda}`,
    '',
    `1. ${m.agendaItem}`,
    '',
    `## ${m.decisions}`,
    '',
    `- ${m.decisionItem}`,
    '',
    `## ${m.discussion}`,
    '',
    `### ${m.agendaItem}`,
    '',
    m.discussionText,
    '',
    `## ${m.actions}`,
    '',
    `| No. | ${m.task} | ${m.owner} | ${m.due} |`,
    '| ---- | ---- | ---- | ---- |',
    '| 1 |  |  |  |',
    '',
    `## ${m.next}`,
    '',
    `- ${m.when}: `,
    `- ${m.where}: `,
    '',
  ].join('\n');
}

function firstDocument(answers: TemplateValues, words: Words, withGlossary: boolean): string {
  return [
    '---',
    `document: ${yamlText(answers.number)}`,
    `title: ${yamlText(answers.title)}`,
    'version: 0.1',
    'status: draft',
    'author: ""',
    `updated: ${answers.today}`,
    'theme: default',
    'output: [html, pdf]',
    // A table of contents at the front, however few the sections; `false` leaves it out.
    'contents: true',
    '---',
    '',
    `# ${answers.title}`,
    '',
    `## ${words.overview} {#sec-overview}`,
    '',
    `### ${words.purpose} {#sec-purpose}`,
    '',
    words.purposeText,
    '',
    `### ${words.scope} {#sec-scope}`,
    '',
    words.scopeIn,
    '',
    `- ${words.scopeInItem}`,
    '',
    words.scopeOut,
    '',
    `- ${words.scopeOutItem}`,
    '',
    ...(!withGlossary ? [] : [
      `### ${words.terms} {#sec-terms}`,
      '',
      words.termsText,
      '',
      `@import "${answers.root}shared/glossary.table" {#tbl-glossary caption="${words.glossaryCaption}"}`,
      '',
    ]),
    '---',
    '',
    `@import "${answers.name}/revision.md"`,
    '',
  ].join('\n');
}

function revision(answers: TemplateValues, words: Words): string {
  const [version, date, changes] = words.revisionHead;
  return [
    `## ${words.revision} {#sec-revision}`,
    '',
    words.revisionText,
    '',
    `| ${version} | ${date} | ${changes} |`,
    '|----|------------|------------------------------|',
    `| 0.1 | ${answers.today} | ${words.firstRevision} |`,
    '',
  ].join('\n');
}

function glossary(words: Words): string {
  const [term, meaning] = words.glossaryHead;
  const [someTerm, someMeaning] = words.glossaryRow;
  return [
    `# ${words.glossary}`,
    '',
    `| ${term} | ${meaning} |`,
    '|------|------|',
    `| ${someTerm} | ${someMeaning} |`,
    '',
    'style {',
    `  col:${term} { width: 30% }`,
    '}',
    '',
  ].join('\n');
}

function agentPointer(words: Words): string {
  return [MARKER, ...words.agent, ''].join('\n');
}

/** A frontmatter value that stays a string, whatever the author typed. */
function yamlText(value: string): string {
  return /^[^\s'"#:\-?[\]{},&*!|>%@`][^:#]*$/.test(value) && !/\s$/.test(value)
    ? value : JSON.stringify(value);
}

/** The repository's settings as `init` writes them: what the shipped behaviour is, spelled out to change. */
/**
 * The project's icon names, empty but for how to write them: a picture in the
 * repository given a name once, for every drawing to use.
 */
export function iconsTemplate(locale: Locale): string {
  return (locale === 'ja' ? [
    '# このプロジェクトのアイコン。リポジトリにある画像に名前を付け、図で使う。',
    '#',
    '# 書き方: 1 行に 1 つ、「名前: 画像のパス」。',
    '#   - パスはリポジトリのルートから書く（.png / .jpg / .gif / .webp / .svg）。',
    '#   - 名前に使えるのは英数字と _ - / . 。',
    '#',
    '# 図（.dgm）では、style で icon: 名前 と書くと使える。例:',
    '#   style {',
    '#     db { icon: main-db }',
    '#   }',
    '# キャンバスの「＋ 部品」にも「このプロジェクトのアイコン」として並ぶ。',
    '#',
    '# 例（# を外すと有効になる）:',
    '# main-db: assets/icons/db.png',
    '# logo:    assets/logo.svg',
  ] : [
    "# This project's icons: pictures in the repository, each given a name for drawings to use.",
    '#',
    '# One a line, "name: path to the picture".',
    "#   - The path is from the repository's root (.png / .jpg / .gif / .webp / .svg).",
    '#   - A name is letters, digits and _ - / . only.',
    '#',
    '# In a drawing (.dgm), write icon: name in its style. For example:',
    '#   style {',
    '#     db { icon: main-db }',
    '#   }',
    '# They are offered on the canvas under "+ Part", as this project\'s icons.',
    '#',
    '# For example (take the # away to use it):',
    '# main-db: assets/icons/db.png',
    '# logo:    assets/logo.svg',
  ]).join('\n') + '\n';
}

export function settingsTemplate(locale: Locale): string {
  return locale === 'ja' ? [
    '# DocPresenter のリポジトリ全体の設定。この作業場のすべての文書に効く。',
    '',
    '# 表紙（PDF・印刷の 1 ページ目）',
    '# 表紙は文書の最初の ## より前の部分（# の見出しとその下の行）で、中央に寄せて出す。',
    '# その下に front matter の欄を表で並べる。ここに書いた順に、書いたものだけを出す。',
    '#   - document          … 出す名前は決まったもの（文書番号）',
    '#   - reviewer: 承認者  … どの front matter の欄でも、名前を付けて出せる',
    '#   fields: []          … 表を出さない',
    'cover:',
    '  fields:',
    '    - document',
    '    - version',
    '    - status',
    '    - author',
    '    - updated',
    '',
    '# 画面の項目一覧（新しく作る表の列）',
    '# 書いた順に列を作る。「見出し: 役割」の役割を付けた列は、ツールが読み書きする。',
    '# 役割: category（分類） number（No） id（ID） name（項目名） type（型） required（必須） align（寄せ）',
    '# 役割の無い列（桁数など）は空のまま作り、チームが埋める。見出しを変えても役割で読める。',
    '# 書かなければ、同梱の列（分類・No・ID・項目名・型・必須・寄せ・初期値・説明）で作る。',
    '# items:',
    '#   columns:',
    '#     - 分類: category',
    '#     - No: number',
    '#     - ID: id',
    '#     - 論理名: name',
    '#     - 型: type',
    '#     - 桁数',
    '#     - 必須: required',
    '#     - 寄せ: align',
    '#     - 説明',
    '',
  ].join('\n') : [
    '# DocPresenter settings for the whole repository: every document in it.',
    '',
    '# The cover (the first page of a PDF or a print)',
    '# The cover is what a document writes before its first ## (its # heading and',
    '# the lines under it), centred. Under it the front matter fields are listed,',
    '# in the order written here, and only those.',
    '#   - document            ... listed under its shipped name',
    '#   - reviewer: Approver  ... any front matter field, under the name given',
    '#   fields: []            ... no table',
    'cover:',
    '  fields:',
    '    - document',
    '    - version',
    '    - status',
    '    - author',
    '    - updated',
    '',
    '# A screen\'s item table (the columns a new one has)',
    '# Columns in the order written. A "heading: role" column is read and written',
    '# by the tool; roles: category number id name type required align. A column',
    '# with no role (length, say) is made empty for the team to fill. Without this',
    '# the shipped columns are used.',
    '# items:',
    '#   columns:',
    '#     - Category: category',
    '#     - No: number',
    '#     - ID: id',
    '#     - Logical name: name',
    '#     - Type: type',
    '#     - Length',
    '#     - Required: required',
    '',
  ].join('\n');
}
