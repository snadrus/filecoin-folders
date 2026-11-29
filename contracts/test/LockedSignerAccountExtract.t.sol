// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {LockedSignerAccountV2, LockedSignerAccountBeaconFactory} from "../src/LockedSignerAccountV2.sol";
import {LockedSignerAccountV3} from "../src/LockedSignerAccountV3.sol";
import {UpgradeableBeacon} from "../src/beacon/Beacon.sol";
import {LPay, LToken, LSKR, LReg, LFWSS, LRegistry} from "./LockedSignerAccountV2.t.sol";

/// @notice Extract-protection audit: passkey owner and session key are the attackers.
///         Covers V2 (live beacon impl) and reclaim-enabled V3.
contract LockedSignerAccountExtractTest is Test {
    uint256 constant USER_PK = 0xA11CE;
    uint256 constant SESS_PK = 0x5E55;
    uint256 constant EXP = 2_000_000_000;
    address user;
    address sess;
    address admin = address(0xAD);
    address treasury = address(0x7EA);
    address attacker = address(0x0BAD);

    LPay pay;
    LToken tok;
    LSKR skr;
    LFWSS fwss;
    LRegistry reg;
    LockedSignerAccountBeaconFactory factory;
    LockedSignerAccountV2 v2;
    LockedSignerAccountV3 v3;

    bytes4 constant SEL_PERMIT = bytes4(keccak256("permit(address,address,uint256,uint256,uint8,bytes32,bytes32)"));
    bytes4 constant SEL_DEC_ALLOW = bytes4(keccak256("decreaseAllowance(address,uint256)"));
    bytes4 constant SEL_CREATE_RAIL = bytes4(keccak256("createRail(address,address,address,address,uint256,address)"));
    bytes4 constant SEL_MOD_LOCK = bytes4(keccak256("modifyRailLockup(uint256,uint256,uint256)"));
    bytes4 constant SEL_MOD_PAY = bytes4(keccak256("modifyRailPayment(uint256,uint256,uint256)"));
    bytes4 constant SEL_SETTLE = bytes4(keccak256("settleRail(uint256,uint256)"));
    bytes4 constant SEL_TERM_RAIL = bytes4(keccak256("terminateRail(uint256)"));
    bytes4 constant SEL_DEP_AUTH = bytes4(keccak256("depositWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)"));
    bytes4 constant SEL_UPGRADE = bytes4(keccak256("upgradeTo(address)"));
    bytes4 constant SEL_1271 = bytes4(keccak256("isValidSignature(bytes32,bytes)"));

    function setUp() public {
        user = vm.addr(USER_PK);
        sess = vm.addr(SESS_PK);
        pay = new LPay();
        tok = new LToken();
        skr = new LSKR();
        reg = new LRegistry();
        fwss = new LFWSS(address(pay), address(skr), address(tok), address(new LReg()));
        factory = new LockedSignerAccountBeaconFactory(address(fwss), address(reg), admin, treasury);
        v2 = factory.create(user, 0, 0, 0, EXP);
        pay.credit(address(v2), 100);
        tok.credit(address(v2), 50);
        vm.deal(address(v2), 1 ether);

        LockedSignerAccountV3 impl = new LockedSignerAccountV3(address(factory), treasury);
        UpgradeableBeacon beacon = factory.beacon();
        vm.prank(admin);
        beacon.upgradeTo(address(impl));
        v3 = LockedSignerAccountV3(address(v2));
        // same proxy, now on V3, for V3 tests; V2 policy is re-tested via a second un-upgraded account
    }

    function _v2() internal returns (LockedSignerAccountV2) {
        // Fresh V2 account that is not upgraded, matching live beacons.
        LockedSignerAccountBeaconFactory f2 = new LockedSignerAccountBeaconFactory(address(fwss), address(reg), admin, treasury);
        LockedSignerAccountV2 a = f2.create(user, 0, 0, 0, EXP);
        pay.credit(address(a), 100);
        tok.credit(address(a), 50);
        vm.deal(address(a), 1 ether);
        return a;
    }

    function _exec(address acct, uint256 pk, address target, uint256 value, bytes memory data) internal returns (bytes memory) {
        uint256 n = LockedSignerAccountV2(acct).nonce();
        uint256 dl = block.timestamp + 60;
        bytes32 digest = LockedSignerAccountV2(acct).executeDigest(target, value, data, n, dl);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return LockedSignerAccountV2(acct).execute(target, value, data, n, dl, abi.encodePacked(r, s, v));
    }

    function exec(address acct, uint256 pk, address target, uint256 value, bytes memory data) external {
        _exec(acct, pk, target, value, data);
    }

    function _addSession(address acct) internal {
        _exec(acct, USER_PK, acct, 0, abi.encodeCall(LockedSignerAccountV2.addSessionKey, (sess, EXP)));
    }

    function _blocked(address acct, uint256 pk, address target, uint256 value, bytes memory data, bytes4 sel) internal {
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV2.CallNotAllowed.selector, target, sel));
        this.exec(acct, pk, target, value, data);
    }

    function _blockedV3(address acct, uint256 pk, address target, uint256 value, bytes memory data, bytes4 sel) internal {
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, target, sel));
        this.exec(acct, pk, target, value, data);
    }

    function _permit(address spender) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(SEL_PERMIT, address(0), spender, uint256(1), uint256(1), uint8(0), bytes32(0), bytes32(0));
    }

    // ---------------- V3 (reclaim-enabled; also the pending mainnet/calib impl) ----------------

    function test_v3_ownerAndSessionCannotTransferOrApproveTokenToSelf() public {
        _addSession(address(v3));
        bytes memory tr = abi.encodeCall(LToken.transfer, (user, 1));
        bytes memory trSess = abi.encodeCall(LToken.transfer, (sess, 1));
        bytes memory appr = abi.encodeCall(LToken.approve, (user, 1));
        bytes memory inc = abi.encodeCall(LToken.increaseAllowance, (user, 1));
        bytes memory dec = abi.encodeWithSelector(SEL_DEC_ALLOW, user, uint256(1));
        bytes memory tf = abi.encodeCall(LToken.transferFrom, (address(v3), user, 1));
        _blockedV3(address(v3), USER_PK, address(tok), 0, tr, LToken.transfer.selector);
        _blockedV3(address(v3), SESS_PK, address(tok), 0, tr, LToken.transfer.selector);
        _blockedV3(address(v3), USER_PK, address(tok), 0, trSess, LToken.transfer.selector);
        _blockedV3(address(v3), USER_PK, address(tok), 0, appr, LToken.approve.selector);
        _blockedV3(address(v3), SESS_PK, address(tok), 0, appr, LToken.approve.selector);
        _blockedV3(address(v3), USER_PK, address(tok), 0, inc, LToken.increaseAllowance.selector);
        _blockedV3(address(v3), SESS_PK, address(tok), 0, inc, LToken.increaseAllowance.selector);
        _blockedV3(address(v3), USER_PK, address(tok), 0, dec, SEL_DEC_ALLOW);
        _blockedV3(address(v3), SESS_PK, address(tok), 0, dec, SEL_DEC_ALLOW);
        _blockedV3(address(v3), USER_PK, address(tok), 0, tf, LToken.transferFrom.selector);
        _blockedV3(address(v3), SESS_PK, address(tok), 0, tf, LToken.transferFrom.selector);
        assertEq(tok.balanceOf(user), 0);
        assertEq(tok.balanceOf(sess), 0);
    }

    function test_v3_ownerAndSessionCannotPermitAttacker() public {
        _addSession(address(v3));
        bytes memory bad = _permit(user);
        _blockedV3(address(v3), USER_PK, address(tok), 0, bad, SEL_PERMIT);
        _blockedV3(address(v3), SESS_PK, address(tok), 0, bad, SEL_PERMIT);
        // Owner may permit only Pay/FWSS (token stays inside the allowlist).
        _exec(address(v3), USER_PK, address(tok), 0, _permit(address(pay)));
    }

    function test_v3_noERC1271PermitOracle() public {
        (bool ok, bytes memory ret) = address(v3).call(abi.encodeWithSelector(SEL_1271, bytes32(uint256(1)), bytes("")));
        assertFalse(ok);
        assertEq(ret.length, 0);
    }

    function _payBlockedBoth(bytes memory data) internal {
        _blockedV3(address(v3), USER_PK, address(pay), 0, data, bytes4(data));
        _blockedV3(address(v3), SESS_PK, address(pay), 0, data, bytes4(data));
    }

    function test_v3_ownerAndSessionCannotWithdrawOrRedirectPay() public {
        _addSession(address(v3));
        _payBlockedBoth(abi.encodeCall(LPay.withdrawTo, (address(tok), user, 1)));
        _payBlockedBoth(abi.encodeCall(LPay.withdraw, (address(tok), 1)));
        _payBlockedBoth(abi.encodeCall(LPay.deposit, (address(tok), user, 1)));
        _payBlockedBoth(abi.encodeCall(LPay.setOperatorApproval, (address(tok), attacker, true, type(uint256).max, type(uint256).max, type(uint256).max)));
        _payBlockedBoth(abi.encodeWithSignature("increaseOperatorApproval(address,address,uint256,uint256)", address(tok), attacker, uint256(1), uint256(1)));
        _payBlockedBoth(abi.encodeWithSelector(SEL_CREATE_RAIL, address(tok), address(v3), attacker, address(0), uint256(1), address(0)));
        _payBlockedBoth(abi.encodeWithSelector(SEL_MOD_LOCK, uint256(1), uint256(1), uint256(1)));
        _payBlockedBoth(abi.encodeWithSelector(SEL_MOD_PAY, uint256(1), uint256(1), uint256(1)));
        _payBlockedBoth(abi.encodeWithSelector(SEL_SETTLE, uint256(1), uint256(1)));
        _payBlockedBoth(abi.encodeWithSelector(SEL_TERM_RAIL, uint256(1)));
        _payBlockedBoth(abi.encodeWithSelector(SEL_DEP_AUTH, address(tok), attacker, uint256(1), uint256(1), uint256(1), bytes32(0), uint8(0), bytes32(0), bytes32(0)));
        assertEq(pay.bal(user), 0);
        assertEq(pay.bal(sess), 0);
        assertEq(pay.bal(attacker), 0);
    }

    function test_v3_ownerAndSessionCannotLoginSkROrSweepOrReinit() public {
        _addSession(address(v3));
        bytes32[] memory perms = new bytes32[](1);
        perms[0] = v3.CREATE_DATA_SET();
        bytes memory login = abi.encodeCall(LSKR.login, (attacker, EXP, perms, "fifolders"));
        _blockedV3(address(v3), USER_PK, address(skr), 0, login, LSKR.login.selector);
        _blockedV3(address(v3), SESS_PK, address(skr), 0, login, LSKR.login.selector);
        assertEq(skr.authorizationExpiry(address(v3), attacker, perms[0]), 0);

        vm.prank(user);
        vm.expectRevert(LockedSignerAccountV3.NotAdmin.selector);
        v3.sweep(1);
        vm.prank(sess);
        vm.expectRevert(LockedSignerAccountV3.NotAdmin.selector);
        v3.sweep(1);
        _blockedV3(address(v3), USER_PK, address(v3), 0, abi.encodeCall(LockedSignerAccountV3.sweep, (1)), LockedSignerAccountV3.sweep.selector);
        _blockedV3(address(v3), SESS_PK, address(v3), 0, abi.encodeCall(LockedSignerAccountV3.sweep, (1)), LockedSignerAccountV3.sweep.selector);

        vm.prank(user);
        vm.expectRevert(LockedSignerAccountV3.NotFactory.selector);
        v3.initialize(attacker, 0, 0, EXP);
        vm.prank(address(factory));
        vm.expectRevert(LockedSignerAccountV3.AlreadyInitialized.selector);
        v3.initialize(attacker, 0, 0, EXP);
        vm.prank(address(factory));
        vm.expectRevert(LockedSignerAccountV3.NotUnassigned.selector);
        v3.assignOwner(attacker, 0, 0);
        assertEq(v3.owner(), user);
    }

    function test_v3_ownerAndSessionCannotSendFilToSelfOrThirdParty() public {
        _addSession(address(v3));
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, user, bytes4(0)));
        this.exec(address(v3), USER_PK, user, 1, hex"00");
        vm.expectRevert(LockedSignerAccountV3.ValueNotAllowed.selector);
        this.exec(address(v3), SESS_PK, address(reg), 1, abi.encodeCall(LRegistry.commit, (bytes32(0), bytes32(0), "x", 0)));
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, attacker, bytes4(hex"aaaaaaa0")));
        this.exec(address(v3), USER_PK, attacker, 1, hex"aaaaaaa0");
        assertEq(user.balance, 0);
        assertEq(sess.balance, 0);
        assertEq(attacker.balance, 0);
        assertEq(address(v3).balance, 1 ether);
        // No receive/fallback on the implementation: bare FIL is rejected.
        vm.deal(user, 1 ether);
        vm.prank(user);
        (bool ok,) = address(v3).call{value: 1 wei}("");
        assertFalse(ok);
        assertEq(address(v3).balance, 1 ether);
    }

    function test_v3_requestDataSetPinsApprovedPayeeAndBlocksDirectCall() public {
        _addSession(address(v3));
        string[] memory none = new string[](0);
        vm.expectRevert(LockedSignerAccountV3.NotSelf.selector);
        v3.requestDataSet(2, 1, none, none);
        // unapproved provider
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallFailed.selector, abi.encodeWithSelector(LockedSignerAccountV3.ProviderNotApproved.selector, uint256(9))));
        this.exec(address(v3), USER_PK, address(v3), 0, abi.encodeCall(LockedSignerAccountV3.requestDataSet, (9, 1, none, none)));
        address signer = abi.decode(
            _exec(address(v3), USER_PK, address(v3), 0, abi.encodeCall(LockedSignerAccountV3.requestDataSet, (2, 42, none, none))),
            (address)
        );
        assertEq(signer, v3.createDataSetSigner(42, address(uint160(0x5002)), none, none));
        // session may request, not addSessionKey
        _exec(address(v3), SESS_PK, address(v3), 0, abi.encodeCall(LockedSignerAccountV3.requestDataSet, (2, 43, none, none)));
        _blockedV3(
            address(v3), SESS_PK, address(v3), 0,
            abi.encodeCall(LockedSignerAccountV3.addSessionKey, (attacker, EXP)),
            LockedSignerAccountV3.addSessionKey.selector
        );
    }

    function test_v3_upgradeToInitializeAndBeaconStealDoNotMoveFunds() public {
        UpgradeableBeacon beacon = factory.beacon();
        address impl = beacon.implementation();
        vm.expectRevert(); // beacon NotOwner, wrapped as CallFailed
        this.exec(address(v3), USER_PK, address(beacon), 0, abi.encodeWithSelector(SEL_UPGRADE, attacker));
        _addSession(address(v3));
        vm.expectRevert();
        this.exec(address(v3), SESS_PK, address(beacon), 0, abi.encodeWithSelector(SEL_UPGRADE, attacker));
        assertEq(beacon.implementation(), impl);
        assertEq(v3.owner(), user);
        assertEq(pay.bal(user), 0);
    }

    function testFuzz_v3_ownerCannotApproveOrSendTokenOffAllowlist(address to) public {
        vm.assume(to != address(pay) && to != address(fwss));
        _blockedV3(address(v3), USER_PK, address(tok), 0, abi.encodeCall(LToken.transfer, (to, 1)), LToken.transfer.selector);
        _blockedV3(address(v3), USER_PK, address(tok), 0, abi.encodeCall(LToken.approve, (to, 1)), LToken.approve.selector);
        _blockedV3(address(v3), USER_PK, address(tok), 0, _permit(to), SEL_PERMIT);
    }

    function testFuzz_v3_sessionCannotTouchTokenPaySkrOrValue(address target, bytes4 sel, uint96 value) public {
        _addSession(address(v3));
        if (target == address(v3) && sel == LockedSignerAccountV3.requestDataSet.selector && value == 0) return;
        if (target != address(tok) && target != address(pay) && target != address(skr) && target != address(v3) && value == 0) {
            if (
                sel != LToken.transfer.selector && sel != LToken.transferFrom.selector && sel != LToken.approve.selector
                    && sel != LToken.increaseAllowance.selector && sel != SEL_DEC_ALLOW && sel != SEL_PERMIT
                    && sel != LPay.deposit.selector && sel != LPay.withdraw.selector && sel != LPay.withdrawTo.selector
                    && sel != LPay.setOperatorApproval.selector && sel != bytes4(keccak256("increaseOperatorApproval(address,address,uint256,uint256)"))
                    && sel != bytes4(keccak256("depositWithPermit(address,address,uint256,uint256,uint8,bytes32,bytes32)"))
                    && sel != bytes4(keccak256("depositWithPermitAndApproveOperator(address,address,uint256,uint256,uint8,bytes32,bytes32,address,bool,uint256,uint256,uint256)"))
            ) return; // non-fund, non-sensitive: session is allowed (policy)
        }
        bytes memory data = abi.encodePacked(sel, bytes32(uint256(uint160(attacker))), bytes32(uint256(1)));
        if (value != 0) {
            vm.expectRevert(LockedSignerAccountV3.ValueNotAllowed.selector);
            this.exec(address(v3), SESS_PK, target == address(0) ? attacker : target, value, data);
        } else {
            vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV3.CallNotAllowed.selector, target, sel));
            this.exec(address(v3), SESS_PK, target, 0, data);
        }
    }

    // ---------------- live V2 (current beacon implementation) ----------------

    function test_v2_ownerAndSessionCannotExtractTokenOrPayOrFil() public {
        LockedSignerAccountV2 a = _v2();
        _addSession(address(a));
        _blocked(address(a), USER_PK, address(tok), 0, abi.encodeCall(LToken.transfer, (user, 1)), LToken.transfer.selector);
        _blocked(address(a), SESS_PK, address(tok), 0, abi.encodeCall(LToken.transfer, (user, 1)), LToken.transfer.selector);
        _blocked(address(a), USER_PK, address(tok), 0, abi.encodeCall(LToken.approve, (user, 1)), LToken.approve.selector);
        _blocked(address(a), USER_PK, address(tok), 0, _permit(user), SEL_PERMIT);
        _blocked(address(a), SESS_PK, address(tok), 0, _permit(user), SEL_PERMIT);
        _blocked(address(a), USER_PK, address(pay), 0, abi.encodeCall(LPay.withdrawTo, (address(tok), user, 1)), LPay.withdrawTo.selector);
        _blocked(address(a), SESS_PK, address(pay), 0, abi.encodeCall(LPay.withdrawTo, (address(tok), user, 1)), LPay.withdrawTo.selector);
        _blocked(address(a), USER_PK, address(pay), 0, abi.encodeCall(LPay.deposit, (address(tok), user, 1)), LPay.deposit.selector);
        _blocked(address(a), USER_PK, address(pay), 0, abi.encodeCall(LPay.setOperatorApproval, (address(tok), attacker, true, 1, 1, 1)), LPay.setOperatorApproval.selector);
        _blocked(address(a), USER_PK, address(pay), 0, abi.encodeWithSelector(SEL_CREATE_RAIL, address(tok), address(a), attacker, address(0), uint256(1), address(0)), SEL_CREATE_RAIL);
        _blocked(address(a), USER_PK, address(pay), 0, abi.encodeWithSelector(SEL_MOD_PAY, uint256(1), uint256(1), uint256(1)), SEL_MOD_PAY);
        vm.expectRevert(abi.encodeWithSelector(LockedSignerAccountV2.CallNotAllowed.selector, user, bytes4(0)));
        this.exec(address(a), USER_PK, user, 1, hex"00");
        vm.expectRevert(LockedSignerAccountV2.ValueNotAllowed.selector);
        this.exec(address(a), SESS_PK, address(reg), 1, abi.encodeCall(LRegistry.commit, (bytes32(0), bytes32(0), "x", 0)));
        vm.prank(user);
        vm.expectRevert(LockedSignerAccountV2.NotAdmin.selector);
        a.sweep(1);
        (bool ok,) = address(a).call(abi.encodeWithSelector(SEL_1271, bytes32(uint256(1)), bytes("")));
        assertFalse(ok);
        assertEq(pay.bal(user), 0);
        assertEq(tok.balanceOf(user), 0);
        assertEq(user.balance, 0);
    }

    /// @dev Known C1 on live V2 only: owner/session may call SessionKeyRegistry.login. V3 closes this.
    ///      Extraction would still need an FWSS-approved (or registry-registered) payee path; V3 removes the login.
    function test_v2_ownerAndSessionCanCallSkRLogin_C1() public {
        LockedSignerAccountV2 a = _v2();
        _addSession(address(a));
        bytes32[] memory perms = new bytes32[](1);
        perms[0] = a.CREATE_DATA_SET();
        bytes memory login = abi.encodeCall(LSKR.login, (attacker, EXP, perms, "fifolders"));
        _exec(address(a), USER_PK, address(skr), 0, login);
        assertGt(skr.authorizationExpiry(address(a), attacker, perms[0]), 0);
    }

    function testFuzz_v2_ownerCannotSendTokenOffAllowlist(address to) public {
        vm.assume(to != address(pay) && to != address(fwss));
        LockedSignerAccountV2 a = _v2();
        _blocked(address(a), USER_PK, address(tok), 0, abi.encodeCall(LToken.transfer, (to, 1)), LToken.transfer.selector);
        _blocked(address(a), USER_PK, address(tok), 0, abi.encodeCall(LToken.approve, (to, 1)), LToken.approve.selector);
    }
}
