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

  it("routes by Host/path only: /mainnet goes to the mainnet DO, root and fast-cal stay Calibration", async () => {
    const worker = (await import("../sponsor/worker.js")).default;
    const seen: string[] = [];
    const cal = { fetch: (request: Request) => { seen.push(`cal:${new URL(request.url).pathname}`); return Promise.resolve(new Response("cal")); } };
    const main = { fetch: (request: Request) => { seen.push(`main:${new URL(request.url).pathname}`); return Promise.resolve(new Response("main")); } };
    const env = {
      SPONSOR: { idFromName: () => "cal", get: () => cal },
      SPONSOR_MAINNET: { idFromName: () => "main", get: () => main },
    } as never;
    const post = (url: string, body: object) => worker.fetch(new Request(url, { method: "POST", body: JSON.stringify(body) }), env);
    expect(await (await post("https://fast.scionbase.ai/checkout", { chainId: 314, network: "mainnet" })).text()).toBe("cal");
    expect(await (await post("https://fast.scionbase.ai/mainnet/checkout", { chainId: 314159, network: "calibration" })).text()).toBe("main");
    expect(await (await post("https://fast.scionbase.ai/mainnet/stripe/webhook", { livemode: false })).text()).toBe("main");
    expect(await (await post("https://fast.scionbase.ai/stripe/webhook", { livemode: true })).text()).toBe("cal");
    expect(await (await post("https://fast-cal.scionbase.ai/mainnet/stripe/webhook", { livemode: true })).text()).toBe("cal");
    expect(seen).toEqual(["cal:/checkout", "main:/checkout", "main:/stripe/webhook", "cal:/stripe/webhook", "cal:/mainnet/stripe/webhook"]);
  });
});
