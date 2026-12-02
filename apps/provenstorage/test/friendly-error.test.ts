import { describe, expect, it } from "vitest";
import { SponsorCallError } from "@provenstorage/sponsored-client";
import {
  DATASET_OPEN_FAILED_MESSAGE,
  friendlyError,
  isOutOfCreditError,
  OUT_OF_CREDIT_MESSAGE,
} from "../src/friendly-error";

describe("friendlyError", () => {
  it("turns viem's HTTP failure dump into one sentence naming the host", () => {
    const raw = 'HTTP request failed. URL: https://api.calibration.node.glif.io/rpc/v1 Request body: {"method":"eth_getBalance"} Details: Failed to fetch Version: viem@2.57.14';
    expect(friendlyError(raw)).toBe("Can't reach the Filecoin network (api.calibration.node.glif.io). Check your connection, then try again.");
  });
  it("leaves other messages alone", () => {
    expect(friendlyError("Signature rejected — nothing was saved.")).toBe("Signature rejected — nothing was saved.");
    expect(friendlyError("")).toBe("");
  });
  it("maps 402 insufficient_credits to a credit top-up message", () => {
    const error = new SponsorCallError("insufficient credits", 402, "/dataset", {
      code: "insufficient_credits",
      availableUsdfc: "0.5",
      lockedUsdfc: "0.5",
    });
    expect(friendlyError(error)).toBe(OUT_OF_CREDIT_MESSAGE);
    expect(isOutOfCreditError(error)).toBe(true);
    expect(isOutOfCreditError(OUT_OF_CREDIT_MESSAGE)).toBe(true);
    expect(friendlyError("insufficient_credits")).toBe(OUT_OF_CREDIT_MESSAGE);
  });
  it("maps 502 dataset_open_failed to a clear retry message", () => {
    const error = new SponsorCallError("dataset open failed", 502, "/dataset", { code: "dataset_open_failed", stage: "prepare" });
    expect(friendlyError(error)).toBe(DATASET_OPEN_FAILED_MESSAGE);
    expect(isOutOfCreditError(error)).toBe(false);
  });
});
