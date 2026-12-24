// What arrives on the canvas from outside it: a picture pasted or dropped, and
// the shapes copied on a canvas pasted back.
//
// Both come by the same key, so the browser's own paste says which it is. The
// listeners are the document's, one set however often the canvas is built
// again, and speak to the canvas that is there now: a picture takes a moment
// to be written, and the canvas that asked may be gone by then.

/** A picture's bytes, and what is known about it. */
export interface BroughtPicture {
  readonly bytes: Uint8Array;
  /** What it was called where it came from; a pasted one may only be `image.png`. */
  readonly name: string;
  readonly type: string;
}

export interface PicturePlace {
  /** The middle of where it was dropped, in the drawing's own coordinates. */
  readonly middle?: { readonly x: number; readonly y: number } | undefined;
}

/** The canvas as these listeners need it. */
export interface CanvasPort {
  readonly stage: HTMLElement;
  /** The host's own way of writing a picture; without it pictures are left to the page. */
  readonly takes: boolean;
  readonly bring: (file: File, place: PicturePlace) => void;
  /** Copies what is picked, answering with its words; undefined when nothing is. */
  readonly copy: () => string | undefined;
  /** Pastes the shapes copied last; false when there are none. */
  readonly paste: () => boolean;
}

const ports = new WeakMap<Document, CanvasPort>();

/** How long a paste is waited for before the shapes are pasted without one. */
const WAIT = 400;
let due: ReturnType<typeof setTimeout> | undefined;
/** Until when a paste that comes after all is the one already done. */
let doneUntil = 0;

/** The canvas on the page now, if it is still on it. */
export function canvasNow(owner: Document): CanvasPort | undefined {
  const port = ports.get(owner);
  return port?.stage.isConnected ? port : undefined;
}

export function listenOn(owner: Document, port: CanvasPort): void {
  const first = !ports.has(owner);
  ports.set(owner, port);
  if (!first) return;
  // Before the page's own: a picture pasted on the canvas is the drawing's,
  // not the document's round it.
  owner.addEventListener('paste', event => onPaste(owner, event), true);
  owner.addEventListener('copy', event => {
    const words = focused(owner)?.copy();
    if (words === undefined) return;
    // Something of ours on the clipboard, so that a picture copied before the
    // shapes is not what the next paste finds there.
    event.clipboardData?.setData('text/plain', words);
    event.preventDefault();
  }, true);
}

/** The canvas, when the keyboard is on it and not in a box on it. */
function focused(owner: Document): CanvasPort | undefined {
  const port = canvasNow(owner);
  const active = owner.activeElement;
  if (!port || !active || !port.stage.contains(active)) return undefined;
  return active.matches('input, textarea, select, [contenteditable="true"]') ? undefined : port;
}

/**
 * Ctrl+V was pressed. The paste that follows does the work; where none comes —
 * a browser with an empty clipboard sends none — the shapes are pasted anyway.
 */
export function expectPaste(owner: Document): void {
  clearTimeout(due);
  due = setTimeout(() => {
    due = undefined;
    if (canvasNow(owner)?.paste()) doneUntil = Date.now() + 2000;
  }, WAIT);
}

function onPaste(owner: Document, event: ClipboardEvent): void {
  const port = focused(owner);
  if (!port) return;
  clearTimeout(due);
  due = undefined;
  const late = Date.now() < doneUntil;
  doneUntil = 0;
  const file = pictureIn(event.clipboardData);
  if (!late && file && port.takes) port.bring(file, {});
  else if (!late && !port.paste()) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

export function pictureIn(data: DataTransfer | null): File | undefined {
  return [...data?.files ?? []].find(one => one.type.startsWith('image/'));
}

/** Whether a drag is carrying a picture: until it is dropped only its kind can be read. */
export function carriesPicture(data: DataTransfer | null): boolean {
  return [...data?.items ?? []].some(one => one.kind === 'file' && one.type.startsWith('image/'));
}

const KINDS = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;

export async function readPicture(file: File): Promise<BroughtPicture | undefined> {
  if (!KINDS.test(file.type)) return undefined;
  return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name, type: file.type };
}

/** Asks for a picture with the browser's own window, for a host with none of its own. */
export function askForPicture(owner: Document): Promise<File | undefined> {
  return new Promise(done => {
    const input = owner.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml';
    input.addEventListener('change', () => done(input.files?.[0]));
    input.addEventListener('cancel', () => done(undefined));
    input.click();
  });
}

interface Size { readonly width: number; readonly height: number }

/** A picture's size on the drawing: its own, brought down to `most` in its own proportions. */
export function fitPicture(own: Size | undefined, most: Size): Size {
  if (!own || own.width <= 0 || own.height <= 0) return { width: Math.round(most.width / 2), height: Math.round(most.height / 2) };
  const by = Math.min(1, most.width / own.width, most.height / own.height);
  return { width: Math.max(16, Math.round(own.width * by)), height: Math.max(16, Math.round(own.height * by)) };
}

/** The size a picture says it has; undefined when it cannot be shown, or takes too long. */
export function sizeOfPicture(owner: Document, url: string | undefined): Promise<Size | undefined> {
  if (url === undefined) return Promise.resolve(undefined);
  return new Promise(done => {
    const image = owner.createElement('img');
    const timer = setTimeout(() => done(undefined), 3000);
    const finish = (size: Size | undefined): void => { clearTimeout(timer); done(size); };
    image.addEventListener('load', () => finish({ width: image.naturalWidth, height: image.naturalHeight }));
    image.addEventListener('error', () => finish(undefined));
    image.src = url;
  });
}
