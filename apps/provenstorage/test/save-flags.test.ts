import { afterEach, describe, expect, it, vi } from "vitest";
import { awaitSaveLanding, saveAtProviderAccept } from "../src/save-flags.js";

afterEach(() => localStorage.clear());

describe("Save at the AddPieces 201 flag (default off; Curio durable-add contract)", () => {
  it("is off by default and waits for the registry commit to land", async () => {
    expect(saveAtProviderAccept()).toBe(false);
    const settled = vi.fn(async () => undefined);
    await awaitSaveLanding({ settled });
    expect(settled).toHaveBeenCalledWith({ pieces: false });
  });
  it("when on, does not wait for the landing", async () => {
    localStorage.setItem("fifolders:save-at-201", "1");
    expect(saveAtProviderAccept()).toBe(true);
    const settled = vi.fn(async () => undefined);
    await awaitSaveLanding({ settled });
    expect(settled).not.toHaveBeenCalled();
  });
});
