// The window a colour is mixed in: a field of lightness and saturation, a bar
// of hues, the numbers, and the colours used before. One at a time per page.

import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { colourOf, hexOf, hsvOf, normalColour, rgbOf, type Hsv } from '../colours.js';
import { DIAGRAM_MESSAGES } from '../messages.js';

export interface ColourPickerOptions {
  readonly owner: Document;
  /** What the colour is for, as the window's title. */
  readonly title: string;
  readonly initial: string | undefined;
  readonly recent: readonly string[];
  readonly used: readonly string[];
  readonly locale?: Locale | undefined;
  readonly onPick: (colour: string) => void;
  /** Called however it closes, for the keyboard to go back where it was. */
  readonly onClose?: () => void;
}

const open = new WeakMap<Document, () => void>();

export function openColourPicker(options: ColourPickerOptions): void {
  const { owner } = options;
  open.get(owner)?.();
  const t = DIAGRAM_MESSAGES.in(options.locale ?? DEFAULT_LOCALE);
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] => {
    const node = owner.createElement(tag);
    node.className = className;
    return node;
  };
  const was = options.initial === undefined ? undefined : normalColour(options.initial);
  let now: Hsv = hsvOf(was ?? '#1f5fa8');
  // The colour as it was given: through hue and back, a colour can come out one off.
  let exact: string = was ?? '#1f5fa8';

  const back = make('div', 'dp-colour-back');
  const box = make('div', 'dp-colour');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', options.title);
  const title = make('div', 'dp-colour-title');
  title.textContent = options.title;

  // The gradients are the colours themselves, so they are set here and not in
  // the style sheet, whose colours the dark screen turns round.
  const field = make('div', 'dp-colour-field');
  field.tabIndex = 0;
  field.setAttribute('role', 'slider');
  field.setAttribute('aria-label', t('diagram.colour.field'));
  const dot = make('span', 'dp-colour-dot');
  field.append(dot);
  const hue = make('input', 'dp-colour-hue');
  hue.type = 'range';
  hue.min = '0';
  hue.max = '360';
  hue.setAttribute('aria-label', t('diagram.colour.hue'));
  hue.style.background = 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)';

  const numbers = make('div', 'dp-colour-numbers');
  const sample = make('span', 'dp-colour-sample');
  const labelled = (label: string, input: HTMLInputElement): HTMLElement => {
    const node = make('label', 'dp-colour-number');
    node.append(owner.createTextNode(label), input);
    return node;
  };
  const hex = make('input', 'dp-colour-hex');
  hex.spellcheck = false;
  hex.maxLength = 7;
  const channels = ['R', 'G', 'B'].map(name => {
    const input = make('input', 'dp-colour-channel');
    input.type = 'number';
    input.min = '0';
    input.max = '255';
    input.dataset['channel'] = name;
    return input;
  });
  numbers.append(sample, labelled('HEX', hex), ...channels.map(one => labelled(one.dataset['channel']!, one)));

  const show = (except?: HTMLElement): void => {
    field.style.background = 'linear-gradient(to top, #000, transparent), '
      + `linear-gradient(to right, #fff, ${colourOf({ h: now.h, s: 1, v: 1 })})`;
    dot.style.left = `${now.s * 100}%`;
    dot.style.top = `${(1 - now.v) * 100}%`;
    hue.value = String(Math.round(now.h));
    sample.style.background = exact;
    field.setAttribute('aria-valuetext', exact);
    if (except !== hex) hex.value = exact;
    hex.removeAttribute('aria-invalid');
    rgbOf(exact).forEach((value, i) => { if (except !== channels[i]) channels[i]!.value = String(value); });
  };
  const mix = (next: Hsv): void => { now = next; exact = colourOf(next); show(); };
  const take = (colour: string, except?: HTMLElement): void => {
    exact = colour;
    const next = hsvOf(colour);
    // Black and the greys have no hue; the bar stays where it was.
    now = next.s === 0 ? { ...next, h: now.h } : next;
    show(except);
  };

  const at = (event: PointerEvent): void => {
    const area = field.getBoundingClientRect();
    const share = (value: number): number => Math.max(0, Math.min(1, value));
    mix({
      h: now.h,
      s: share((event.clientX - area.left) / area.width),
      v: 1 - share((event.clientY - area.top) / area.height),
    });
  };
  field.addEventListener('pointerdown', event => {
    event.preventDefault();
    field.focus();
    field.setPointerCapture(event.pointerId);
    at(event);
  });
  field.addEventListener('pointermove', event => { if (field.hasPointerCapture(event.pointerId)) at(event); });
  field.addEventListener('keydown', event => {
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[event.key];
    if (!step) return;
    event.preventDefault();
    const by = event.shiftKey ? 0.1 : 0.01;
    const share = (value: number): number => Math.max(0, Math.min(1, value));
    mix({ h: now.h, s: share(now.s + step[0] * by), v: share(now.v + step[1] * by) });
  });
  hue.addEventListener('input', () => mix({ ...now, h: Number(hue.value) }));
  hex.addEventListener('input', () => {
    const colour = normalColour(hex.value);
    if (colour) take(colour, hex);
    else hex.setAttribute('aria-invalid', 'true');
  });
  for (const input of channels) {
    input.addEventListener('input', () => take(hexOf(channels.map(one => Number(one.value))), input));
  }

  const swatches = (label: string, colours: readonly string[]): HTMLElement[] => {
    if (colours.length === 0) return [];
    const head = make('div', 'dp-colour-head');
    head.textContent = label;
    const row = make('div', 'dp-colour-swatches');
    for (const colour of colours) {
      const button = make('button', 'dp-colour-swatch');
      button.type = 'button';
      button.title = colour;
      button.setAttribute('aria-label', colour);
      button.style.background = colour;
      button.addEventListener('click', () => take(colour));
      button.addEventListener('dblclick', () => { take(colour); choose(); });
      row.append(button);
    }
    return [head, row];
  };

  const buttons = make('div', 'dp-colour-buttons');
  const cancel = make('button', 'dp-colour-cancel');
  cancel.type = 'button';
  cancel.textContent = t('diagram.colour.cancel');
  const done = make('button', 'dp-colour-done');
  done.type = 'button';
  done.textContent = t('diagram.colour.done');
  buttons.append(cancel, done);

  const close = (): void => {
    open.delete(owner);
    back.remove();
    options.onClose?.();
  };
  const choose = (): void => {
    if (hex.getAttribute('aria-invalid') === 'true') { hex.focus(); return; }
    close();
    options.onPick(exact);
  };
  cancel.addEventListener('click', close);
  done.addEventListener('click', choose);
  back.addEventListener('pointerdown', event => { if (event.target === back) close(); });
  // The page's own keys (Delete, the arrows, Escape) are not this window's.
  back.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName !== 'BUTTON') { event.preventDefault(); choose(); }
    if (event.key === 'Tab') {
      const stops = [...box.querySelectorAll<HTMLElement>('[tabindex], input, button')];
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
      if (owner.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
      }
    }
  });

  box.append(title, field, hue, numbers,
    ...swatches(t('diagram.colour.recent'), options.recent),
    ...swatches(t('diagram.colour.used'), options.used), buttons);
  back.append(box);
  owner.body.append(back);
  open.set(owner, close);
  show();
  hex.focus();
  hex.select();
}
