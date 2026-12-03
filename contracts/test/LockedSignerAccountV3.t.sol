// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {LockedSignerAccountV2, LockedSignerAccountBeaconFactory} from "../src/LockedSignerAccountV2.sol";
import {LockedSignerAccountV3} from "../src/LockedSignerAccountV3.sol";
import {UpgradeableBeacon} from "../src/beacon/Beacon.sol";
import {LPay, LToken, LSKR, LReg, LFWSS, LRegistry} from "./LockedSignerAccountV2.t.sol";

contract LockedSignerAccountV3Test is Test {
    LPay pay; LToken tok; LSKR skr; LFWSS fwss; LRegistry reg;
    LockedSignerAccountBeaconFactory f; LockedSignerAccountV3 acct; LockedSignerAccountV3 impl;
    uint256 userPk = 0xA11CE; address user; address admin = address(0xAD); address treasury = address(0x7EA);
    address ledgerTreasury = address(0x1ED6E5);
    uint256 constant EXP = 2_000_000_000;
    uint256 sessPk = 0x5E55; address sess;
    bytes32 constant CREATE_DATA_SET = keccak256(
        "CreateDataSet(uint256 clientDataSetId,address payee,MetadataEntry[] metadata)MetadataEntry(string key,string value)"
    );

    function setUp() public {
        user = vm.addr(userPk);
        sess = vm.addr(sessPk);
        pay = new LPay(); tok = new LToken(); skr = new LSKR(); reg = new LRegistry();
        fwss = new LFWSS(address(pay), address(skr), address(tok), address(new LReg()));
        f = new LockedSignerAccountBeaconFactory(address(fwss), address(reg), admin, treasury);
        LockedSignerAccountV2 v2 = f.create(user, 0, 0, 0, EXP);
        pay.credit(address(v2), 100);
        impl = new LockedSignerAccountV3(address(f), ledgerTreasury);
        UpgradeableBeacon beacon = f.beacon();
        vm.prank(admin); // beacon owner in this test (the Ledger on Calibration and mainnet)
        beacon.upgradeTo(address(impl));
        acct = LockedSignerAccountV3(address(v2));
        // V2 state survives the upgrade.
        assertEq(acct.owner(), user);
        assertEq(acct.sessionExpiry(), EXP);
        assertEq(acct.TREASURY(), ledgerTreasury);
    }

    function _exec(uint256 pk, address target, bytes memory data) internal returns (bytes memory) {
        uint256 n = acct.nonce(); uint256 dl = block.timestamp + 60;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, acct.executeDigest(target, 0, data, n, dl));
        return acct.execute(target, 0, data, n, dl, abi.encodePacked(r, s, v));
    }

    function exec(uint256 pk, address target, bytes memory data) external { _exec(pk, target, data); }

    function _addSession() internal {
        _exec(userPk, address(acct), abi.encodeCall(LockedSignerAccountV3.addSessionKey, (sess, EXP)));
    }

    function _login(address key) internal pure returns (bytes memory) {
        bytes32[] memory p = new bytes32[](1);
        p[0] = CREATE_DATA_SET;
        return abi.encodeCall(LSKR.login, (key, EXP, p, "x"));
    }

    function test_sessionAndOwnerCannotLoginThirdPartyKeys() public {
        _addSession();
        bytes memory data = _login(address(0xBAD));
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, address(skr), LSKR.login.selector));
        this.exec(sessPk, address(skr), data);
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, address(skr), LSKR.login.selector));
        this.exec(userPk, address(skr), data);
        assertEq(skr.authorizationExpiry(address(acct), address(0xBAD), CREATE_DATA_SET), 0);
    }

    function test_sessionAndOwnerCanRequestDataSetAtApprovedProviderOnly() public {
        _addSession();
        string[] memory none = new string[](0);
        bytes memory ok = abi.encodeCall(LockedSignerAccountV3.requestDataSet, (2, 77, none, none));
        address signer = abi.decode(_exec(sessPk, address(acct), ok), (address));
        assertEq(signer, acct.createDataSetSigner(77, address(uint160(0x5002)), none, none));
        assertEq(skr.authorizationExpiry(address(acct), signer, CREATE_DATA_SET), EXP);
        _exec(userPk, address(acct), abi.encodeCall(LockedSignerAccountV3.requestDataSet, (2, 78, none, none)));
        bytes memory bad = abi.encodeCall(LockedSignerAccountV3.requestDataSet, (9, 79, none, none));
        vm.expectRevert();
        this.exec(sessPk, address(acct), bad);
        vm.expectRevert(LockedSignerAccountV3.NotSelf.selector);
        acct.requestDataSet(2, 80, none, none);
    }

    function test_sessionStillCannotAddKeys() public {
        _addSession();
        bytes memory data = abi.encodeCall(LockedSignerAccountV3.addSessionKey, (address(0xBAD), EXP));
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, address(acct), LockedSignerAccountV3.addSessionKey.selector));
        this.exec(sessPk, address(acct), data);
    }

    function test_sweepAdminAnyAccountToFixedTreasury() public {
        // Pre-launch (t142u): admin may reclaim assigned accounts too; destination stays TREASURY.
        // setUp already credited this assigned account with 100.
        vm.prank(user);
        vm.expectRevert(LockedSignerAccountV3.NotAdmin.selector);
        acct.sweep(100);
        vm.prank(admin); f.setTreasury(address(0xEE));
        vm.prank(admin); acct.sweep(100);
        assertEq(pay.bal(ledgerTreasury), 100);
        assertEq(pay.bal(address(0xEE)), 0);
        assertEq(pay.bal(address(acct)), 0);

        vm.prank(admin); LockedSignerAccountV2 spare = f.createPooled(1, EXP);
        pay.credit(address(spare), 50);
        tok.credit(address(spare), 7);
        vm.prank(admin); LockedSignerAccountV3(address(spare)).sweep(50);
        assertEq(pay.bal(ledgerTreasury), 150);
        assertEq(tok.bal(ledgerTreasury), 7);
        assertEq(tok.bal(address(spare)), 0);

        vm.prank(admin); LockedSignerAccountV2 retired = f.createPooled(2, EXP);
        vm.prank(admin); f.assign(retired, admin, 0, 0, 0);
        pay.credit(address(retired), 5);
        vm.prank(admin); LockedSignerAccountV3(address(retired)).sweep(5);
        assertEq(pay.bal(ledgerTreasury), 155);
    }

    function test_userAndSessionCannotSweepOrRedirect() public {
        _addSession();
        pay.credit(address(acct), 20);
        vm.prank(user);
        vm.expectRevert(LockedSignerAccountV3.NotAdmin.selector);
        acct.sweep(20);
        vm.prank(sess);
        vm.expectRevert(LockedSignerAccountV3.NotAdmin.selector);
        acct.sweep(20);
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, address(pay), LPay.withdrawTo.selector));
        this.exec(userPk, address(pay), abi.encodeCall(LPay.withdrawTo, (address(tok), user, 1)));
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, address(pay), LPay.withdrawTo.selector));
        this.exec(sessPk, address(pay), abi.encodeCall(LPay.withdrawTo, (address(tok), user, 1)));
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, address(tok), LToken.transfer.selector));
        this.exec(userPk, address(tok), abi.encodeCall(LToken.transfer, (user, 1)));
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, address(tok), LToken.transfer.selector));
        this.exec(sessPk, address(tok), abi.encodeCall(LToken.transfer, (sess, 1)));
        assertEq(pay.bal(user), 0);
        assertEq(pay.bal(sess), 0);
    }

    function test_beaconOwnerCanSweepToFixedTreasury() public {
        address ledger = address(0xD62B);
        // setUp already credited this assigned account with 100.
        UpgradeableBeacon beacon = f.beacon();
        vm.prank(admin);
        beacon.transferOwnership(ledger);
        // Compromised or rotated factory admin still cannot redirect: TREASURY is immutable.
        vm.prank(admin);
        f.setTreasury(address(0xEE));
        vm.prank(ledger);
        acct.sweep(60);
        assertEq(pay.bal(ledgerTreasury), 60);
        assertEq(pay.bal(address(0xEE)), 0);
        assertEq(pay.bal(ledger), 0);
        // Factory admin can still sweep the remainder after ownership moved to the Ledger.
        vm.prank(admin);
        acct.sweep(40);
        assertEq(pay.bal(ledgerTreasury), 100);
        assertEq(pay.bal(address(acct)), 0);
        vm.prank(user);
        vm.expectRevert(LockedSignerAccountV3.NotAdmin.selector);
        acct.sweep(1);
    }

    function test_adminAddSessionKeyOnlyBeforeFirstExecute() public {
        vm.prank(admin); LockedSignerAccountV2 spare = f.createPooled(3, EXP);
        vm.prank(admin); f.assign(spare, user, 0, 0, 0);
        LockedSignerAccountV3 a = LockedSignerAccountV3(address(spare));
        uint256 n = a.nonce(); uint256 dl = block.timestamp + 60;
        bytes memory data = abi.encodeCall(LockedSignerAccountV3.addSessionKey, (sess, EXP));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(userPk, a.executeDigest(address(a), 0, data, n, dl));
        a.execute(address(a), 0, data, n, dl, abi.encodePacked(r, s, v));
        vm.prank(admin);
        vm.expectRevert(LockedSignerAccountV3.AccountInUse.selector);
        a.adminAddSessionKey(address(0xBAD), EXP);
    }

    function test_adminInstallsPoolSessionOnUnassignedSpareOnly() public {
        vm.prank(admin);
        LockedSignerAccountV2 spare = f.createPooled(9, EXP);
        LockedSignerAccountV3 a = LockedSignerAccountV3(address(spare));
        vm.prank(user);
        vm.expectRevert(LockedSignerAccountV3.NotAdmin.selector);
        a.installPoolSession(sess, EXP);
        vm.prank(admin);
        a.installPoolSession(sess, EXP);
        assertEq(a.sessionSigners(sess), EXP);
        assertEq(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), EXP);
        vm.prank(admin);
        f.assign(spare, user, 0, 0, 0);
        assertEq(a.owner(), user);
        assertEq(a.sessionSigners(sess), EXP);
        vm.prank(admin);
        vm.expectRevert(LockedSignerAccountV3.NotUnassigned.selector);
        a.installPoolSession(address(0xBAD), EXP);
        // Extract protection: session still cannot withdraw or call the token.
        uint256 n = a.nonce(); uint256 dl = block.timestamp + 60;
        bytes memory withdraw = abi.encodeWithSelector(bytes4(keccak256("withdraw(address,uint256)")), address(tok), 1);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sessPk, a.executeDigest(address(pay), 0, withdraw, n, dl));
        vm.expectRevert();
        a.execute(address(pay), 0, withdraw, n, dl, abi.encodePacked(r, s, v));
    }

    // ---- Pre-registered pool session key (t255u): installPoolSession before payment, handed over at assign ----

    function _spareWithPreRegisteredKey(uint256 salt, uint256 keyExpiry) internal returns (LockedSignerAccountV3 a) {
        vm.prank(admin);
        LockedSignerAccountV2 spare = f.createPooled(salt, EXP);
        a = LockedSignerAccountV3(address(spare));
        vm.prank(admin);
        a.installPoolSession(sess, keyExpiry);
    }

    function test_preRegisteredKeyIsLiveBeforePaymentAndAfterAssignWithoutAnyAddSessionKey() public {
        LockedSignerAccountV3 a = _spareWithPreRegisteredKey(21, EXP);
        // Registered on the SessionKeyRegistry for addPieces while the account is still an ownerless spare.
        assertEq(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), EXP);
        assertEq(a.owner(), address(0));
        vm.prank(admin);
        f.assign(LockedSignerAccountV2(address(a)), user, 0, 0, 0);
        // Handover registered nothing new and executed nothing: nonce is still 0, the same key is live for addPieces.
        assertEq(a.nonce(), 0);
        assertEq(a.owner(), user);
        assertEq(a.sessionSigners(sess), EXP);
        assertEq(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), EXP);
        assertGe(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), block.timestamp + 2 hours);
        // Only the (idempotent) initial-session slot is consumed; the owner cannot be pushed out by it.
        assertTrue(a.initialSessionInstalled());
    }

    function test_preRegisteredKeyMayCallAnyContractButNotFundsOrRegistry() public {
        LockedSignerAccountV3 a = _spareWithPreRegisteredKey(22, EXP);
        vm.prank(admin);
        f.assign(LockedSignerAccountV2(address(a)), user, 0, 0, 0);
        uint256 n = a.nonce(); uint256 dl = block.timestamp + 60;
        // Any contract: an arbitrary target and selector pass the session policy.
        assertTrue(a.isSessionAllowed(address(0xC0FFEE), bytes4(0x12345678)));
        assertTrue(a.isSessionAllowed(address(reg), LRegistry.commit.selector));
        bytes memory ok = abi.encodeCall(LRegistry.commit, (bytes32(0), bytes32(0), "", 1));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sessPk, a.executeDigest(address(reg), 0, ok, n, dl));
        a.execute(address(reg), 0, ok, n, dl, abi.encodePacked(r, s, v));
        assertEq(reg.n(), 1);
        // Extract protection is unchanged: no token, Pay or registry calls, no fund selectors, no value.
        _expectSessionDenied(a, address(tok), abi.encodeCall(LToken.transfer, (sess, 1)));
        _expectSessionDenied(a, address(pay), abi.encodeCall(LPay.withdrawTo, (address(tok), sess, 1)));
        _expectSessionDenied(a, address(skr), _login(address(0xBAD)));
        assertEq(tok.bal(sess), 0);
        assertEq(pay.bal(sess), 0);
    }

    function _expectSessionDenied(LockedSignerAccountV3 a, address target, bytes memory data) internal {
        uint256 nn = a.nonce(); uint256 dl = block.timestamp + 60;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sessPk, a.executeDigest(target, 0, data, nn, dl));
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, target, bytes4(data)));
        a.execute(target, 0, data, nn, dl, abi.encodePacked(r, s, v));
    }

    function test_installPoolSessionIsAdminOnlyUnassignedOnlyAndClampedToAccountExpiry() public {
        vm.prank(admin);
        LockedSignerAccountV2 spare = f.createPooled(23, EXP);
        LockedSignerAccountV3 a = LockedSignerAccountV3(address(spare));
        // Neither the owner-to-be, a session key nor a stranger can register a key before payment.
        for (uint256 i; i < 3; i++) {
            address caller = i == 0 ? user : i == 1 ? sess : address(0xBEEF);
            vm.prank(caller);
            vm.expectRevert(LockedSignerAccountV3.NotAdmin.selector);
            a.installPoolSession(sess, EXP);
        }
        vm.prank(admin);
        vm.expectRevert(LockedSignerAccountV3.BadSession.selector);
        a.installPoolSession(address(0), EXP);
        // Headroom: the key can never outlive the account (the worker sets its own ~30 d TTL and refuses < 2 h at handover).
        vm.prank(admin);
        a.installPoolSession(sess, EXP + 1_000_000);
        assertEq(a.sessionSigners(sess), EXP);
        assertEq(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), EXP);
        // A short key stays short; the contract never extends it.
        vm.prank(admin);
        a.installPoolSession(sess, block.timestamp + 3 hours);
        assertEq(a.sessionSigners(sess), block.timestamp + 3 hours);
        // After assign nobody (not even the admin) can install a pool session again.
        vm.prank(admin);
        f.assign(spare, user, 0, 0, 0);
        vm.prank(admin);
        vm.expectRevert(LockedSignerAccountV3.NotUnassigned.selector);
        a.installPoolSession(address(0xBAD), EXP);
    }

    function test_parkedKeyFromPrepareSessionCanBeUpgradedToRegisteredBeforeAssign() public {
        vm.prank(admin);
        LockedSignerAccountV2 spare = f.createPooled(24, EXP);
        LockedSignerAccountV3 a = LockedSignerAccountV3(address(spare));
        vm.prank(admin);
        a.prepareSession(sess, EXP); // what a spare built against the current implementation holds: parked, not registered
        assertEq(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), 0);
        vm.prank(admin);
        a.installPoolSession(sess, EXP); // worker upgrade pass after the beacon moves
        assertEq(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), EXP);
        vm.prank(admin);
        f.assign(spare, user, 0, 0, 0);
        assertEq(a.sessionSigners(sess), EXP);
        assertEq(a.nonce(), 0);
    }
}
