import { afterEach, describe, expect, it, vi } from "vitest";
import { DriveApp } from "../src/drive-app.js";
import { openMockSession } from "../src/session.js";
import { loadOps, newOp, OPS_CHANNEL, upsertOp } from "../src/ops.js";

async function mount(extra: Record<string, unknown> = {}) {
  const session = await openMockSession();
  const root = document.createElement("div");
  document.body.appendChild(root);
  const app = new DriveApp({
    volume: session.volume,
    owner: session.owner,
    chain: "calibration",
    encrypted: false,
    volumeName: session.volumeName,
    cas: session.cas,
    felarumiUrl: "https://felarumi.example",
    felanumioUrl: "https://felanumio.example",
    ...extra,
  });
  app.mount(root);
  await app.settled;
  return { app, root, session };
}

const doc = (text: string, title: string) => JSON.stringify({ v: 1, type: "doc", title, content: [{ type: "paragraph", text }] });

function save(path: string, title: string, content: string) {
  upsertOp(newOp({ id: "fel:" + path, kind: "fel-save", label: title, path, name: path.slice(1), title, content, stage: "queued", mime: "application/json", size: content.length }));
  new BroadcastChannel(OPS_CHANNEL).postMessage({ kind: "fel-save" });
}

describe("demo-pass fixes", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("an editor retitle after the first save renames the file even when the old bytes are not readable yet", async () => {
    const { session } = await mount();
    const path = "/Untitled document.pspen";
    save(path, "First", doc("one", "First"));
    await expect.poll(() => loadOps().some((op) => op.id === "fel:" + path), { timeout: 8_000 }).toBe(false);
    expect(new TextDecoder().decode(await session.volume.get("/First.pspen"))).toContain("one");
    // The provider has not confirmed the first piece yet: reading the old file's bytes fails.
    const get = session.volume.get.bind(session.volume);
    session.volume.get = async (p: string) => {
      if (p === "/First.pspen") throw new Error("piece not available from the provider yet");
      return get(p);
    };
    save(path, "Second", doc("two", "Second"));
    await expect.poll(() => loadOps().some((op) => op.id === "fel:" + path), { timeout: 8_000 }).toBe(false);
    const names = (await session.volume.ls("/")).map((item) => item.name);
    expect(names).toContain("Second.pspen");
    expect(names).not.toContain("First.pspen");
  });

  it("opening the wallet menu re-reads the panel instead of showing cached numbers", async () => {
    const onSetupAction = vi.fn(async () => undefined);
    const { app, root } = await mount({ onSetupAction });
    // A panel makes the menu show pieces and credits.
    (app as unknown as { panel: unknown }).panel = { address: app.owner, datasets: [], selectedDatasetId: "", deposit: "1", fil: "0", usdfc: "0", ens: "", sessionExpiry: "", paymentsReady: true, sessionReady: false };
    root.querySelector<HTMLButtonElement>("[data-testid=account]")!.click();
    await Promise.resolve();
    expect(onSetupAction).toHaveBeenCalledWith("refresh-panel");
    expect(onSetupAction).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLButtonElement>("[data-testid=account]")!.click(); // closes: no extra read
    expect(onSetupAction).toHaveBeenCalledTimes(1);
  });

  it("Tools is a modal and Delete dataset is only inside it", async () => {
    const { app, root } = await mount();
    (app as unknown as { panel: unknown }).panel = {
      address: app.owner,
      datasets: [{ id: "7", pieceCount: "1", size: "1 KB", created: "2026-12-01", source: "x", visibility: "private" }],
      selectedDatasetId: "7",
      deposit: "1",
      fil: "0",
      usdfc: "0",
      ens: "",
      sessionExpiry: "",
      paymentsReady: true,
      sessionReady: true,
    };
    root.querySelector<HTMLButtonElement>("[data-testid=account]")!.click();
    expect(root.querySelector("[data-testid=terminate-dataset]")).toBeNull();
    root.querySelector<HTMLButtonElement>("[data-testid=tools-toggle]")!.click();
    const modal = root.querySelector("[data-testid=tools-menu]")!;
    expect(modal.closest(".costs-backdrop")).toBeTruthy();
    expect(modal.querySelector("[data-testid=terminate-dataset]")).toBeTruthy();
    expect(root.querySelector("[data-testid=account-menu] [data-testid=tools-menu]")).toBeNull();
  });
});
