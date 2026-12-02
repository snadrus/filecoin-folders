/**
 * Direct Ledger connection over WebHID (Chrome, Edge, Brave). No dependencies: the HID framing and the
 * Ethereum-app APDUs are small. Exposes an EIP-1193 provider so ProvenDeploy treats it like any wallet.
 * Nothing is signed until the user confirms on the device; Ledger blind signing must be on for contract calls.
 */
import { createPublicClient, getAddress, hexToBytes, bytesToHex, http, recoverTransactionAddress, serializeTransaction, type Address, type Hex } from "viem";

export const LEDGER_VENDOR_ID = 0x2c97;
const CHANNEL = 0x0101;
const TAG = 0x05;
const PACKET = 64;

export interface LedgerTransport {
  exchange(apdu: Uint8Array): Promise<Uint8Array>;
  close(): Promise<void>;
}

/** APDU -> 64-byte HID packets (channel, tag, sequence, 2-byte length prefix on the first). */
export function frameApdu(apdu: Uint8Array): Uint8Array[] {
  const data = new Uint8Array(2 + apdu.length);
  data[0] = (apdu.length >> 8) & 0xff;
  data[1] = apdu.length & 0xff;
  data.set(apdu, 2);
  const packets: Uint8Array[] = [];
  for (let seq = 0, off = 0; off < data.length; seq++, off += PACKET - 5) {
    const p = new Uint8Array(PACKET);
    p[0] = CHANNEL >> 8;
    p[1] = CHANNEL & 0xff;
    p[2] = TAG;
    p[3] = (seq >> 8) & 0xff;
    p[4] = seq & 0xff;
    p.set(data.subarray(off, off + PACKET - 5), 5);
    packets.push(p);
  }
  return packets;
}

/** Accumulates response packets; returns the full response (data + status word) once complete. */
export function createFrameReader(): (packet: Uint8Array) => Uint8Array | null {
  let expected = -1;
  let seq = 0;
  let buf: number[] = [];
  return (p) => {
    if (p.length < 5 || p[0] !== CHANNEL >> 8 || p[1] !== (CHANNEL & 0xff) || p[2] !== TAG) throw new Error("Unexpected data from the Ledger. Unplug it, reopen the Ethereum app and retry.");
    if (((p[3]! << 8) | p[4]!) !== seq) throw new Error("Out-of-order data from the Ledger. Retry.");
    let body = p.subarray(5);
    if (seq === 0) {
      expected = (body[0]! << 8) | body[1]!;
      body = body.subarray(2);
    }
    seq++;
    for (const b of body) if (buf.length < expected) buf.push(b);
    if (buf.length < expected) return null;
    const out = Uint8Array.from(buf);
    expected = -1;
    seq = 0;
    buf = [];
    return out;
  };
}

interface HidLike {
  opened: boolean;
  productName?: string;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(id: number, data: Uint8Array): Promise<void>;
  addEventListener(type: "inputreport", fn: (e: { data: DataView }) => void): void;
  removeEventListener(type: "inputreport", fn: (e: { data: DataView }) => void): void;
}
interface HidApi {
  requestDevice(o: { filters: { vendorId: number }[] }): Promise<HidLike[]>;
}

export function webHidSupported(nav: unknown = typeof navigator === "undefined" ? undefined : navigator): boolean {
  return Boolean(nav && typeof (nav as { hid?: { requestDevice?: unknown } }).hid?.requestDevice === "function");
}

/** Must run inside a click: it opens the browser's device picker. */
export async function openWebHidTransport(hid: HidApi | undefined = (typeof navigator === "undefined" ? undefined : (navigator as unknown as { hid?: HidApi }).hid)): Promise<LedgerTransport> {
  if (!hid?.requestDevice) throw new Error("This browser cannot talk to a Ledger over USB. Use Chrome, Edge or Brave on a computer.");
  const devices = await hid.requestDevice({ filters: [{ vendorId: LEDGER_VENDOR_ID }] });
  const device = devices[0];
  if (!device) throw new Error("No Ledger selected. Plug it in, unlock it, open the Ethereum app, then choose it in the browser prompt.");
  if (!device.opened) await device.open().catch((e: unknown) => {
    throw new Error(`Could not open the Ledger (${e instanceof Error ? e.message : String(e)}). Close Ledger Live and other tabs using it, then retry.`);
  });
  return {
    async exchange(apdu) {
      return await new Promise<Uint8Array>((resolve, reject) => {
        const read = createFrameReader();
        const onReport = (e: { data: DataView }): void => {
          try {
            const out = read(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
            if (out) {
              device.removeEventListener("inputreport", onReport);
              resolve(out);
            }
          } catch (err) {
            device.removeEventListener("inputreport", onReport);
            reject(err);
          }
        };
        device.addEventListener("inputreport", onReport);
        (async () => {
          for (const p of frameApdu(apdu)) await device.sendReport(0, p);
        })().catch((err) => {
          device.removeEventListener("inputreport", onReport);
          reject(err);
        });
      });
    },
    async close() {
      await device.close().catch(() => undefined);
    },
  };
}

export function pathToBytes(path: string): Uint8Array {
  const parts = path.replace(/^m\//, "").split("/");
  const out = new Uint8Array(1 + parts.length * 4);
  out[0] = parts.length;
  parts.forEach((part, i) => {
    const hardened = part.endsWith("'");
    const n = (Number(hardened ? part.slice(0, -1) : part) | (hardened ? 0x80000000 : 0)) >>> 0;
    new DataView(out.buffer).setUint32(1 + i * 4, n);
  });
  return out;
}

export function ledgerError(sw: number): Error {
  switch (sw) {
    case 0x6985:
      return Object.assign(new Error("You rejected it on the Ledger."), { code: 4001 });
    case 0x6a80:
      return new Error("The Ledger refused the data. In the Ethereum app open Settings and turn on Blind signing, then retry.");
    case 0x6d00:
    case 0x6e00:
    case 0x6e01:
    case 0x6511:
    case 0x6700:
      return new Error("Open the Ethereum app on the Ledger (not the dashboard), then retry.");
    case 0x5515:
    case 0x6b0c:
    case 0x6faa:
      return new Error("The Ledger is locked. Unlock it with your PIN, open the Ethereum app, then retry.");
    default:
      return new Error(`The Ledger returned status 0x${sw.toString(16)}. Reopen the Ethereum app and retry.`);
  }
}

async function send(t: LedgerTransport, ins: number, p1: number, data: Uint8Array): Promise<Uint8Array> {
  const apdu = new Uint8Array(5 + data.length);
  apdu.set([0xe0, ins, p1, 0x00, data.length]);
  apdu.set(data, 5);
  const res = await t.exchange(apdu);
  const sw = (res[res.length - 2]! << 8) | res[res.length - 1]!;
  if (sw !== 0x9000) throw ledgerError(sw);
  return res.subarray(0, res.length - 2);
}

/** Ethereum-app address at a BIP-44 path (no on-device confirmation). */
export async function ledgerAddress(t: LedgerTransport, path: string): Promise<Address> {
  const res = await send(t, 0x02, 0x00, pathToBytes(path));
  const pubLen = res[0]!;
  const addrLen = res[1 + pubLen]!;
  const ascii = new TextDecoder().decode(res.subarray(2 + pubLen, 2 + pubLen + addrLen));
  return getAddress(`0x${ascii}`);
}

/** Signs an unsigned serialized transaction (typed txs include their 0x02 prefix). Confirmation happens on the device. */
export async function ledgerSign(t: LedgerTransport, path: string, rawTx: Hex): Promise<{ v: number; r: Hex; s: Hex }> {
  const tx = hexToBytes(rawTx);
  const p = pathToBytes(path);
  let off = 0;
  let res: Uint8Array = new Uint8Array();
  for (let first = true; off < tx.length || first; first = false) {
    const room = 150 - (first ? p.length : 0);
    const chunk = tx.subarray(off, off + room);
    off += chunk.length;
    const data = first ? new Uint8Array([...p, ...chunk]) : chunk;
    res = await send(t, 0x04, first ? 0x00 : 0x80, data);
  }
  if (res.length < 65) throw new Error("The Ledger returned an incomplete signature.");
  return { v: res[0]!, r: bytesToHex(res.subarray(1, 33)), s: bytesToHex(res.subarray(33, 65)) };
}

/** Ledger Live account paths 0..4, then legacy-style 0..2. The owner Ledger is the first one that matches. */
export const LEDGER_PATHS = [0, 1, 2, 3, 4].map((i) => `44'/60'/${i}'/0/0`).concat([0, 1, 2].map((i) => `44'/60'/0'/${i}`));

export interface LedgerChain { id: number; rpc: string }
export interface LedgerProvider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on(): void;
  readonly address: Address;
  readonly path: string;
  disconnect(): Promise<void>;
}

export async function createLedgerProvider(opts: { transport: LedgerTransport; chain: () => LedgerChain; preferAddress?: string | null }): Promise<LedgerProvider> {
  const { transport } = opts;
  let found: { path: string; address: Address } | null = null;
  for (const path of LEDGER_PATHS) {
    const address = await ledgerAddress(transport, path);
    found ??= { path, address };
    if (opts.preferAddress && address.toLowerCase() === opts.preferAddress.toLowerCase()) {
      found = { path, address };
      break;
    }
    if (!opts.preferAddress) break;
  }
  const { path, address } = found!;
  const rpc = () => createPublicClient({ transport: http(opts.chain().rpc) });
  const hex = (n: number | bigint): Hex => `0x${n.toString(16)}`;

  async function sendTransaction(p: { from?: string; to?: string; data?: Hex; value?: Hex; gas?: Hex }): Promise<Hex> {
    if (p.from && p.from.toLowerCase() !== address.toLowerCase()) throw new Error("That transaction is from a different account than the connected Ledger.");
    const { id } = opts.chain();
    const client = rpc();
    const value = p.value ? BigInt(p.value) : 0n;
    const to = p.to ? getAddress(p.to) : undefined;
    const data = p.data;
    const nonce = await client.getTransactionCount({ address, blockTag: "pending" });
    const gas = p.gas ? BigInt(p.gas) : await client.estimateGas({ account: address, to, data, value });
    const fees = await client.estimateFeesPerGas();
    const unsigned = serializeTransaction({ type: "eip1559", chainId: id, nonce, to, value, data, gas, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas });
    const sig = await ledgerSign(transport, path, unsigned);
    const yParity = sig.v > 1 ? (sig.v - 27) & 1 : sig.v;
    const signed = serializeTransaction({ type: "eip1559", chainId: id, nonce, to, value, data, gas, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas }, { r: sig.r, s: sig.s, yParity: yParity as 0 | 1 });
    const signer = await recoverTransactionAddress({ serializedTransaction: signed as never });
    if (signer.toLowerCase() !== address.toLowerCase()) throw new Error("The Ledger signature did not match its address. Nothing was sent.");
    return await client.sendRawTransaction({ serializedTransaction: signed });
  }

  return {
    address,
    path,
    on() {},
    async disconnect() {
      await transport.close();
    },
    async request({ method, params }) {
      const list = (Array.isArray(params) ? params : []) as unknown[];
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts":
          return [address];
        case "eth_chainId":
          return hex(opts.chain().id);
        case "wallet_switchEthereumChain": {
          const want = Number((list[0] as { chainId?: string } | undefined)?.chainId);
          if (want !== opts.chain().id) throw new Error("Pick the network on this page; the Ledger follows it.");
          return null;
        }
        case "eth_sendTransaction":
          return await sendTransaction(list[0] as Parameters<typeof sendTransaction>[0]);
        default:
          // Reads go straight to the network's public RPC.
          return await rpc().request({ method: method as never, params: params as never });
      }
    },
  };
}
