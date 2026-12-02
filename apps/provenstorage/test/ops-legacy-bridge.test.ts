import { beforeEach, describe, expect, it } from "vitest";
import { loadOps, newOp, OPS_KEY, opsStorageKey, upsertOp } from "../src/ops.js";

const PATH = "/Untitled document.trepen";
const ID = "fel:" + PATH;
const CONTENT = JSON.stringify({ type: "doc", content: [{ type: "p", text: "hello from ProvenPen" }] });

function placeholder() {
  return newOp({ id: ID, kind: "fel-save", label: "Untitled document.trepen", path: PATH, name: "Untitled document.trepen", stage: "pending", mime: "application/json", size: 0 });
}

function editorSave() {
  return newOp({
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
  });
}

describe("legacy ProvenPen ops key", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("merges editor content from the un-namespaced key over a namespaced placeholder", () => {
    localStorage.setItem(opsStorageKey(), JSON.stringify({ v: 1, ops: [placeholder()] }));
    localStorage.setItem(OPS_KEY, JSON.stringify({ v: 1, ops: [editorSave()] }));
    const ops = loadOps();
    const fel = ops.find((op) => op.id === ID);
    expect(fel?.content).toBe(CONTENT);
    expect(fel?.title).toBe("t163u-pen");
    expect(fel?.stage).toBe("queued");
  });

  it("writes status back to the un-namespaced key so the editor can leave 'Queued for ProvenStorage'", () => {
    localStorage.setItem(opsStorageKey(), JSON.stringify({ v: 1, ops: [placeholder()] }));
    localStorage.setItem(OPS_KEY, JSON.stringify({ v: 1, ops: [editorSave()] }));
    upsertOp({ ...editorSave(), status: "done", stage: "saved" });
    const legacy = JSON.parse(localStorage.getItem(OPS_KEY) || "{}") as { ops: { id: string; status: string; stage: string }[] };
    const named = JSON.parse(localStorage.getItem(opsStorageKey()) || "{}") as { ops: { id: string; status: string }[] };
    expect(legacy.ops.find((op) => op.id === ID)?.stage).toBe("saved");
    expect(named.ops.find((op) => op.id === ID)?.status).toBe("done");
  });
});
