// @vitest-environment node
// R-SPN-07: a Durable Object reset (deploy) must reach the browser as a retryable 503 with CORS headers and Retry-After,
// not as Cloudflare's CORS-less error page.
import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

describe("sponsor worker front door", () => {
  it("R-SPN-07: answers 503 with CORS and Retry-After when the Durable Object is reset mid-request", async () => {
    const worker = (await import("../sponsor/worker.js")).default;
    const reset = { fetch: () => Promise.reject(new Error("Durable Object reset because its code was updated.")) };
    const ns = { idFromName: () => "id", get: () => reset };
    for (const path of ["/execute", "/mainnet/execute"]) {
      const response = await worker.fetch(new Request(`https://fast.scionbase.ai${path}`, { method: "POST", body: "{}" }), { SPONSOR: ns, SPONSOR_MAINNET: ns } as never);
      expect(response.status).toBe(503);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("retry-after")).toBe("2");
    }
    const preflight = await worker.fetch(new Request("https://fast.scionbase.ai/execute", { method: "OPTIONS" }), { SPONSOR: ns, SPONSOR_MAINNET: ns } as never);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
  });
});
