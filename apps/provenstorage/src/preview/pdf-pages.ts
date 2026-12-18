/** Count PDF pages from `/Type /Page` objects. `/Type /Pages` is the tree, not a page. */
export function pdfPageCount(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.byteLength, 2 * 1024 * 1024)));
  const matches = text.match(/\/Type\s*\/Page(?!s)/g);
  return matches?.length ?? 0;
}
