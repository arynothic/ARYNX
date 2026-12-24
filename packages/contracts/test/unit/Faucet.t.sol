// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TestERC20} from "../../src/tokens/TestERC20.sol";
import {TestFaucet} from "../../src/tokens/TestFaucet.sol";

contract FaucetTest is Test {
    TestFaucet private faucet;
    address private alice = makeAddr("alice");
    address private bob = makeAddr("bob");

    function setUp() public {
        vm.chainId(31337);
        faucet = new TestFaucet(address(0));
    }

    function testClaimsRespectEachTokensDecimals() public {
        address[5] memory assets = faucet.assets();
        uint8[5] memory decimals = [uint8(18), 6, 8, 18, 18];
        uint256[5] memory amounts = [uint256(2 ether), 2_000e6, 1e7, 2_000 ether, 1_000 ether];

        for (uint256 i; i < assets.length; ++i) {
            vm.prank(alice);
            faucet.claim(assets[i]);

            (, uint8 tokenDecimals, uint256 amount, uint256 balance, uint256 availableAt) =
                faucet.assetInfo(assets[i], alice);
            assertEq(tokenDecimals, decimals[i]);
            assertEq(amount, amounts[i]);
            assertEq(balance, amounts[i]);
            assertEq(availableAt, block.timestamp + 1 hours);
        }
    }

    function testCooldownIndependentPerWalletAndAsset() public {
        address[5] memory assets = faucet.assets();
        vm.prank(alice);
        faucet.claim(assets[0]);
        vm.prank(alice);
        faucet.claim(assets[1]);
        vm.prank(bob);
        faucet.claim(assets[0]);

        uint256 unlockAt = faucet.nextClaimAt(assets[0], alice);
        vm.warp(unlockAt - 1);
        vm.expectRevert(abi.encodeWithSelector(TestFaucet.ClaimOnCooldown.selector, unlockAt));
        vm.prank(alice);
        faucet.claim(assets[0]);

        vm.warp(unlockAt);
        vm.prank(alice);
        faucet.claim(assets[0]);
        assertEq(TestERC20(assets[0]).balanceOf(alice), 4 ether);
    }

    function testRejectsUnregisteredAsset() public {
        vm.expectRevert(abi.encodeWithSelector(TestFaucet.UnsupportedToken.selector, address(123)));
        faucet.claim(address(123));
    }

    function testOnlyFaucetCanMint() public {
        address[5] memory assets = faucet.assets();
        vm.expectRevert(TestERC20.UnauthorizedMinter.selector);
        vm.prank(alice);
        TestERC20(assets[0]).mint(alice, 1 ether);
    }

    function testRecipientsCanReceiveLocalSeedOnly() public {
        TestFaucet localFaucet = new TestFaucet(alice);
        address[5] memory localAssets = localFaucet.assets();
        assertEq(TestERC20(localAssets[1]).balanceOf(alice), 2_000_000e6);

        vm.chainId(84532);
        TestFaucet testnetFaucet = new TestFaucet(alice);
        address[5] memory testnetAssets = testnetFaucet.assets();
        assertEq(TestERC20(testnetAssets[1]).totalSupply(), 0);
    }

    function testRejectsNonTestnetDeploymentAndClaim() public {
        address[5] memory assets = faucet.assets();
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(TestFaucet.UnsupportedChain.selector, 1));
        new TestFaucet(address(0));
        vm.expectRevert(abi.encodeWithSelector(TestFaucet.UnsupportedChain.selector, 1));
        faucet.claim(assets[0]);
    }
}
