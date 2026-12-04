import type { ChainReport } from "./chain-step.js";
import type { ChainChoice, Session } from "./session.js";
import type { SessionGate, WalletPanel } from "./onboarding-logic.js";

export type ChainReporter = (report: ChainReport) => void;

export interface OnboardingIO {
  discover(): Promise<{ rdns: string; name: string }[]>;
  /** False when this browser has never opened or created a drive (the landing page then offers only Create). Absent: known. */
  knownVisitor?(): boolean;
  connect(input: { rdns: string | null; chain: ChainChoice }): Promise<void>;
  /** Restore the permitted account without `eth_requestAccounts`. */
  silent(chain: ChainChoice): Promise<boolean>;
  /** Wallet switched account (address), disconnected (""), or changed chain (chainId). Never prompts. */
  onWalletChange?(fn: (change: { account?: string; chainId?: string }) => void): void;
  snapshot(input: { chain: ChainChoice; volumeName: string }): Promise<WalletPanel>;
  authorize(chain: ChainChoice, force?: boolean, report?: ChainReporter): Promise<void>;
  /**
   * On-chain authorization for every ProvenStorage permission.
   * `expired` is inside the safety margin or missing. `soon` is under one day.
   */
  sessionGate(chain: ChainChoice): Promise<SessionGate>;
  fixPayments(chain: ChainChoice, report?: ChainReporter, force?: boolean): Promise<void>;
  createDataset(input: { chain: ChainChoice; volumeName: string; visibility?: "public" | "private" }): Promise<void>;
  selectDataset(id: string, chain: ChainChoice): void;
  enter(input: { chain: ChainChoice; volumeName: string; encrypt: boolean }): Promise<Session>;
  /**
   * Rebuild chain clients after `loginAndFund`.
   * Returns null when the open volume must stay (in-memory mock storage).
   */
  reopen(input: { chain: ChainChoice; volumeName: string; encrypt: boolean }): Promise<Session | null>;
  /**
   * Public, signature-free read of the preferred dataset's volume (folders are public).
   * Null when unknown, encrypted or not yet created. Writes on it are never attempted.
   */
  peek?(input: { chain: ChainChoice; volumeName: string; owner?: string }): Promise<Session | null>;
  /**
   * "Disconnect session and refund": send what is left on the session key back to the root wallet
   * (signed locally by the key, no wallet prompt) and forget the key in this browser.
   */
  refundSession?(chain: ChainChoice, report?: ChainReporter): Promise<{ refunded: bigint }>;
  /** End a dataset's storage service (FWSS terminateService). Gasless mode: session-key signed, sponsor-relayed. */
  terminateDataset?(chain: ChainChoice, datasetId: string): Promise<`0x${string}`>;
  /**
   * Export LimitedController: authorize a FRESH key on the account (owner-signed, sponsor-relayed) and return the
   * bundle. `report` gets short progress text. Nothing is persisted.
   */
  exportController?(
    chain: ChainChoice,
    input: { volumeName: string; expirySeconds: number; includePrivate: boolean },
    report?: (text: string, hash?: string) => void,
  ): Promise<import("./limited-controller.js").LimitedControllerBundle>;
  disconnect(): void;
}
