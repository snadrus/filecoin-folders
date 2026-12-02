// Locked accounts on a real FOC devnet: the V3 policy against the real Filecoin Pay, FWSS, SessionKeyRegistry and
// USDFC contracts. Executes are submitted directly (an outsider pays gas) so the chain, not the sponsor, enforces.
import { beforeAll, describe, expect, it } from "vitest";
import { encodeFunctionData, getAddress, parseUnits, type Address, type Hex } from "viem";
import { CreateDataSetPermission, AddPiecesPermission } from "@filoz/synapse-core/session-key";
import { devnetAvailable, erc20, freshKey, loadDevnet, payAbi, payFunds, send, usdfcBalance } from "./lib/devnet.js";
import { beaconAbi, factoryAbi, readState } from "./lib/deploy.js";
import { accountAbi, addSessionKeyData, createAccount, execute, nonceOf, simulateExecute, skrAbi } from "./lib/account.js";
import { eoaIdentity, passkeyIdentity, sessionIdentity } from "./lib/identity.js";

const run = devnetAvailable();

describe.skipIf(!run)("locked accounts on devnet", () => {
  let dn: ReturnType<typeof loadDevnet>;
  let st: ReturnType<typeof readState>;
  let outsider: { key: Hex; address: Address };
  const owner = eoaIdentity();
  let account: Address;
  const session = { id: undefined as ReturnType<typeof sessionIdentity> | undefined };

  beforeAll(async () => {
    dn = loadDevnet();
    st = readState();
    outsider = await freshKey({ fil: "20", usdfc: "100" });
    account = await createAccount(outsider.key, { address: owner.address });
    // Fund the account's Filecoin Pay balance the way the sponsor does (deposit for another address).
    await send(outsider.key, dn.contracts.usdfc, encodeFunctionData({ abi: erc20, functionName: "approve", args: [dn.contracts.pay, parseUnits("100", 18)] }));
    await send(outsider.key, dn.contracts.pay, encodeFunctionData({ abi: payAbi, functionName: "deposit", args: [dn.contracts.usdfc, account, parseUnits("5", 18)] }));
    session.id = sessionIdentity(account);
    const added = await execute(account, owner, outsider.key, { target: account, data: addSessionKeyData(session.id.address, BigInt(Math.floor(Date.now() / 1000) + 86_400)) });
    expect(added.status).toBe("success");
  });

  it("R-OPS-01: the beacon is owned by the Ledger key, the sponsor cannot upgrade, and a Ledger upgradeTo applies to existing accounts at once (no timelock)", async () => {
    expect(getAddress((await dn.pub.readContract({ address: st.beacon, abi: beaconAbi, functionName: "owner" })) as Address)).toBe(st.ledger);
    expect(getAddress((await dn.pub.readContract({ address: st.beacon, abi: beaconAbi, functionName: "implementation" })) as Address)).toBe(st.implV3);
    // Sponsor (factory admin, hot key) tries to switch implementations: reverts.
    await expect(send(st.sponsorKey, st.beacon, encodeFunctionData({ abi: beaconAbi, functionName: "upgradeTo", args: [st.implV2] }))).rejects.toThrow(/revert|execution|failed/i);
    // V2 lets a session key call SessionKeyRegistry (audit C1); V3 does not. Flip with the Ledger and watch the same account.
    const sessionMayCallSkr = () => dn.pub.readContract({ address: account, abi: accountAbi, functionName: "isSessionAllowed", args: [dn.contracts.skr, "0x00000000"] }) as Promise<boolean>;
    expect(await sessionMayCallSkr()).toBe(false);
    await send(st.ledgerKey, st.beacon, encodeFunctionData({ abi: beaconAbi, functionName: "upgradeTo", args: [st.implV2] }));
    expect(await sessionMayCallSkr()).toBe(true);
    await send(st.ledgerKey, st.beacon, encodeFunctionData({ abi: beaconAbi, functionName: "upgradeTo", args: [st.implV3] }));
    expect(await sessionMayCallSkr()).toBe(false);
  });

  it("R-SEC-01: neither the owner nor a session key can withdraw USDFC from Filecoin Pay (mined txs revert, funds stay)", async () => {
    const before = await payFunds(account);
    expect(before).toBe(parseUnits("5", 18));
    const withdraw = encodeFunctionData({ abi: payAbi, functionName: "withdraw", args: [dn.contracts.usdfc, parseUnits("1", 18)] });
    const withdrawTo = encodeFunctionData({ abi: payAbi, functionName: "withdrawTo", args: [dn.contracts.usdfc, outsider.address, parseUnits("1", 18)] });
    for (const signer of [owner, session.id!]) {
      expect((await execute(account, signer, outsider.key, { target: dn.contracts.pay, data: withdraw })).status).toBe("reverted");
      expect((await execute(account, signer, outsider.key, { target: dn.contracts.pay, data: withdrawTo })).status).toBe("reverted");
    }
    expect(await payFunds(account)).toBe(before);
  });

  it("R-SEC-02: the owner can move USDFC only into Filecoin Pay/FWSS: transfer or approve to an outsider and Pay deposits to others revert", async () => {
    // Give the account some loose USDFC too (as if someone sent it tokens).
    await send(outsider.key, dn.contracts.usdfc, encodeFunctionData({ abi: erc20, functionName: "transfer", args: [account, parseUnits("2", 18)] }));
    const loose = await usdfcBalance(account);
    const calls: { target: Address; data: Hex }[] = [
      { target: dn.contracts.usdfc, data: encodeFunctionData({ abi: erc20, functionName: "transfer", args: [outsider.address, parseUnits("1", 18)] }) },
      { target: dn.contracts.usdfc, data: encodeFunctionData({ abi: erc20, functionName: "approve", args: [outsider.address, parseUnits("1", 18)] }) },
      { target: dn.contracts.pay, data: encodeFunctionData({ abi: payAbi, functionName: "deposit", args: [dn.contracts.usdfc, outsider.address, parseUnits("1", 18)] }) },
    ];
    for (const call of calls) expect(await simulateExecute(account, owner, outsider.address, call)).toMatch(/CallNotAllowed/);
    expect((await execute(account, owner, outsider.key, calls[0]!)).status).toBe("reverted");
    expect(await usdfcBalance(account)).toBe(loose);
    // Allowed: approve Filecoin Pay and deposit into this account's own Pay balance.
    expect(await simulateExecute(account, owner, outsider.address, { target: dn.contracts.usdfc, data: encodeFunctionData({ abi: erc20, functionName: "approve", args: [dn.contracts.pay, parseUnits("1", 18)] }) })).toBe("ok");
  });

  it("R-SEC-03 R-SEC-01: a session key cannot touch the token, Filecoin Pay, fund selectors or send value", async () => {
    const s = session.id!;
    const cases: { target: Address; data: Hex; value?: bigint }[] = [
      { target: dn.contracts.usdfc, data: encodeFunctionData({ abi: erc20, functionName: "approve", args: [dn.contracts.pay, 1n] }) },
      { target: dn.contracts.pay, data: encodeFunctionData({ abi: payAbi, functionName: "deposit", args: [dn.contracts.usdfc, account, 1n] }) },
      { target: account, data: addSessionKeyData(outsider.address, 9_999_999_999n) },
      { target: outsider.address, data: encodeFunctionData({ abi: erc20, functionName: "transfer", args: [outsider.address, 1n] }) },
    ];
    for (const call of cases) expect(await simulateExecute(account, s, outsider.address, call)).toMatch(/CallNotAllowed|ValueNotAllowed|NotSelf/);
    expect(await simulateExecute(account, s, outsider.address, { target: outsider.address, data: "0x12345678", value: 1n })).toMatch(/ValueNotAllowed|CallNotAllowed/);
  });

  it("R-SEC-04: neither owner nor session key can log a third-party key into SessionKeyRegistry, so an outsider cannot open a dataset billed to the account (audit C1)", async () => {
    const attacker = (await freshKey()).address;
    const login = encodeFunctionData({ abi: skrAbi, functionName: "login", args: [attacker, BigInt(Math.floor(Date.now() / 1000) + 86_400 * 365), [CreateDataSetPermission, AddPiecesPermission], "x"] });
    for (const signer of [owner, session.id!]) expect((await execute(account, signer, outsider.key, { target: dn.contracts.skr, data: login })).status).toBe("reverted");
    for (const permission of [CreateDataSetPermission, AddPiecesPermission]) {
      expect(await dn.pub.readContract({ address: dn.contracts.skr, abi: skrAbi, functionName: "authorizationExpiry", args: [account, attacker, permission] })).toBe(0n);
    }
    // The browser session key itself was installed by addSessionKey with FWSS scopes (that is how uploads work).
    expect(await dn.pub.readContract({ address: dn.contracts.skr, abi: skrAbi, functionName: "authorizationExpiry", args: [account, session.id!.address, AddPiecesPermission] })).toBeGreaterThan(0n);
    // ...but never CreateDataSet: new datasets only go through requestDataSet at approved providers (V3).
    expect(await dn.pub.readContract({ address: dn.contracts.skr, abi: skrAbi, functionName: "authorizationExpiry", args: [account, session.id!.address, CreateDataSetPermission] })).toBe(0n);
  });

  it("R-SEC-05 R-SEC-06: the sponsor (factory admin) can sweep only unassigned or retired spares, always to the fixed treasury; never an assigned account", async () => {
    const zero = `0x${"0".repeat(64)}` as Hex;
    const pooledHash = await send(st.sponsorKey, st.factory, encodeFunctionData({ abi: [...factoryAbi, { type: "function", name: "createPooled", inputs: [{ type: "uint256" }, { type: "uint256" }], outputs: [{ type: "address" }], stateMutability: "nonpayable" }] as const, functionName: "createPooled", args: [BigInt(Date.now()), 0n] }));
    const receipt = await dn.pub.getTransactionReceipt({ hash: pooledHash });
    const spare = getAddress(`0x${receipt.logs.find((l) => getAddress(l.address) === st.factory)!.topics[1]!.slice(26)}`);
    // Unassigned: nobody can execute (no owner, no passkey).
    expect(await simulateExecute(spare, owner, outsider.address, { target: outsider.address, data: "0x12345678" })).not.toBe("ok");
    await send(outsider.key, dn.contracts.pay, encodeFunctionData({ abi: payAbi, functionName: "deposit", args: [dn.contracts.usdfc, spare, parseUnits("1", 18)] }));
    const treasuryBefore = await payFunds(st.treasury);
    await send(st.sponsorKey, spare, encodeFunctionData({ abi: accountAbi, functionName: "sweep", args: [parseUnits("1", 18)] }));
    expect(await payFunds(spare)).toBe(0n);
    expect((await payFunds(st.treasury)) + (await usdfcBalance(st.treasury)) - treasuryBefore).toBeGreaterThanOrEqual(parseUnits("1", 18));
    // Assigned (user-owned) account: sweep reverts.
    await expect(send(st.sponsorKey, account, encodeFunctionData({ abi: accountAbi, functionName: "sweep", args: [1n] }))).rejects.toThrow(/revert|execution|failed/i);
    void zero;
  });

  it("R-ACC-01: a passkey-owned account verifies P-256 WebAuthn signatures on chain; a wrong passkey or a replayed signature is refused", async () => {
    const passkey = passkeyIdentity();
    const other = passkeyIdentity();
    const pkAccount = await createAccount(outsider.key, { x: passkey.x, y: passkey.y });
    const key = sessionIdentity(pkAccount);
    const data = addSessionKeyData(key.address, BigInt(Math.floor(Date.now() / 1000) + 3600));
    expect((await execute(pkAccount, other, outsider.key, { target: pkAccount, data })).status).toBe("reverted");
    const nonce = await nonceOf(pkAccount);
    const ok = await execute(pkAccount, passkey, outsider.key, { target: pkAccount, data });
    expect(ok.status).toBe("success");
    expect(await nonceOf(pkAccount)).toBe(nonce + 1n);
    expect(await dn.pub.readContract({ address: pkAccount, abi: accountAbi, functionName: "sessionSigners", args: [key.address] })).toBeGreaterThan(0n);
    // Replay of the same signed payload: the stale nonce is rejected.
    const tx = await dn.pub.getTransaction({ hash: ok.hash });
    const replay = await dn.pub.call({ account: outsider.address, to: pkAccount, data: tx.input }).then(() => "ok", (e: Error) => e.message);
    expect(replay).not.toBe("ok");
  });
});
