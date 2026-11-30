import { describe, expect, it } from "vitest";
import { ASSIGN_GAS, ASSIGN_GAS_MAX, assignGasLimit, isOutOfGasRevert, shouldEstimateAssignGas } from "../sponsor/assign-gas.js";

describe("assign gas (r5q / R-PAY-01 follow-up)", () => {
  it("the floor clears the 2026-11-29 Calibration estimate of 338.7M", () => {
    expect(ASSIGN_GAS).toBeGreaterThanOrEqual(400_000_000n);
    expect(assignGasLimit()).toBe(ASSIGN_GAS);
    expect(assignGasLimit(338_680_242n)).toBeGreaterThanOrEqual((338_680_242n * 13n) / 10n);
  });

  it("pads an estimate and bumps a previous too-low cap, but stays under the max", () => {
    expect(assignGasLimit(100_000_000n)).toBe(ASSIGN_GAS);
    expect(assignGasLimit(ASSIGN_GAS)).toBe((ASSIGN_GAS * 13n) / 10n);
    expect(assignGasLimit(undefined, 250_000_000n)).toBe(ASSIGN_GAS);
    expect(assignGasLimit(undefined, ASSIGN_GAS)).toBe((ASSIGN_GAS * 13n) / 10n);
    expect(assignGasLimit(ASSIGN_GAS_MAX)).toBe(ASSIGN_GAS_MAX);
  });

  it("detects Filecoin out-of-gas reverts from the backtrace or a receipt at the cap", () => {
    expect(
      isOutOfGasRevert({
        error: "contract reverted at 2253 (33)\n01: f0176012 -- out of gas (7)\n (RetCode=33)",
      }),
    ).toBe(true);
    expect(isOutOfGasRevert({ gasUsed: 248_242_382n, gasLimit: 250_000_000n })).toBe(true);
    expect(isOutOfGasRevert({ gasUsed: 100_000_000n, gasLimit: 250_000_000n })).toBe(false);
    expect(isOutOfGasRevert({ error: "execution reverted: NotAdmin" })).toBe(false);
  });

  it("skips eth_estimateGas on the first assign and only estimates when retrying a previous cap (t163u)", () => {
    expect(shouldEstimateAssignGas()).toBe(false);
    expect(shouldEstimateAssignGas(0n)).toBe(false);
    expect(shouldEstimateAssignGas(ASSIGN_GAS)).toBe(true);
    expect(assignGasLimit()).toBe(ASSIGN_GAS);
  });
});
