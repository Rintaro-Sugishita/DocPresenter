// A picture's bytes: out of its data URL, and how large it says it is.

/** A `data:` URL of a picture a .pptx can hold. */
export function dataUrl(value: string): { bytes: Uint8Array; extension: string } | undefined {
  const comma = value.indexOf(',');
  if (!value.startsWith('data:') || comma < 0) return undefined;
  const type = value.slice(5, comma).split(';')[0] ?? '';
  const extension = type === 'image/jpeg' ? 'jpg' : type.slice(type.indexOf('/') + 1);
  if (!/^(png|jpg|gif)$/.test(extension)) return undefined;
  return { bytes: decode(value.slice(comma + 1)), extension };
}

function decode(base64: string): Uint8Array {
  const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array((clean.length * 3) >> 2);
  let at = 0;
  let buffer = 0;
  let bits = 0;
  for (const character of clean) {
    buffer = (buffer << 6) | CHARS.indexOf(character);
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    out[at++] = (buffer >> bits) & 0xff;
  }
  return out.slice(0, at);
}

/** A picture's own size in pixels, read from its header; undefined for one a .pptx cannot hold. */
export function pictureSize(value: string): { width: number; height: number } | undefined {
  const decoded = dataUrl(value);
  if (!decoded) return undefined;
  const { bytes, extension } = decoded;
  const at = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = (width: number, height: number): { width: number; height: number } | undefined =>
    (width > 0 && height > 0 ? { width, height } : undefined);
  if (extension === 'png') return bytes.length < 24 ? undefined : size(at.getUint32(16), at.getUint32(20));
  if (extension === 'gif') return bytes.length < 10 ? undefined : size(at.getUint16(6, true), at.getUint16(8, true));
  // JPEG: a run of segments, the frame header (SOF) among them holding the size.
  for (let i = 2; i + 9 < bytes.length && bytes[i] === 0xff;) {
    const marker = bytes[i + 1]!;
    const length = at.getUint16(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return size(at.getUint16(i + 7), at.getUint16(i + 5));
    }
    i += 2 + length;
  }
  return undefined;
}
