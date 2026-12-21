export interface ImageSize {
  width: number;
  height: number;
}

function u16(bytes: Uint8Array, offset: number, little: boolean): number {
  const a = bytes[offset] ?? 0;
  const b = bytes[offset + 1] ?? 0;
  return little ? a | (b << 8) : (a << 8) | b;
}

function u32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) * 0x1000000) + ((bytes[offset + 1] ?? 0) << 16) + ((bytes[offset + 2] ?? 0) << 8) + (bytes[offset + 3] ?? 0);
}

function ok(width: number, height: number): ImageSize | null {
  if (!width || !height || width > 100_000 || height > 100_000) return null;
  return { width, height };
}

function jpegSize(bytes: Uint8Array): ImageSize | null {
  let index = 2;
  while (index + 8 < bytes.length) {
    if (bytes[index] !== 0xff) return null;
    const marker = bytes[index + 1] ?? 0;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      index += 2;
      continue;
    }
    const length = u16(bytes, index + 2, false);
    if (length < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return ok(u16(bytes, index + 7, false), u16(bytes, index + 5, false));
    }
    index += 2 + length;
  }
  return null;
}

/** Width and height of a PNG, GIF, or JPEG. Other images stay unmeasured. */
export function imageSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return ok(u32(bytes, 16), u32(bytes, 20));
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return ok(u16(bytes, 6, true), u16(bytes, 8, true));
  }
  if (bytes.length >= 10 && bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSize(bytes);
  return null;
}
