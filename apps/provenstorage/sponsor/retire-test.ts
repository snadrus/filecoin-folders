// WARNING: do NOT run --sweep with the live sponsor key while the Worker is up (nonce collisions). --terminate works with ANY funded key as SPONSOR_KEY (it is only the gas payer for passkey-signed owner calls); sweeps run in the Worker cron (SPONSOR_SWEEP_TEST_ACCOUNTS).
// Calibration-only ops CLI: retire the throwaway TEST accounts we hold the (virtual) passkeys for, then admin-sweep what is free.
//   SPONSOR_KEY=0x… tsx apps/provenstorage/sponsor/retire-test.ts --accounts accounts.json [--creds <dir>] [--terminate] [--sweep]
// accounts.json is an explicit JSON array of 0x account addresses (we never discover accounts: a customer's account is never touched).
// --terminate: for each account whose passkey we hold, sign FWSS.terminateService(dataSetId) as the owner and relay it (the
//              proper owner path; the account's own isOwnerAllowed policy still applies). The 30-day lockup then runs out.
// --sweep:     admin sweep() of the free Pay funds (funds - lockup) to the factory treasury (the sponsor). Destination is fixed by
//              the contract; owners and session keys still cannot extract anything.
// Mainnet is refused. Never prints keys.
import { createHash, createPrivateKey, createPublicKey, sign as nodeSign } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { encodeFunctionData, formatUnits, getAddress, hexToBytes, parseAbi, toHex, type Address, type Hex } from "viem";
import { NETWORK, SponsorWalletRelayer, publicClient, chainFor } from "./relayer.js";
import { explorerTx, sweepAccount } from "./sweeplib.js";
import { EXECUTE_TYPES, derToRS, encodeContractAssertion, executeDomain, lockedAccountAbi, lockedFactoryAbi } from "../src/sponsored-abi.js";

if (NETWORK !== "calibration") throw new Error("retire-test is Calibration-only");
const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const flag = (name: string) => process.argv.includes(name);
const accountsFile = arg("--accounts");
if (!accountsFile) throw new Error("--accounts <json file of 0x addresses> is required");
const credsDir = arg("--creds") ?? "/home/box/.secrets/bots/fil-gasless/webauthn";
const FACTORY = (process.env.SPONSOR_FACTORY ?? "0x228867301f1f0EaF75b5d7af62F3c44e1796A56D") as Address;
const STATE_VIEW = "0x1B68d64f01bAa42014B9774605867BF4eDC0320f" as Address; // FWSS StateView (Calibration)
const stateAbi = parseAbi([
  "function clientDataSets(address payer) view returns (uint256[])",
  "function getDataSet(uint256 id) view returns ((uint256 pdpRailId,uint256 cacheMissRailId,uint256 cdnRailId,address payer,address payee,address serviceProvider,uint256 commissionBps,uint256 clientDataSetId,uint256 pdpEndEpoch,uint256 providerId,uint256 cdnEndEpoch))",
]);
const FWSS = chainFor("calibration").contracts.fwss?.address as Address | undefined ?? ("0x02925630df557F957f70E112bA06e50965417CA0" as Address);

const pub = publicClient();
const relayer = new SponsorWalletRelayer(process.env.SPONSOR_KEY as Hex);
const accounts = (JSON.parse(readFileSync(accountsFile, "utf8")) as string[]).map((a) => getAddress(a));

// Index every saved virtual passkey by its public key (x,y); the private key never leaves this process.
type Cred = { rpId: string; key: ReturnType<typeof createPrivateKey> };
const creds = new Map<string, Cred>();
if (existsSync(credsDir)) {
  for (const file of readdirSync(credsDir).filter((f) => f.endsWith(".json"))) {
    try {
      const saved = JSON.parse(readFileSync(`${credsDir}/${file}`, "utf8")) as { rpId?: string; credentials?: { privateKey?: string; rpId?: string }[] };
      for (const c of saved.credentials ?? []) {
        if (!c.privateKey) continue;
        const key = createPrivateKey({ key: Buffer.from(c.privateKey, "base64"), format: "der", type: "pkcs8" });
        const jwk = createPublicKey(key).export({ format: "jwk" }) as { x: string; y: string };
        const xy = `${Buffer.from(jwk.x, "base64url").toString("hex")}:${Buffer.from(jwk.y, "base64url").toString("hex")}`;
        creds.set(xy, { rpId: c.rpId || saved.rpId || "scionbase.ai", key });
      }
    } catch { /* not a credential file */ }
  }
}
console.log(`indexed ${creds.size} saved passkey(s); ${accounts.length} account(s) listed`);

function assertion(cred: Cred, digest: Hex) {
  const authenticatorData = Buffer.concat([createHash("sha256").update(cred.rpId).digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
  const clientDataJSON = JSON.stringify({ type: "webauthn.get", challenge: Buffer.from(hexToBytes(digest)).toString("base64url"), origin: `https://${NETWORK === "calibration" ? "cal.scionbase.ai" : ""}`, crossOrigin: false });
  const signedData = Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]);
  const der = nodeSign("sha256", signedData, cred.key);
  const { r, s } = derToRS(new Uint8Array(der));
  return encodeContractAssertion({ authenticatorData: toHex(authenticatorData), clientDataJSON, signature: `0x${r.slice(2)}${s.slice(2)}` as Hex });
}

let swept = 0;
for (const account of accounts) {
  const tag = `${account.slice(0, 8)}…${account.slice(-4)}`;
  try {
    const isAccount = await pub.readContract({ address: FACTORY, abi: lockedFactoryAbi, functionName: "isAccount", args: [account] }).catch(() => false);
    if (!isAccount) { console.log(`${tag} skip: not an account of the Calibration factory`); continue; }
    const [x, y, owner] = await Promise.all(["passkeyX", "passkeyY", "owner"].map((fn) => pub.readContract({ address: account, abi: lockedAccountAbi, functionName: fn as "owner" })));
    const cred = creds.get(`${String(x).slice(2)}:${String(y).slice(2)}`);
    const ownedBySponsor = String(owner).toLowerCase() === relayer.address.toLowerCase();
    if (flag("--terminate")) {
      const ids = (await pub.readContract({ address: STATE_VIEW, abi: stateAbi, functionName: "clientDataSets", args: [account] })) as readonly bigint[];
      for (const id of ids) {
        const ds = await pub.readContract({ address: STATE_VIEW, abi: stateAbi, functionName: "getDataSet", args: [id] });
        if (ds.pdpEndEpoch !== 0n) { console.log(`${tag} dataset ${id} already terminated (end epoch ${ds.pdpEndEpoch})`); continue; }
        if (!cred && !ownedBySponsor) { console.log(`${tag} dataset ${id} NOT terminated: no saved passkey for this account (not ours to close)`); continue; }
        const data = encodeFunctionData({ abi: parseAbi(["function terminateService(uint256 dataSetId)"]), functionName: "terminateService", args: [id] });
        const nonce = (await pub.readContract({ address: account, abi: lockedAccountAbi, functionName: "nonce" })) as bigint;
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
        let signature: Hex;
        if (cred) {
          const digest = (await pub.readContract({ address: account, abi: lockedAccountAbi, functionName: "executeDigest", args: [FWSS, 0n, data, nonce, deadline] })) as Hex;
          signature = assertion(cred, digest);
        } else {
          signature = await relayer.signTypedData({ domain: executeDomain(chainFor("calibration").id, account), types: EXECUTE_TYPES, primaryType: "Execute", message: { target: FWSS, value: 0n, data, nonce, deadline } });
        }
        const receipt = await relayer.relay({ to: account, label: `terminate ${account} dataset ${id}`, data: encodeFunctionData({ abi: lockedAccountAbi, functionName: "execute", args: [FWSS, 0n, data, nonce, deadline, signature] }) });
        console.log(`${tag} dataset ${id} terminated ${explorerTx(NETWORK, receipt.transactionHash)}`);
      }
    }
    if (flag("--sweep")) {
      const r = await sweepAccount(pub, relayer, account, NETWORK, { includeAssigned: true });
      if (r.swept) swept += Number(r.swept);
      console.log(`${tag} funds ${r.funds} lockup ${r.lockup} ${r.hash ? `swept ${r.swept} ${explorerTx(NETWORK, r.hash)}` : r.outcome}`);
    }
  } catch (error) {
    console.log(`${tag} error: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`);
  }
}
console.log(`swept total ${swept.toFixed(4)} USDFC to the treasury; sponsor ${relayer.address} tFIL ${formatUnits(await pub.getBalance({ address: relayer.address }), 18)}`);
