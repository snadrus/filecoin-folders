// t271u: a second save's byte upload (add-pieces) overlaps the first save's registry-commit landing. Only the registry's
// compare-and-swap order is serialized: the second commit waits for the first to land, its upload does not.
import { describe, expect, it } from "vitest";
import { MemoryRegistry, MemoryStorage, openVolume, type PutPieceOptions, type Storage } from "../src/index.js";
import { OWNER, decode, text } from "./helpers.js";

function gatedRegistry() {
  const registry = new MemoryRegistry(OWNER);
  const real = registry.commit.bind(registry);
  const gates: (() => void)[] = [];
  const order: string[] = [];
  registry.commit = async (input) => {
    input.onSubmitted?.();
    order.push("commit.submitted");
    await new Promise<void>((resolve) => gates.push(resolve));
    const out = await real(input);
    order.push("commit.landed");
    return out;
  };
  return { registry, gates, order };
}

function loggingStorage(order: string[]) {
  const inner = new MemoryStorage();
  const storage: Storage = {
    async put(data, options?: PutPieceOptions) {
      order.push("put");
      return inner.put(data, options);
    },
    get: (cid) => inner.get(cid),
    list: () => inner.list(),
  };
  return storage;
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe("overlapping saves", () => {
  it("the second save uploads and parks while the first commit is still landing; its commit waits for the landing", async () => {
    const { registry, gates, order } = gatedRegistry();
    const volume = await openVolume({ storage: loggingStorage(order), registry, owner: OWNER, name: "demo", optimistic: true, retryDelayMs: 0 });
    const parked: string[] = [];

    await volume.tx(async (draft) => { await draft.put("/a.txt", text("A")); }, { onParked: (cid) => parked.push(`a:${cid ? "ok" : ""}`) });
    // tx 1 returned at broadcast; its commit has not landed.
    expect(order).toEqual(["put", "commit.submitted"]);
    expect(parked).toEqual(["a:ok"]);

    let secondDone = false;
    const second = volume
      .tx(async (draft) => { await draft.put("/b.txt", text("B")); }, { onParked: () => parked.push("b") })
      .then(() => { secondDone = true; });
    await tick();
    // The second save's bytes are already with the provider, and it reported parked, with the first still unlanded.
    expect(order).toEqual(["put", "commit.submitted", "put"]);
    expect(parked).toEqual(["a:ok", "b"]);
    expect(secondDone).toBe(false);
    expect(gates).toHaveLength(1);

    gates.shift()!(); // first commit lands -> the second may broadcast
    await tick();
    expect(gates).toHaveLength(1);
    expect(order).toEqual(["put", "commit.submitted", "put", "commit.landed", "commit.submitted"]);
    gates.shift()!();
    await second;
    await volume.settled({ pieces: false });
    expect(secondDone).toBe(true);
    expect(registry.commits).toBe(2);
    expect(decode(await volume.get("/a.txt"))).toBe("A");
    expect(decode(await volume.get("/b.txt"))).toBe("B");
  });
});
