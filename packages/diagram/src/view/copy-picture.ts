// A drawing on the page, put on the clipboard as a PNG.
//
// The drawing on screen is styled by the page: the theme's rules, the
// workspace's own theme. A picture has no page round it, so what the page
// says of each element is written on a copy of it. The copy is measured light,
// as a printed or exported drawing is, whatever the screen is set to.

import { DARK_CLASS } from '@docpresenter/base';

/** Everything a theme can say of a drawing that a picture has to keep. */
const LOOKS = [
  'display', 'visibility', 'opacity', 'color',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset',
  'stroke-linecap', 'stroke-linejoin', 'paint-order', 'stop-color', 'stop-opacity',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline',
  'text-decoration', 'white-space',
] as const;

/** What an editor puts over a drawing: not the drawing. */
const CHROME = '.dp-canvas-overlay, .dp-canvas-ghost, .dp-source-picked';

/** The largest side a browser draws; past it the picture comes out empty. */
const LARGEST = 16384;

/** The drawing as an SVG that needs no page: every look written on it, its pictures inside it. */
export async function standaloneCopy(svg: SVGSVGElement): Promise<{ svg: string; width: number; height: number }> {
  const owner = svg.ownerDocument;
  const view = owner.defaultView!;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const root = owner.documentElement;
  const dark = root.classList.contains(DARK_CLASS);
  // Light and back again before anything is painted: the screen never shows it.
  if (dark) root.classList.remove(DARK_CLASS);
  try {
    const from = [svg, ...svg.querySelectorAll('*')];
    const to = [copy, ...copy.querySelectorAll('*')];
    from.forEach((element, at) => {
      const looks = view.getComputedStyle(element);
      (to[at] as SVGElement).setAttribute('style', LOOKS.map(name => `${name}:${looks.getPropertyValue(name)}`).join(';'));
    });
  } finally {
    if (dark) root.classList.add(DARK_CLASS);
  }
  for (const node of copy.querySelectorAll(CHROME)) node.remove();
  // A drawing's tooltips and what is not shown are weight, not picture.
  for (const node of copy.querySelectorAll('title')) node.remove();

  const area = svg.viewBox.baseVal;
  const width = area.width || svg.getBoundingClientRect().width;
  const height = area.height || svg.getBoundingClientRect().height;
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  copy.removeAttribute('class');
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  await Promise.all([...copy.querySelectorAll('image')].map(async image => {
    const href = image.getAttribute('href') ?? image.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    if (!href || href.startsWith('data:')) return;
    const data = await dataUrlOf(owner, href);
    if (data) image.setAttribute('href', data); else image.remove();
  }));
  return { svg: new view.XMLSerializer().serializeToString(copy), width, height };
}

/** The drawing as a PNG, twice its own size so that it stays sharp on a slide, on white. */
export async function drawingPng(svg: SVGSVGElement, scale = 2): Promise<Blob> {
  const owner = svg.ownerDocument;
  const made = await standaloneCopy(svg);
  const fitted = Math.min(scale, LARGEST / Math.max(made.width, made.height));
  const picture = await loaded(owner, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(made.svg)}`);
  const canvas = owner.createElement('canvas');
  canvas.width = Math.max(1, Math.round(made.width * fitted));
  canvas.height = Math.max(1, Math.round(made.height * fitted));
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('empty picture'))), 'image/png');
  });
}

/** Puts the drawing on the clipboard as a picture. Rejects when it could not. */
export async function copyDrawing(svg: SVGSVGElement): Promise<void> {
  const view = svg.ownerDocument.defaultView!;
  // The picture is handed over as a promise: a browser lets a page write the
  // clipboard only straight after a press, and drawing it takes a moment.
  await view.navigator.clipboard.write([new view.ClipboardItem({ 'image/png': drawingPng(svg) })]);
}

function loaded(owner: Document, url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = owner.createElement('img');
    // A picture of the workspace comes from another origin inside VS Code, and
    // without asking, a canvas it was drawn on could not be read back.
    if (!url.startsWith('data:')) image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('unreadable picture'));
    image.src = url;
  });
}

async function dataUrlOf(owner: Document, url: string): Promise<string | undefined> {
  try {
    const image = await loaded(owner, url);
    const canvas = owner.createElement('canvas');
    canvas.width = image.naturalWidth || 256;
    canvas.height = image.naturalHeight || 256;
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch { return undefined; }
}
