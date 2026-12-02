import { afterEach, describe, expect, it } from "vitest";
import { DriveApp } from "../src/drive-app.js";
import { openMockSession } from "../src/session.js";
import { loadOps, newOp, OPS_CHANNEL, upsertOp } from "../src/ops.js";

const PATH = "/Untitled document.trepen";
const ID = "fel:" + PATH;
const CONTENT = JSON.stringify({ type: "doc", content: [{ type: "p", text: "hello from ProvenPen" }] });

describe("fel-save waits for volume.settled before dropOp", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("keeps the op pending until the registry commit is confirmed", async () => {
    const session = await openMockSession();
    let hold = true;
    const origSettled = session.volume.settled.bind(session.volume);
    session.volume.settled = async () => {
      await origSettled();
      while (hold) await new Promise((r) => setTimeout(r, 15));
    };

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
    });
    app.mount(root);
    await app.settled;

    upsertOp(
      newOp({
        id: ID,
        kind: "fel-save",
        label: "Untitled document.trepen",
        path: PATH,
        name: "Untitled document.trepen",
        title: "t163u-pen",
        content: CONTENT,
        stage: "queued",
        mime: "application/json",
        size: CONTENT.length,
      }),
    );
    new BroadcastChannel(OPS_CHANNEL).postMessage({ kind: "fel-save" });

    await expect.poll(() => loadOps().some((op) => op.id === ID), { timeout: 5_000 }).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    const mid = loadOps().find((op) => op.id === ID);
    expect(mid, "op must not be dropped before settled()").toBeTruthy();
    expect(mid?.status === "done").toBe(false);

    hold = false;
    await expect.poll(() => loadOps().find((op) => op.id === ID), { timeout: 8_000 }).toBeUndefined();
    const bytes = await session.volume.get("/t163u-pen.trepen");
    expect(new TextDecoder().decode(bytes)).toBe(CONTENT);
  });
});
