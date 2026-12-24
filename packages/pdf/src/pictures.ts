// Pictures made ready for the PDF.
//
// A PDF holds PNG and JPEG and nothing else a browser shows. The page is
// already in a browser when it is measured, so anything else — SVG, WebP, GIF —
// is painted there and handed over as a PNG.

/** What the writer puts in as it is. */
export function isPdfPicture(url: string): boolean {
  return /^data:image\/(png|jpe?g)[;,]/i.test(url);
}

/** How fine a picture with no pixels of its own is painted, along its longer side. */
const FINE = 1600;

/**
 * Repaints as PNG each picture under `root` that a PDF cannot hold, in the
 * drawings and in the text. One that cannot be painted is left, and the
 * measuring says so.
 */
export async function flattenPictures(root: HTMLElement): Promise<void> {
  const painted = new Map<string, Promise<string | undefined>>();
  const paint = (url: string): Promise<string | undefined> => {
    const known = painted.get(url) ?? png(root.ownerDocument, url).catch(() => undefined);
    painted.set(url, known);
    return known;
  };
  const wanted = (url: string): boolean => url.startsWith('data:image/') && !isPdfPicture(url);
  await Promise.all([
    ...[...root.querySelectorAll<SVGImageElement>('svg image')].map(async image => {
      const url = image.href.baseVal;
      const now = wanted(url) ? await paint(url) : undefined;
      if (now !== undefined) image.setAttribute('href', now);
    }),
    ...[...root.querySelectorAll('img')].map(async image => {
      const now = wanted(image.src) ? await paint(image.src) : undefined;
      if (now === undefined) return;
      // The size it is laid out at is its own, not that of the finer repaint.
      const { width, height } = image.getBoundingClientRect();
      if (width > 0 && height > 0) Object.assign(image.style, { width: `${width}px`, height: `${height}px` });
      image.src = now;
      await image.decode().catch(() => undefined);
    }),
  ]);
}

async function png(owner: Document, url: string): Promise<string | undefined> {
  const image = owner.createElement('img');
  image.src = url;
  await image.decode();
  const { naturalWidth: width, naturalHeight: height } = image;
  if (width === 0 || height === 0) return undefined;
  const scale = /^data:image\/svg/i.test(url) ? Math.max(1, FINE / Math.max(width, height)) : 1;
  const canvas = owner.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const pen = canvas.getContext('2d');
  if (!pen) return undefined;
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
