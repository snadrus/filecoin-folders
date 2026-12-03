// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {LockedSignerAccountV2, LockedSignerAccountBeaconFactory} from "../src/LockedSignerAccountV2.sol";
import {LockedSignerAccountV3} from "../src/LockedSignerAccountV3.sol";
import {UpgradeableBeacon} from "../src/beacon/Beacon.sol";

interface ISkrView {
    function authorizationExpiry(address account, address signer, bytes32 permission) external view returns (uint256);
}

/// Fork of Calibration (read-only RPC, nothing is sent): the NEW implementation behind the REAL beacon, factory and
/// SessionKeyRegistry. Run with: FORK_CALIBRATION=1 forge test --match-path test/ForkPoolSession.t.sol
/// The upgradeTo here is a local fork prank, never a real transaction.
contract ForkPoolSessionTest is Test {
    LockedSignerAccountBeaconFactory constant FACTORY = LockedSignerAccountBeaconFactory(0x228867301f1f0EaF75b5d7af62F3c44e1796A56D);
    address constant LIVE_V3 = 0x42bEba4e9e4c1C1aa43135577B93FF3fe9Fc2852;
    uint256 sessPk = 0x5E55AB;
    uint256 userPk = 0xA11CE5;

    function test_forkPreRegisteredKeyAddsPiecesImmediatelyAfterHandover() public {
        if (!vm.envOr("FORK_CALIBRATION", false)) return;
        vm.createSelectFork("calibration");
        address sess = vm.addr(sessPk);
        address user = vm.addr(userPk);
        UpgradeableBeacon beacon = FACTORY.beacon();
        // The beacon is already on the reclaim V3 (no installPoolSession): this is the live implementation.
        assertEq(beacon.implementation(), LIVE_V3);
        address treasury = LockedSignerAccountV3(LIVE_V3).TREASURY();
        // NEW_IMPL=<address> runs this against the implementation actually deployed on Calibration; otherwise a fresh local deploy.
        address deployed = vm.envOr("NEW_IMPL", address(0));
        LockedSignerAccountV3 impl = deployed == address(0) ? _newImpl(treasury) : LockedSignerAccountV3(deployed);
        assertEq(impl.TREASURY(), treasury);
        assertEq(address(impl.FACTORY()), address(FACTORY));
        vm.prank(beacon.owner());
        beacon.upgradeTo(address(impl)); // fork-local
        assertEq(beacon.implementation(), address(impl));

        address admin = FACTORY.admin();
        uint256 exp = block.timestamp + 365 days;
        vm.prank(admin);
        LockedSignerAccountV2 spare = FACTORY.createPooled(uint256(keccak256("fork-pool-session")), exp);
        LockedSignerAccountV3 a = LockedSignerAccountV3(address(spare));
        ISkrView skr = ISkrView(a.FACTORY().SKR());

        // Preprocessing: register the pool key on the real SessionKeyRegistry before any payment.
        uint256 keyExp = block.timestamp + 30 days;
        vm.prank(admin);
        a.installPoolSession(sess, keyExp);
        assertEq(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), keyExp);
        assertGe(keyExp, block.timestamp + 2 hours); // 2 h headroom rule

        // Purchase: assign hands the account to the buyer. The key is live in the very next block with no addSessionKey.
        vm.prank(admin);
        FACTORY.assign(spare, user, 0, 0, 0);
        assertEq(a.owner(), user);
        assertEq(a.nonce(), 0);
        vm.warp(block.timestamp + 30);
        // This is the check Curio's AddPieces estimate runs (authorizationExpiry >= block.timestamp for ADD_PIECES).
        assertGe(skr.authorizationExpiry(address(a), sess, a.ADD_PIECES()), block.timestamp);
        assertEq(a.sessionSigners(sess), keyExp);

        // Session keys may call any contract (here: a view on the factory), but never the token, Pay or the registry.
        assertTrue(a.isSessionAllowed(address(FACTORY), bytes4(keccak256("admin()"))));
        assertFalse(a.isSessionAllowed(FACTORY.TOKEN(), bytes4(keccak256("transfer(address,uint256)"))));
        assertFalse(a.isSessionAllowed(FACTORY.PAY(), bytes4(keccak256("withdrawTo(address,address,uint256)"))));
        assertFalse(a.isSessionAllowed(FACTORY.SKR(), bytes4(keccak256("login(address,uint256,bytes32[],string)"))));
        bytes memory data = abi.encodeWithSignature("admin()");
        uint256 dl = block.timestamp + 60;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sessPk, a.executeDigest(address(FACTORY), 0, data, 0, dl));
        a.execute(address(FACTORY), 0, data, 0, dl, abi.encodePacked(r, s, v));
        assertEq(a.nonce(), 1);

        // installPoolSession is closed for good once assigned.
        vm.prank(admin);
        vm.expectRevert(LockedSignerAccountV3.NotUnassigned.selector);
        a.installPoolSession(address(0xBAD), exp);
    }

    function _newImpl(address treasury) internal returns (LockedSignerAccountV3) {
        return new LockedSignerAccountV3(address(FACTORY), treasury);
    }
}
