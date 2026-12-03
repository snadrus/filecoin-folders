// t271u: the upload window completes an item once addPieces succeeds (the piece is parked); the registry commit landing
// stays in the Transaction Log, and a second upload's transfer overlaps the first commit's landing.
import { afterEach, describe, expect, it } from "vitest";
import { DriveApp } from "../src/drive-app.js";
import { loadOps } from "../src/ops.js";
import { openMockSession } from "../src/session.js";

const tick = (ms = 20) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function mountGated() {
  const session = await openMockSession();
  session.volume.configure({ optimistic: true });
  const gates: (() => void)[] = [];
  const real = session.registry.commit.bind(session.registry);
  session.registry.commit = async (input) => {
    input.onSubmitted?.();
    await new Promise<void>((resolve) => gates.push(resolve));
    return real(input);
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
  return { app, root, session, gates };
}

const rows = (app: DriveApp) => app.uploads.map((row) => `${row.name}:${row.status}`);
const commitOpsOpen = () => loadOps().filter((op) => op.kind === "commit" && op.status !== "done").length;

describe("upload window vs chain wait", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("marks an upload complete at addPieces, keeps the commit in the Tx Log, and lets the next upload start meanwhile", async () => {
    const { app, session, gates } = await mountGated();
    await app.uploadFiles([new File(["one"], "one.txt", { type: "text/plain" })]);
    await tick();
    // Commit broadcast but not landed: the upload window is already complete, the Tx Log is not.
    expect(gates).toHaveLength(1);
    expect(rows(app)).toEqual(["one.txt:done"]);
    expect(commitOpsOpen()).toBe(1);

    // A second upload (a folder item) is not held behind the first commit's landing.
    void app.uploadFiles([new File(["two"], "two.txt", { type: "text/plain" })], "/");
    await tick(60);
    expect(rows(app)).toEqual(["one.txt:done", "two.txt:done"]);
    expect(gates).toHaveLength(1); // second commit waits for the first to land
    expect(commitOpsOpen()).toBe(2);

    gates.shift()!();
    await tick();
    expect(gates).toHaveLength(1);
    gates.shift()!();
    await app.settled;
    expect(commitOpsOpen()).toBe(0);
    expect(session.registry.commits).toBe(2);
    expect(new TextDecoder().decode(await session.volume.get("/one.txt"))).toBe("one");
    expect(new TextDecoder().decode(await session.volume.get("/two.txt"))).toBe("two");
    expect(app.staged).toHaveLength(0);
  });
});
