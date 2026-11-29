// What a new drawing holds before the author writes anything.
//
// Every shell makes these files — the editor, VS Code, the command line — and
// the drawing side has to be able to make one alone, so it is here.

import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { DIAGRAM_MESSAGES } from './messages.js';

/**
 * The ways a drawing is laid out: by its connections, by its connections in
 * lanes, or by hand.
 */
export type DiagramKind = 'flow' | 'swim' | 'free';

/**
 * A new drawing. A `flow` starts as a start, a step and an end joined up, laid
 * out from its connections; a `swim` as two lanes, one step after another,
 * crossing from one lane to the other; a `free` as one shape pinned where it stands.
 */
export function starterDiagram(kind: DiagramKind, locale: Locale = DEFAULT_LOCALE): string {
  const t = DIAGRAM_MESSAGES.in(locale);
  if (kind === 'free') {
    return `free {\n  a [${t('diagram.starter.shape')}]\n}\n\nlayout {\n  a @ (40, 40) 160x60\n}\n`;
  }
  if (kind === 'swim') {
    return [
      'swim {',
      `  lane lane1 "${t('diagram.starter.lane', { n: 1 })}" {`,
      `    begin  ([${t('diagram.starter.begin')}])`,
      `    step1  [${t('diagram.starter.step')}]`,
      '  }',
      '',
      `  lane lane2 "${t('diagram.starter.lane', { n: 2 })}" {`,
      '',
      '',
      `    step2  [${t('diagram.starter.step')}]`,
      `    finish ([${t('diagram.starter.finish')}])`,
      '  }',
      '',
      '  begin --> step1',
      '  step1 --> step2',
      '  step2 --> finish',
      '}',
      '',
    ].join('\n');
  }
  return [
    'flow {',
    `  begin  ([${t('diagram.starter.begin')}])`,
    `  step1  [${t('diagram.starter.step')}]`,
    `  finish ([${t('diagram.starter.finish')}])`,
    '',
    '  begin --> step1',
    '  step1 --> finish',
    '}',
    '',
  ].join('\n');
}
