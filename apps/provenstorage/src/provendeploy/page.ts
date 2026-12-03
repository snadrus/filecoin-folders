import { withTransientRetry } from "fil-folders";
import { createPublicClient, custom, formatEther, getAddress, http, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { onWalletPrompts, watchWalletPrompts, withWalletIntent, INTENTS, type WalletPrompt } from "../wallet-prompts.js";
import { discoverWallets, safeOn, type AnnouncedWallet } from "../eip6963.js";
import { createLedgerProvider, openWebHidTransport, webHidSupported, type LedgerProvider } from "./ledger.js";
import { configuredNetwork } from "@provenstorage/sponsored-client";
import { ARTIFACTS, chainInfo, codeStatus, deployData, deploymentsJson, formatCost, loadPrivate, savePrivate, type ChainInfo, type CodeStatus, type ContractName, type DeploymentRecord } from "./core.js";
import {
  approvalWarnings,
  canSign,
  catalogForChain,
  checkHolds,
  decodeApprovalCall,
  decodeCheckResult,
  displayStatus,
  encodeCheckCall,
  expectedOwnerOf,
  explorerAddressUrl,
  explorerTxUrl,
  formatApprovalError,
  insufficientGasMessage,
  isSupersededApproval,
  valueWei,
  type ApprovalEntry,
  type ApprovalErrorView,
  type DecodedCall,
} from "./approvals.js";
import { ERC1967_IMPL_SLOT, addressFromSlot, approvalFor, importantContracts, statusLine, statusText, type ContractSpec, type StatusLine } from "./status.js";

type Provider = { request(args: { method: string; params?: unknown }): Promise<unknown>; on?: (e: string, f: (...a: unknown[]) => void) => void };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const DEPLOYABLE = ["FolderRegistryV2", "TreClub"] as const;
type Deployable = (typeof DEPLOYABLE)[number];
const PURPOSE: Record<ContractName, string> = {
  FolderRegistryV2: "ProvenStorage folder pointers (one head per Folder)",
  TreClub: "on-chain groups: members, admins, 2-signature admin removal",
  SessionKeyRegistry: "Filecoin Pay session keys (shared, canonical; not deployed here)",
};

interface Row { name: ContractName; address?: Address; status: CodeStatus | "unknown"; cost?: string; error?: string }

interface ApprovalView {
  entry: ApprovalEntry;
  decoded?: DecodedCall;
  decodeError?: string;
  current?: string;
  proposed: string;
  holds: boolean | null;
  checkError?: string;
  txHash?: Hex;
  postAfter?: { current: string; holds: boolean };
  signing?: boolean;
  signError?: ApprovalErrorView;
}

export interface DeployPageOptions { walletConnect?: () => Promise<Provider>; openLedger?: typeof openWebHidTransport; hidSupported?: () => boolean }
type WalletKind = "ledger" | "injected" | "walletconnect";
const CHAIN_PARAMS: Record<number, { chainName: string; nativeCurrency: { name: string; symbol: string; decimals: number }; rpcUrls: string[]; blockExplorerUrls: string[] }> = {
  314: { chainName: "Filecoin Mainnet", nativeCurrency: { name: "Filecoin", symbol: "FIL", decimals: 18 }, rpcUrls: ["https://api.node.glif.io/rpc/v1"], blockExplorerUrls: ["https://filfox.info"] },
  314159: { chainName: "Filecoin Calibration", nativeCurrency: { name: "Filecoin", symbol: "tFIL", decimals: 18 }, rpcUrls: ["https://api.calibration.node.glif.io/rpc/v1"], blockExplorerUrls: ["https://calibration.filfox.info"] },
};
/** Wallet name for the chooser: Brave's wallet and the unlabeled legacy provider get readable names. */
export function walletLabel(w: { name: string; rdns: string; provider: unknown }): string {
  let brave = false;
  try { brave = Boolean((w.provider as { isBraveWallet?: boolean }).isBraveWallet) || w.rdns === "com.brave.wallet"; } catch { /* hostile proxy */ }
  if (brave) return "Brave Wallet";
  return w.name === "Browser wallet" ? "Browser wallet" : w.name;
}

export class DeployPage {
  private provider: Provider | null = null;
  private kind: WalletKind | null = null;
  private walletName = "";
  private walletChainId: number | null = null;
  private ledger: LedgerProvider | null = null;
  private connection = 0;
  private wallets: AnnouncedWallet[] = [];
  private me: Address | null = null;
  private chainId = configuredNetwork() === "mainnet" ? 314 : 314159;
  private customRpc = "";
  private rows: Row[] = [];
  private records: DeploymentRecord[] = [];
  private prompts: WalletPrompt[] = [];
  private busy = "";
  private error = "";
  private mainnetAck = false;
  private seq = 0;
  private approvalViews: ApprovalView[] = [];
  private statusViews: { spec: ContractSpec; line: StatusLine }[] = [];
  private showSuperseded = false;

  constructor(private root: HTMLElement, private opts: DeployPageOptions = {}) {}

  async start(): Promise<void> {
    onWalletPrompts((p) => {
      this.prompts = p;
      this.renderToasts();
    });
    this.wallets = await discoverWallets().catch(() => []);
    this.root.addEventListener("click", (e) => void this.onClick(e));
    this.root.addEventListener("change", (e) => void this.onChange(e));
    await this.refresh();
  }

  private get chain(): ChainInfo {
    return chainInfo(this.chainId, this.customRpc);
  }

  private client(): PublicClient {
    const transport = this.customRpc ? withTransientRetry(http(this.customRpc)) : this.provider ? custom(this.provider) : withTransientRetry(http(this.chain.rpc));
    return createPublicClient({ transport }) as PublicClient;
  }

  private get locked(): boolean {
    return configuredNetwork() !== undefined && configuredNetwork() !== null;
  }

  /** Nothing is connected until the user picks a wallet here. A locked (mainnet/Calibration) site keeps its own chain whatever the wallet is on. */
  private async connect(kind: WalletKind, uuid = ""): Promise<void> {
    this.error = "";
    const id = ++this.connection;
    let raw: Provider | undefined;
    let name = "";
    if (kind === "ledger") {
      const transport = await (this.opts.openLedger ?? openWebHidTransport)();
      const owner = expectedOwnerOf(catalogForChain(this.catalogChainId()));
      try {
        this.ledger = await createLedgerProvider({ transport, chain: () => ({ id: this.chainId, rpc: this.customRpc || this.chain.rpc }), preferAddress: owner });
      } catch (e) {
        await transport.close().catch(() => undefined);
        throw e;
      }
      raw = this.ledger as unknown as Provider;
      name = "Ledger";
    } else if (kind === "walletconnect") {
      if (!this.opts.walletConnect) throw new Error("WalletConnect is not configured.");
      raw = await this.opts.walletConnect();
      name = "WalletConnect";
    } else {
      const w = this.wallets.find((x) => x.uuid === uuid) ?? this.wallets[0];
      raw = (w?.provider as Provider | undefined) ?? (window as unknown as { ethereum?: Provider }).ethereum;
      name = w ? walletLabel(w) : "Browser wallet";
    }
    if (!raw) throw new Error("No browser wallet found. Use Ledger (USB), install a wallet such as MetaMask or Brave Wallet, or use WalletConnect.");
    this.provider = watchWalletPrompts(raw);
    this.kind = kind;
    this.walletName = name;
    const accounts = (await withWalletIntent(INTENTS.connect, () => this.provider!.request({ method: "eth_requestAccounts" }))) as string[];
    if (!accounts?.[0]) throw new Error("The wallet returned no account.");
    this.me = getAddress(accounts[0]);
    this.walletChainId = Number(await this.provider.request({ method: "eth_chainId" }));
    if (!this.locked && kind !== "ledger") this.chainId = this.walletChainId;
    safeOn(raw, "chainChanged", (cid) => {
      if (id !== this.connection) return;
      this.walletChainId = Number(cid);
      if (!this.locked) this.chainId = this.walletChainId;
      void this.refresh();
    });
    safeOn(raw, "accountsChanged", (a) => {
      if (id !== this.connection) return;
      const list = a as string[];
      this.me = list?.[0] ? getAddress(list[0]) : null;
      void this.refresh();
    });
  }

  private async disconnect(): Promise<void> {
    this.connection++;
    const raw = this.provider as unknown as { disconnect?: () => Promise<void> } | null;
    this.provider = null;
    this.kind = null;
    this.walletName = "";
    this.walletChainId = null;
    this.me = null;
    this.error = "";
    const ledger = this.ledger;
    this.ledger = null;
    await (ledger ? ledger.disconnect() : raw?.disconnect?.())?.catch?.(() => undefined);
    this.wallets = await discoverWallets().catch(() => this.wallets);
    await this.refresh();
  }

  private async switchWalletChain(id: number): Promise<void> {
    if (this.kind === "injected" || this.kind === "walletconnect") {
      const hex = `0x${id.toString(16)}`;
      try {
        await this.provider!.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
      } catch (e) {
        const code = (e as { code?: number })?.code;
        if ((code === 4902 || /unrecognized chain|not added|add.*chain/i.test(String((e as Error)?.message))) && CHAIN_PARAMS[id]) {
          await this.provider!.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, ...CHAIN_PARAMS[id] }] });
        } else throw e;
      }
    }
    this.walletChainId = id;
  }

  private async refresh(): Promise<void> {
    const seq = ++this.seq; // a slower earlier read (e.g. the pre-connect public RPC) must not overwrite this one
    if (this.provider && !this.customRpc) {
      const wc = Number(await this.provider.request({ method: "eth_chainId" }).catch(() => this.walletChainId ?? this.chainId));
      this.walletChainId = wc;
      if (!this.locked && this.kind !== "ledger") this.chainId = wc;
    }
    if (this.customRpc && !this.provider) this.chainId = await this.client().getChainId().catch(() => this.chainId);
    this.records = loadPrivate(this.chainId);
    const client = this.client();
    const names: ContractName[] = ["FolderRegistryV2", "TreClub", "SessionKeyRegistry"];
    if (seq !== this.seq) return;
    this.rows = names.map((name) => ({ name, address: this.chain.known[name], status: "unknown" as const }));
    const prevStatus = new Map(this.statusViews.map((v) => [v.spec.key, v.line]));
    this.statusViews = importantContracts(this.catalogChainId()).map((spec) => ({ spec, line: prevStatus.get(spec.key) ?? { kind: "checking" } }));
    this.render();
    let gasPrice = 0n;
    try {
      gasPrice = await client.getGasPrice();
    } catch {
      /* estimate stays blank */
    }
    await Promise.all(
      this.rows.map(async (row) => {
        try {
          const expected = row.name === "SessionKeyRegistry" ? undefined : ARTIFACTS[row.name].deployedBytecode;
          row.status = row.address ? codeStatus(await client.getCode({ address: row.address }), expected) : "absent";
          if (row.name !== "SessionKeyRegistry" && this.me && gasPrice) {
            const data = deployData(row.name, this.me, this.chain.known.SessionKeyRegistry);
            row.cost = formatCost(await client.estimateGas({ account: this.me, data }), gasPrice);
          }
        } catch (e) {
          row.error = e instanceof Error ? e.message.split("\n")[0] : String(e);
        }
      }),
    );
    if (seq !== this.seq) return;
    await Promise.all([this.refreshApprovals(client, seq), this.refreshStatus(client, seq)]);
  }

  private async deploy(name: Deployable): Promise<void> {
    if (!this.provider || !this.me) throw new Error("Connect a wallet first.");
    if (!this.chain.testnet && !this.mainnetAck) throw new Error("Tick “I understand this spends real FIL” to deploy on mainnet.");
    const skr = this.chain.known.SessionKeyRegistry;
    const data = deployData(name, this.me, skr);
    const row = this.rows.find((r) => r.name === name);
    const intent = { title: `Deploy ${name}`, purpose: `${PURPOSE[name]} on ${this.chain.name}, owned by your wallet`, cost: row?.cost ? `${row.cost} gas` : "gas", logged: true };
    this.busy = name;
    this.render();
    try {
      const hash = (await withWalletIntent(intent, () => this.provider!.request({ method: "eth_sendTransaction", params: [{ from: this.me, data }] }))) as Hex;
      const receipt = await this.client().waitForTransactionReceipt({ hash, timeout: 600_000 });
      if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`${name} deploy failed on chain (${hash}).`);
      const code = await this.client().getCode({ address: receipt.contractAddress });
      const rec: DeploymentRecord = {
        contract: name,
        address: getAddress(receipt.contractAddress),
        txHash: hash,
        block: Number(receipt.blockNumber),
        deployer: this.me,
        ...(name === "FolderRegistryV2" ? { sessionKeyRegistry: skr } : {}),
        verified: codeStatus(code, ARTIFACTS[name].deployedBytecode),
        date: new Date().toISOString().slice(0, 10),
      };
      this.records = savePrivate(this.chainId, rec);
    } finally {
      this.busy = "";
    }
    this.render();
  }

  private async onClick(e: Event): Promise<void> {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
    if (!el) return;
    const action = el.dataset.action!;
    try {
      if (action === "connect") await this.connect("injected", el.dataset.uuid ?? ""), await this.refresh();
      else if (action === "connect-ledger") await this.connect("ledger"), await this.refresh();
      else if (action === "disconnect") await this.disconnect();
      else if (action === "walletconnect") await this.connect("walletconnect"), await this.refresh();
      else if (action === "deploy") await this.deploy(el.dataset.name as Deployable);
      else if (action === "copy") await navigator.clipboard.writeText(this.json());
      else if (action === "download") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([this.json()], { type: "application/json" }));
        a.download = `deployments-${this.chainId}.json`;
        a.click();
      } else if (action === "switch") {
        if (configuredNetwork()) return;
        const id = Number(el.dataset.chain);
        this.chainId = id;
        this.customRpc = "";
        if (this.provider) await this.switchWalletChain(id);
        await this.refresh();
      } else if (action === "approve") {
        await this.signApproval(el.dataset.id ?? "");
      } else if (action === "switch-approval-chain") {
        const id = Number(el.dataset.chain);
        if (this.provider) await this.switchWalletChain(id);
        if (!this.locked) this.chainId = id;
        await this.refresh();
      } else if (action === "dismiss-approval-error") {
        const view = this.approvalViews.find((item) => item.entry.id === (el.dataset.id ?? ""));
        if (view) view.signError = undefined;
        this.render();
      }
    } catch (err) {
      this.busy = "";
      if (action === "approve") {
        const view = this.approvalViews.find((item) => item.entry.id === (el.dataset.id ?? ""));
        if (view) {
          view.signError = formatApprovalError(err);
          view.signing = false;
        } else {
          this.error = formatApprovalError(err).message;
        }
      } else {
        this.error = formatApprovalError(err).message;
      }
      this.render();
    }
  }

  private async onChange(e: Event): Promise<void> {
    const t = e.target as HTMLInputElement;
    if (t.dataset.testid === "provendeploy-rpc") {
      this.customRpc = t.value.trim();
      await this.refresh();
    } else if (t.dataset.testid === "provendeploy-mainnet-ack") {
      this.mainnetAck = t.checked;
      this.render();
    } else if (t.dataset.testid === "approvals-show-superseded") {
      this.showSuperseded = t.checked;
      this.render();
    }
  }

  private json(): string {
    return deploymentsJson(this.chain, this.records);
  }

  private catalogChainId(): number {
    const locked = configuredNetwork();
    if (locked === "mainnet") return 314;
    if (locked === "calibration") return 314159;
    return this.chainId;
  }

  private async refreshApprovals(client: PublicClient, seq: number): Promise<void> {
    const catalog = catalogForChain(this.catalogChainId());
    const previous = new Map(this.approvalViews.map((view) => [view.entry.id, view]));
    this.approvalViews = catalog.entries.map((entry) => {
      const prev = previous.get(entry.id);
      let decoded: DecodedCall | undefined;
      let decodeError: string | undefined;
      try {
        decoded = decodeApprovalCall(entry);
      } catch (error) {
        decodeError = error instanceof Error ? error.message : String(error);
      }
      return {
        entry,
        decoded,
        decodeError,
        proposed: entry.check.equals,
        holds: prev?.holds ?? null,
        current: prev?.current,
        txHash: prev?.txHash,
        postAfter: prev?.postAfter,
        checkError: prev?.checkError,
        signError: prev?.signError,
        signing: prev?.signing,
      };
    });
    if (seq === this.seq) this.render();
    await Promise.all(
      this.approvalViews.map(async (view) => {
        try {
          const encoded = encodeCheckCall(view.entry.check, view.entry.target);
          const result = await client.call({ to: encoded.to, data: encoded.data });
          const data = result.data;
          if (!data || data === "0x") throw new Error("empty eth_call result");
          view.current = decodeCheckResult(encoded.abi, data);
          view.holds = checkHolds(view.current, view.entry.check.equals);
          view.checkError = undefined;
        } catch (error) {
          view.checkError = error instanceof Error ? error.message.split("\n")[0] : String(error);
        }
      }),
    );
    if (seq === this.seq) this.render();
  }

  private async signApproval(id: string): Promise<void> {
    const view = this.approvalViews.find((item) => item.entry.id === id);
    if (!view) throw new Error("Unknown approval.");
    view.signError = undefined;
    if (!this.provider || !this.me) throw new Error("Connect a wallet first.");
    const owner = expectedOwnerOf(catalogForChain(this.catalogChainId()));
    if (!canSign({ entry: view.entry, holds: view.holds, account: this.me, walletChainId: this.walletChainId ?? this.chainId, expectedOwner: owner })) {
      throw new Error("This approval cannot be signed with the connected wallet and chain.");
    }
    const { entry } = view;
    const value = valueWei(entry.value);
    const intent = { title: `Sign: ${entry.title}`, purpose: entry.description, cost: "gas", logged: true };
    view.signing = true;
    this.busy = `approve:${id}`;
    this.render();
    try {
      const client = this.client();
      const balance = await client.getBalance({ address: this.me });
      let estimatedCostWei: bigint | undefined;
      try {
        const gas = await client.estimateGas({ account: this.me, to: getAddress(entry.target), data: entry.calldata as Hex, value });
        const fees = await client.estimateFeesPerGas();
        const fee = fees.maxFeePerGas ?? fees.gasPrice;
        if (fee) estimatedCostWei = gas * fee;
      } catch {
        /* still refuse a zero-balance Ledger below */
      }
      const gasError = insufficientGasMessage({ chainId: entry.chainId, balanceWei: balance, estimatedCostWei });
      if (gasError) throw new Error(gasError);
      const hash = (await withWalletIntent(intent, () =>
        this.provider!.request({
          method: "eth_sendTransaction",
          params: [{ from: this.me, to: getAddress(entry.target), data: entry.calldata, value: `0x${value.toString(16)}` }],
        }),
      )) as Hex;
      view.txHash = hash;
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 600_000 });
      if (receipt.status !== "success") throw new Error(`Transaction failed (${hash}).`);
      const encoded = encodeCheckCall(entry.check, entry.target);
      const result = await client.call({ to: encoded.to, data: encoded.data });
      const data = result.data;
      const current = data && data !== "0x" ? decodeCheckResult(encoded.abi, data) : "";
      view.current = current;
      view.holds = current ? checkHolds(current, entry.check.equals) : false;
      view.postAfter = { current, holds: view.holds === true };
    } catch (err) {
      view.signError = formatApprovalError(err);
      throw err;
    } finally {
      view.signing = false;
      this.busy = "";
    }
    this.render();
  }

  /** On-chain id per important contract: beacon.implementation(), the ERC-1967 slot, or the address itself (code present). */
  private async refreshStatus(client: PublicClient, seq: number): Promise<void> {
    if (this.customRpc) return; // the list is for the configured network only
    const beaconAbi = parseAbi(["function implementation() view returns (address)"]);
    await Promise.all(
      this.statusViews.map(async (view) => {
        const { spec } = view;
        try {
          let current: string | null;
          if (spec.source === "beacon") {
            const code = await client.getCode({ address: spec.address });
            current = !code || code === "0x" ? null : await client.readContract({ address: spec.address, abi: beaconAbi, functionName: "implementation" });
          } else if (spec.source === "erc1967") {
            current = addressFromSlot(await client.getStorageAt({ address: spec.address, slot: ERC1967_IMPL_SLOT }));
          } else {
            const code = await client.getCode({ address: spec.address });
            current = !code || code === "0x" ? null : spec.address;
          }
          view.line = statusLine(current, spec.intended);
        } catch (e) {
          view.line = { kind: "error", message: e instanceof Error ? e.message.split("\n")[0]! : String(e) };
        }
      }),
    );
    if (seq === this.seq) this.render();
  }

  private renderStatus(): string {
    if (!this.statusViews.length) return "";
    const explorer = this.chain.explorer;
    const entries = this.approvalViews.map((v) => v.entry);
    const link = (a: string) => {
      const url = explorerAddressUrl(explorer, a);
      return url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(a)}</a>` : esc(a);
    };
    const items = this.statusViews
      .map(({ spec, line }) => {
        const cls = line.kind === "latest" ? "ok" : line.kind === "needs-update" || line.kind === "missing" || line.kind === "error" ? "warn" : "";
        let next = "";
        if (line.kind === "needs-update") {
          const entry = approvalFor(entries, spec, line.to);
          next = entry
            ? `<p class="note" data-testid="status-next-${spec.key}">Ledger approval queued: <a href="#approval-${esc(entry.id)}">${esc(entry.title)}</a> (pending, not signed).</p>`
            : `<p class="note" data-testid="status-next-${spec.key}">No Ledger approval is queued for this update.</p>`;
        }
        const idHow = spec.source === "beacon" ? "id = beacon.implementation()" : spec.source === "erc1967" ? "id = ERC-1967 implementation" : "id = contract address";
        return `<li class="status-row" data-testid="status-${spec.key}" data-status="${line.kind}">
          <div class="status-head"><strong>${esc(spec.label)}</strong>${spec.external ? ` <span class="tag">external</span>` : ""} <small>${esc(spec.purpose)}</small></div>
          <p class="status-line ${cls}" data-testid="status-line-${spec.key}">${line.kind === "checking" ? `<span class="spinner"></span> ` : ""}${esc(statusText(line))}</p>
          <p class="note">At ${link(spec.address)} · ${idHow}${spec.intendedFrom ? ` · target from ${esc(spec.intendedFrom)}` : ""}</p>
          ${next}${spec.note ? `<p class="note">${esc(spec.note)}</p>` : ""}
        </li>`;
      })
      .join("");
    return `<div class="card" id="status" data-testid="provendeploy-status"><h2>Contract status on ${esc(this.chain.name)}</h2>
      <p class="note">Each line is read from the chain now. <strong>Latest</strong> means the on-chain id matches the intended id; <strong>Needs update</strong> shows the on-chain id and the intended one. Nothing here signs or sends anything.</p>
      <ul class="list status-list">${items}</ul></div>`;
  }

  private renderApprovals(): string {
    const catalog = catalogForChain(this.catalogChainId());
    const owner = expectedOwnerOf(catalog);
    const explorer = this.chain.explorer;
    const entries = this.approvalViews.map((view) => view.entry);
    const supersededCount = this.approvalViews.filter((view) => isSupersededApproval(view.entry, entries, view.holds)).length;
    const visible = this.approvalViews.filter((view) => this.showSuperseded || !isSupersededApproval(view.entry, entries, view.holds));
    const items = visible.length
      ? visible
          .map((view) => {
            const entry = view.entry;
            const status = displayStatus(entry, view.holds);
            const warnings = approvalWarnings({ account: this.me, walletChainId: this.walletChainId ?? this.chainId, entry, expectedOwner: owner });
            const targetUrl = explorerAddressUrl(explorer, entry.target);
            const target = targetUrl ? `<a href="${esc(targetUrl)}" target="_blank" rel="noopener">${esc(entry.target)}</a>` : esc(entry.target);
            const args = view.decoded
              ? view.decoded.args.map((arg) => `${esc(arg.name)}: ${esc(arg.value)}`).join("<br>")
              : view.decodeError
                ? esc(view.decodeError)
                : esc(entry.calldata);
            let valueLabel = entry.value;
            try {
              const wei = valueWei(entry.value);
              valueLabel = wei === 0n ? "0 FIL" : `${formatEther(wei)} FIL`;
            } catch {
              /* keep raw */
            }
            const current = view.checkError ? `unavailable (${esc(view.checkError)})` : view.current == null ? "checking…" : esc(view.current);
            const txUrl = view.txHash ? explorerTxUrl(explorer, view.txHash) : undefined;
            const tx = view.txHash
              ? `<p class="note" data-testid="approval-tx-${esc(entry.id)}">Transaction: ${
                  txUrl ? `<a href="${esc(txUrl)}" target="_blank" rel="noopener">${esc(view.txHash)}</a>` : esc(view.txHash)
                }${view.postAfter ? ` · post-check ${view.postAfter.holds ? "passed" : "did not match"} (${esc(view.postAfter.current || "empty")})` : ""}</p>`
              : "";
            const signable = canSign({ entry, holds: view.holds, account: this.me, walletChainId: this.walletChainId ?? this.chainId, expectedOwner: owner });
            const switchBtn =
              this.me && (this.walletChainId ?? this.chainId) !== entry.chainId && this.kind !== "ledger"
                ? `<button type="button" data-action="switch-approval-chain" data-chain="${entry.chainId}" data-testid="approval-switch-${esc(entry.id)}">Switch wallet to chain ${entry.chainId}</button>`
                : "";
            const sign =
              status === "pending"
                ? `<button type="button" class="primary" data-action="approve" data-id="${esc(entry.id)}" data-testid="approval-sign-${esc(entry.id)}" ${!signable || view.signing ? "disabled" : ""}>${view.signing ? `<span class="spinner"></span> Signing…` : "Sign"}</button>`
                : "";
            const note = status !== "pending" ? esc(entry.statusNote || (status === "done" ? "Already true on chain." : status)) : "";
            const chainLabel = entry.chainId === 314 ? "Filecoin Mainnet" : entry.chainId === 314159 ? "Filecoin Calibration" : `chain ${entry.chainId}`;
            const implCheck = /^implementation\(\)/.test(entry.check.signature.trim());
            const idLine =
              implCheck && view.current && status !== "superseded" && status !== "cancelled"
                ? `<p class="status-line ${view.holds ? "ok" : "warn"}" data-testid="approval-idline-${esc(entry.id)}">${esc(statusText(statusLine(view.current, entry.check.equals)))}</p>`
                : "";
            const err = view.signError
              ? `<aside class="error-box" data-testid="approval-error-${esc(entry.id)}" role="alert">
                  <p><strong>Sign failed</strong> — ${esc(view.signError.message)}</p>
                  ${view.signError.code ? `<p>Code: <code>${esc(view.signError.code)}</code></p>` : ""}
                  ${view.signError.cause ? `<p>Cause: ${esc(view.signError.cause)}</p>` : ""}
                  ${view.signError.data ? `<pre data-testid="approval-error-data-${esc(entry.id)}">${esc(view.signError.data)}</pre>` : ""}
                  <button type="button" data-action="dismiss-approval-error" data-id="${esc(entry.id)}" data-testid="approval-error-dismiss-${esc(entry.id)}">Dismiss</button>
                </aside>`
              : "";
            return `<article class="approval-item" id="approval-${esc(entry.id)}" data-testid="approval-${esc(entry.id)}" data-status="${status}">
              <div><h3>${esc(entry.title)}</h3><p class="note">${esc(entry.description)}</p>${(entry.links ?? []).filter((link) => /^https:\/\//.test(link.url)).map((link) => `<p class="note"><a href="${esc(link.url)}" target="_blank" rel="noopener" data-testid="approval-link-${esc(entry.id)}">${esc(link.label)}</a></p>`).join("")}</div>
              <p class="status ${status}" data-testid="approval-status-${esc(entry.id)}">${status}${note ? ` — ${note}` : ""}</p>${idLine}
              <dl>
                <dt>Chain</dt><dd>${esc(chainLabel)} (${entry.chainId})</dd>
                <dt>Target</dt><dd>${target}</dd>
                <dt>Value</dt><dd>${esc(valueLabel)}</dd>
                <dt>Call</dt><dd data-testid="approval-call-${esc(entry.id)}">${view.decoded ? esc(view.decoded.signature) : "undecoded"}<br>${args}</dd>
                <dt>Current</dt><dd data-testid="approval-current-${esc(entry.id)}">${current}</dd>
                <dt>Proposed</dt><dd data-testid="approval-proposed-${esc(entry.id)}">${esc(view.proposed)}</dd>
              </dl>
              ${warnings.map((warning) => `<p class="warn-box">${esc(warning)}</p>`).join("")}
              ${err}
              ${switchBtn}${sign}${tx}
            </article>`;
          })
          .join("")
      : `<p class="note" data-testid="approvals-empty">${this.approvalViews.length ? "No current approvals on this network. Use “Show superseded” to see replaced proposals." : "No pending approvals on this network. Add one in <code>deployments/pending-approvals-&lt;network&gt;.json</code>."}</p>`;
    const toggle = supersededCount
      ? `<label class="ack"><input type="checkbox" data-testid="approvals-show-superseded" ${this.showSuperseded ? "checked" : ""}/> Show superseded (${supersededCount})</label>`
      : "";
    return `<div class="card" id="approvals" data-testid="provendeploy-approvals"><h2>Approvals</h2>
      <p class="note">Owner transactions for the Ledger ${esc(owner)}. Nothing is sent until you press Sign.</p>
      ${toggle}
      ${items}
    </div>`;
  }

  private render(): void {
    const c = this.chain;
    const badge = (s: Row["status"]) =>
      ({ match: `<span class="tag ok">deployed · bytecode match</span>`, metadata: `<span class="tag ok">deployed · same code (only metadata hash differs)</span>`, different: `<span class="tag warn">code differs from this build</span>`, absent: `<span class="tag">not deployed</span>`, unknown: `<span class="tag"><span class="spinner"></span> checking</span>` })[s];
    const rows = this.rows
      .map((r) => {
        const status = r.name === "SessionKeyRegistry" && r.status === "match" ? `<span class="tag ok">present (canonical)</span>` : badge(r.status);
        const deployable = r.name !== "SessionKeyRegistry";
        const blocked = r.name === "FolderRegistryV2" && !c.known.SessionKeyRegistry;
        const link = r.address && c.explorer ? `<a href="${c.explorer}${r.address}" target="_blank" rel="noopener">${short(r.address)}</a>` : r.address ? short(r.address) : "";
        const btn = deployable
          ? `<button class="primary" data-action="deploy" data-name="${r.name}" data-testid="provendeploy-deploy-${r.name}" ${!this.me || this.busy || blocked || (!c.testnet && !this.mainnetAck) ? "disabled" : ""}>${this.busy === r.name ? `<span class="spinner"></span> Deploying…` : (r.status === "match" || r.status === "metadata") && c.testnet ? "Deploy my own test instance" : "Deploy"}</button>`
          : "";
        return `<li class="contract" data-testid="provendeploy-row-${r.name}"><div><h3>${r.name}</h3><small>${esc(PURPOSE[r.name])}</small><div class="meta">${status} ${link} ${r.cost ? `<span class="cost">est. ${r.cost}</span>` : deployable && !this.me ? `<span class="cost">connect to estimate</span>` : ""}</div>${blocked ? `<p class="note">Needs a SessionKeyRegistry on this chain first.</p>` : ""}${r.error ? `<p class="err">${esc(r.error)}</p>` : ""}</div>${btn}</li>`;
      })
      .join("");
    const recs = this.records.length
      ? `<div class="card" data-testid="provendeploy-records"><h2>Deployments from this browser</h2><ul class="list">${this.records.map((r) => `<li>${r.contract} · ${c.explorer ? `<a href="${c.explorer}${r.address}" target="_blank" rel="noopener">${r.address}</a>` : r.address} · ${r.verified === "match" ? "✓ bytecode verified" : r.verified}</li>`).join("")}</ul>
        <pre data-testid="provendeploy-json">${esc(this.json())}</pre><div class="inline"><button data-action="copy" data-testid="provendeploy-copy">Copy JSON</button><button data-action="download" data-testid="provendeploy-download">Download JSON</button></div><p class="note">Commit it as <code>deployments/&lt;network&gt;.json</code>.</p></div>`
      : "";
    const hid = (this.opts.hidSupported ?? webHidSupported)();
    const injected = this.wallets
      .filter((w) => w.rdns !== "walletconnect")
      .map((w, n) => `<button data-action="connect" data-uuid="${esc(w.uuid)}" data-testid="${n === 0 ? "provendeploy-connect" : `provendeploy-connect-${esc(w.rdns)}`}">${esc(walletLabel(w))}</button>`)
      .join("");
    const wallet = this.me
      ? `<p data-testid="provendeploy-account">Connected <strong>${short(this.me)}</strong> via <strong>${esc(this.walletName)}</strong> on <strong>${esc(c.name)}</strong> (chain ${c.id}) <button type="button" data-action="disconnect" data-testid="provendeploy-disconnect">Disconnect</button></p>${this.kind !== "ledger" && this.walletChainId !== null && this.walletChainId !== c.id && this.locked ? `<p class="note" data-testid="provendeploy-wallet-chain">Your wallet is on chain ${this.walletChainId}; this site uses ${esc(c.name)}. <button type="button" data-action="switch-approval-chain" data-chain="${c.id}" data-testid="provendeploy-switch-wallet">Switch wallet to ${esc(c.name)}</button></p>` : ""}`
      : `<p class="note"><strong>Choose how to connect</strong></p><div class="inline"><button class="primary" data-action="connect-ledger" data-testid="provendeploy-connect-ledger" ${hid ? "" : "disabled"}>Ledger (USB)</button>${injected}${this.opts.walletConnect ? `<button data-action="walletconnect" data-testid="provendeploy-wc">WalletConnect</button>` : ""}</div><p class="note" data-testid="provendeploy-ledger-help">${hid ? "Ledger: plug it in, unlock it, open the Ethereum app (turn on Blind signing in its settings), then press Ledger (USB) and pick it in the browser prompt. Close Ledger Live first." : "Ledger over USB needs Chrome, Edge or Brave on a computer."} Nothing is sent until you press Sign or Deploy.</p>${injected ? "" : `<p class="note">No browser wallet detected.</p>`}`;
    const locked = configuredNetwork();
    const switcher = locked
      ? `<p class="note" data-testid="provendeploy-network">Network: ${esc(c.name)}${locked === "mainnet" ? " (this site is mainnet-only)" : ""}</p>${locked === "calibration" ? `<input data-testid="provendeploy-rpc" placeholder="Custom RPC (devnet)" value="${esc(this.customRpc)}" />` : ""}`
      : `<div class="inline chains">${[314159, 314].map((id) => `<button data-action="switch" data-chain="${id}" class="${id === c.id && !this.customRpc ? "on" : ""}" data-testid="provendeploy-chain-${id}">${chainInfo(id).name}</button>`).join("")}<input data-testid="provendeploy-rpc" placeholder="Custom RPC (devnet)" value="${esc(this.customRpc)}" /></div>`;
    const extras = c.testnet
      ? `<p class="note">Testnet: deploy a private instance to test against${c.faucet ? ` · <a href="${c.faucet}" target="_blank" rel="noopener" data-testid="provendeploy-faucet">get test FIL</a>` : ""}.</p>`
      : `<label class="ack"><input type="checkbox" data-testid="provendeploy-mainnet-ack" ${this.mainnetAck ? "checked" : ""}/> I understand this deploys on mainnet and spends real FIL from my wallet.</label>`;
    this.root.innerHTML = `<div class="wrap"><a class="back" href="../">← ProvenStorage</a><h1>ProvenDeploy</h1><p class="lede">Approve pending owner transactions, or put the ProvenStorage contracts on a chain from your own wallet. Bytecode is this site's build (solc ${esc(ARTIFACTS.TreClub.compiler)}, deterministic), checked against the chain after deploying.</p>
      <div class="card">${wallet}${switcher}${extras}</div>${this.error ? `<p class="err" data-testid="provendeploy-error">${esc(this.error)}</p>` : ""}
      ${this.renderStatus()}
      ${this.renderApprovals()}
      <div class="card"><h2>Contracts on ${esc(c.name)}</h2><ul class="list">${rows}</ul></div>${recs}</div><div class="toasts" aria-live="polite"></div>`;
    this.renderToasts();
  }

  private renderToasts(): void {
    const host = this.root.querySelector<HTMLElement>(".toasts");
    if (!host) return;
    host.innerHTML = this.prompts
      .map((p) => (p.state === "waiting" ? `<div class="toast" data-testid="wallet-prompt"><span class="spinner"></span>Check your wallet — <strong>${esc(p.intent.title)}</strong> <small>${esc([p.intent.purpose, p.intent.cost].filter(Boolean).join(" · "))}</small></div>` : `<div class="toast" data-testid="wallet-prompt" data-state="rejected">Rejected — ${esc(p.intent.title)} <button type="button" data-retry="${p.id}">Retry</button><button type="button" data-cancel="${p.id}">Cancel</button></div>`))
      .join("");
    for (const p of this.prompts) {
      host.querySelector(`[data-retry="${p.id}"]`)?.addEventListener("click", () => p.retry());
      host.querySelector(`[data-cancel="${p.id}"]`)?.addEventListener("click", () => p.cancel());
    }
  }
}
