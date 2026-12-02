import { afterEach, describe, expect, it, vi } from "vitest";
import { bytesToHex, hexToBytes, keccak256, parseTransaction, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createFrameReader, createLedgerProvider, frameApdu, ledgerError, openWebHidTransport, pathToBytes, webHidSupported, type LedgerTransport } from "../src/provendeploy/ledger.js";

const acct = privateKeyToAccount("0x" + "11".repeat(32));

/** A software "Ledger": Ethereum-app GET_ADDRESS and SIGN over the same APDUs the device speaks. */
function fakeLedger(opts: { reject?: boolean } = {}) {
  const signed: Hex[] = [];
  let pending: number[] = [];
  const sw = (n: number) => [n >> 8, n & 0xff];
  const transport: LedgerTransport = {
    async exchange(apdu) {
      const [cla, ins, p1, , len] = apdu;
      expect(cla).toBe(0xe0);
      const data = apdu.subarray(5, 5 + len!);
      if (ins === 0x02) {
        const pub = new Uint8Array(65).fill(4);
        const ascii = new TextEncoder().encode(acct.address.slice(2).toLowerCase());
        return Uint8Array.from([65, ...pub, ascii.length, ...ascii, ...sw(0x9000)]);
      }
      if (ins === 0x04) {
        const body = p1 === 0 ? data.subarray(1 + data[0]! * 4) : data;
        if (p1 === 0) pending = [];
        pending.push(...body);
        if (opts.reject) return Uint8Array.from(sw(0x6985));
        const raw = bytesToHex(Uint8Array.from(pending));
        const sig = await acct.sign({ hash: keccak256(raw) });
        signed.push(raw);
        const v = parseInt(sig.slice(130, 132), 16);
        return Uint8Array.from([v >= 27 ? v - 27 : v, ...hexToBytes(`0x${sig.slice(2, 130)}`), ...sw(0x9000)]);
      }
      throw new Error("unexpected ins");
    },
    async close() {},
  };
  return { transport, signed };
}

function stubRpc() {
  const calls: { method: string; params: unknown[] }[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const req = JSON.parse(init.body);
    const one = (r: { id: number; method: string; params: unknown[] }) => {
      calls.push({ method: r.method, params: r.params });
      const table: Record<string, unknown> = {
        eth_getTransactionCount: "0x7",
        eth_estimateGas: "0x5208",
        eth_maxPriorityFeePerGas: "0x3b9aca00",
        eth_gasPrice: "0x3b9aca00",
        eth_getBlockByNumber: { number: "0x1", baseFeePerGas: "0x64", timestamp: "0x1", transactions: [], gasLimit: "0x1c9c380", gasUsed: "0x0" },
        eth_sendRawTransaction: "0x" + "ab".repeat(32),
        eth_chainId: "0x13a",
      };
      return { jsonrpc: "2.0", id: r.id, result: table[r.method] ?? null };
    };
    const body = Array.isArray(req) ? req.map(one) : one(req);
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe("Ledger HID framing", () => {
  it("frames an APDU into 64-byte packets and reads a multi-packet response", () => {
    const apdu = new Uint8Array(100).map((_, i) => i);
    const packets = frameApdu(apdu);
    expect(packets).toHaveLength(2);
    expect(packets.every((p) => p.length === 64)).toBe(true);
    expect([...packets[0]!.subarray(0, 7)]).toEqual([1, 1, 5, 0, 0, 0, 100]);
    expect([...packets[1]!.subarray(0, 5)]).toEqual([1, 1, 5, 0, 1]);
    const read = createFrameReader();
    expect(read(packets[0]!)).toBeNull();
    expect([...read(packets[1]!)!]).toEqual([...apdu]);
  });
  it("encodes a hardened BIP-44 path", () => {
    expect([...pathToBytes("44'/60'/0'/0/0")]).toEqual([5, 0x80, 0, 0, 44, 0x80, 0, 0, 60, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
  it("explains the common device failures", () => {
    expect(ledgerError(0x6a80).message).toMatch(/Blind signing/);
    expect(ledgerError(0x6d00).message).toMatch(/Open the Ethereum app/);
    expect(ledgerError(0x6985)).toMatchObject({ code: 4001 });
  });
});

describe("Ledger WebHID connect", () => {
  it("reaches requestDevice with the Ledger vendor filter and opens the device", async () => {
    const opened = vi.fn(async () => {});
    const requestDevice = vi.fn(async () => [{ opened: false, open: opened, close: async () => {}, sendReport: async () => {}, addEventListener() {}, removeEventListener() {} }]);
    await openWebHidTransport({ requestDevice } as never);
    expect(requestDevice).toHaveBeenCalledWith({ filters: [{ vendorId: 0x2c97 }] });
    expect(opened).toHaveBeenCalled();
  });
  it("says what to do without WebHID or when no device is picked", async () => {
    expect(webHidSupported({})).toBe(false);
    expect(webHidSupported({ hid: { requestDevice() {} } })).toBe(true);
    await expect(openWebHidTransport({ requestDevice: async () => [] } as never)).rejects.toThrow(/No Ledger selected/);
    await expect(openWebHidTransport({} as never)).rejects.toThrow(/Chrome, Edge or Brave/);
  });
});

describe("Ledger provider", () => {
  const chain = () => ({ id: 314, rpc: "https://rpc.example" });
  it("reports the Ledger account and the site's chain, never the wallet's", async () => {
    const { transport } = fakeLedger();
    const p = await createLedgerProvider({ transport, chain });
    expect(await p.request({ method: "eth_requestAccounts" })).toEqual([acct.address]);
    expect(await p.request({ method: "eth_chainId" })).toBe("0x13a");
    await expect(p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x4cb2f" }] })).rejects.toThrow(/Pick the network/);
  });
  it("signs an EIP-1559 transaction on the device and broadcasts it only after the signature checks out", async () => {
    const calls = stubRpc();
    const { transport, signed } = fakeLedger();
    const p = await createLedgerProvider({ transport, chain });
    const hash = await p.request({ method: "eth_sendTransaction", params: [{ from: acct.address, to: "0x" + "22".repeat(20), data: "0xdeadbeef", value: "0x0" }] });
    expect(hash).toBe("0x" + "ab".repeat(32));
    const unsigned = parseTransaction(signed[0]!);
    expect(unsigned).toMatchObject({ chainId: 314, nonce: 7, type: "eip1559" });
    const raw = calls.find((c) => c.method === "eth_sendRawTransaction")!.params[0] as Hex;
    expect(parseTransaction(raw)).toMatchObject({ chainId: 314, nonce: 7, data: "0xdeadbeef" });
  });
  it("sends nothing when the Ledger rejects", async () => {
    const calls = stubRpc();
    const { transport } = fakeLedger({ reject: true });
    const p = await createLedgerProvider({ transport, chain });
    await expect(p.request({ method: "eth_sendTransaction", params: [{ from: acct.address, to: "0x" + "22".repeat(20), data: "0x" }] })).rejects.toThrow(/rejected it on the Ledger/);
    expect(calls.some((c) => c.method === "eth_sendRawTransaction")).toBe(false);
  });
  it("refuses a transaction from a different account", async () => {
    const { transport } = fakeLedger();
    const p = await createLedgerProvider({ transport, chain });
    await expect(p.request({ method: "eth_sendTransaction", params: [{ from: "0x" + "33".repeat(20), to: "0x" + "22".repeat(20) }] })).rejects.toThrow(/different account/);
  });
});
