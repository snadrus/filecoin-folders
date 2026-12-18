import { describe, expect, it } from "vitest";
import { buildPreview } from "../src/preview/build.js";
import { previewBodyHtml } from "../src/preview/body.js";
import { imageSize } from "../src/preview/image-size.js";

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes[16] = (width >>> 24) & 255;
  bytes[17] = (width >>> 16) & 255;
  bytes[18] = (width >>> 8) & 255;
  bytes[19] = width & 255;
  bytes[20] = (height >>> 24) & 255;
  bytes[21] = (height >>> 16) & 255;
  bytes[22] = (height >>> 8) & 255;
  bytes[23] = height & 255;
  return bytes;
}

describe("imageSize", () => {
  it("reads a PNG header", () => {
    expect(imageSize(png(8, 5))).toEqual({ width: 8, height: 5 });
  });

  it("reads a GIF screen", () => {
    const bytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 4, 0, 6, 0]);
    expect(imageSize(bytes)).toEqual({ width: 4, height: 6 });
  });

  it("reads a JPEG frame", () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x02, 0x00, 0x03, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9]);
    expect(imageSize(bytes)).toEqual({ width: 3, height: 2 });
  });

  it("leaves a webp unmeasured", () => {
    expect(imageSize(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBeNull();
  });

  it("shows the size under an image preview", () => {
    const preview = buildPreview("dot.png", "image/png", png(1, 1));
    expect(preview.width).toBe(1);
    expect(preview.height).toBe(1);
    expect(previewBodyHtml(preview)).toContain('data-testid="preview-dimensions">1 × 1');
  });
});
