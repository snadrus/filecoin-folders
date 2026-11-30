/**
 * Gas cap for factory.assign (owner + session install + USDFC top-up).
 *
 * A fixed cap that skips eth_estimateGas is faster, but it must clear Calibration's real cost.
 * On 2026-11-29 a Calibration assign with a ~1.05 USDFC top-up used 248.2M of a 250M cap and
 * reverted out of gas (exit 33). eth_estimateGas on that same calldata was 338,680,242; eth_call
 * succeeded at 400M. Cron retried the same 250M cap, so the account stayed unassigned and
 * addPieces failed with InvalidSignature.
 */
export const ASSIGN_GAS = 500_000_000n;
/** Never raise a single assign above this (Filecoin message gas is larger; this is a safety cap). */
export const ASSIGN_GAS_MAX = 2_000_000_000n;

/** 30% pad on an estimate, never below {@link ASSIGN_GAS}, never above {@link ASSIGN_GAS_MAX}. */
export function assignGasLimit(estimate?: bigint, previous?: bigint): bigint {
  const paddedEstimate = estimate != null && estimate > 0n ? (estimate * 13n) / 10n : 0n;
  const bumpedPrevious = previous != null && previous > 0n ? (previous * 13n) / 10n : 0n;
  let gas = ASSIGN_GAS;
  if (paddedEstimate > gas) gas = paddedEstimate;
  if (bumpedPrevious > gas) gas = bumpedPrevious;
  if (gas > ASSIGN_GAS_MAX) gas = ASSIGN_GAS_MAX;
  return gas;
}

/** Filecoin wraps EVM OOG as exit 33 with "out of gas" in the backtrace; receipts also sit at the cap. */
export function isOutOfGasRevert(input: { error?: string; gasUsed?: bigint; gasLimit?: bigint }): boolean {
  if (input.error && /out of gas/i.test(input.error)) return true;
  if (input.gasUsed != null && input.gasLimit != null && input.gasLimit > 0n) {
    return input.gasUsed * 100n >= input.gasLimit * 98n;
  }
  return false;
}

/** First assign uses the {@link ASSIGN_GAS} floor (Calibration is ~30s/epoch; Glif estimate can stall for minutes). Estimate only when retrying after a previous cap. */
export function shouldEstimateAssignGas(previous?: bigint): boolean {
  return previous != null && previous > 0n;
}
