import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Parse a Cloudflare Pages `_headers` file into { pattern, headers, detached } blocks. */
export function parsePagesHeaders(text: string): { pattern: string; headers: Record<string, string>; detached: string[] }[] {
  const blocks: { pattern: string; headers: Record<string, string>; detached: string[] }[] = [];
  let current: { pattern: string; headers: Record<string, string>; detached: string[] } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(raw)) {
      current = { pattern: line.trim(), headers: {}, detached: [] };
      blocks.push(current);
      continue;
    }
    if (!current) throw new Error(`header line has no pattern: ${line}`);
    const detach = /^\s+!\s+(.+?)\s*$/.exec(line);
    if (detach) {
      current.detached.push(detach[1].trim());
      continue;
    }
    const set = /^\s+([^:]+):\s*(.*)$/.exec(line);
    if (!set) throw new Error(`bad header line: ${line}`);
    current.headers[set[1].trim()] = set[2];
  }
  return blocks;
}

function effective(blocks: ReturnType<typeof parsePagesHeaders>, path: string) {
  const headers: Record<string, string> = {};
  const detached = new Set<string>();
  for (const block of blocks) {
    if (!matches(block.pattern, path)) continue;
    for (const name of block.detached) {
      delete headers[name];
      detached.add(name);
    }
    Object.assign(headers, block.headers);
  }
  return { headers, detached };
}

function matches(pattern: string, path: string): boolean {
  if (pattern === path) return true;
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -1); // keep trailing slash
    return path.startsWith(prefix) || path === pattern.slice(0, -2);
  }
  if (pattern === "/*" || pattern === "*") return true;
  return false;
}

describe("Pages anti-framing headers", () => {
  const file = readFileSync(resolve(import.meta.dirname, "../public/_headers"), "utf8");
  const blocks = parsePagesHeaders(file);

  it("locks ordinary app pages to same-origin framing", () => {
    for (const path of ["/", "/identity/", "/share/", "/person/", "/provenpen/", "/provengrid/", "/provendeck/", "/provensign/", "/proofpen/", "/proofgrid/", "/trepen/", "/tregrid/", "/provendeploy/"]) {
      const { headers } = effective(blocks, path);
      expect(headers["X-Frame-Options"], path).toBe("SAMEORIGIN");
      expect(headers["Content-Security-Policy"], path).toMatch(/frame-ancestors 'self'/);
      expect(headers["Content-Security-Policy"], path).toMatch(/base-uri 'self'/);
      expect(headers["Content-Security-Policy"], path).toMatch(/object-src 'none'/);
      expect(headers["X-Content-Type-Options"], path).toBe("nosniff");
    }
  });

  it("never blocks WebHID/WebUSB or the page's own scripts on /provendeploy/ (Ledger connect)", () => {
    for (const path of ["/provendeploy/", "/provendeploy/index.html"]) {
      const { headers } = effective(blocks, path);
      const pp = headers["Permissions-Policy"] ?? "";
      for (const feature of ["hid", "usb"]) expect(pp, `${path} ${feature}`).not.toMatch(new RegExp(`${feature}=\\(\\)`));
      const csp = headers["Content-Security-Policy"] ?? "";
      expect(csp, path).not.toMatch(/(^|;)\s*(default-src|script-src|connect-src)/);
    }
  });

  it("lets third-party dApps embed /wallet/ (no frame-ancestors or X-Frame-Options)", () => {
    for (const path of ["/wallet", "/wallet/", "/wallet/index.html"]) {
      const { headers } = effective(blocks, path);
      expect(headers["X-Frame-Options"], path).toBeUndefined();
      expect(headers["Content-Security-Policy"], path).not.toMatch(/frame-ancestors/);
      expect(headers["Content-Security-Policy"], path).toMatch(/base-uri 'self'/);
      expect(headers["Content-Security-Policy"], path).toMatch(/form-action 'none'/);
    }
  });
});
