// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {ArynXFactory} from "../../src/core/ArynXFactory.sol";
import {ArynXPair} from "../../src/core/ArynXPair.sol";
import {TestERC20} from "../../src/tokens/TestERC20.sol";
import {NoReturnERC20} from "../helpers/NoReturnERC20.sol";

contract ArynXPairTest is Test {
    ArynXFactory private factory;
    ArynXPair private pair;
    TestERC20 private token0;
    TestERC20 private token1;
    address private alice = makeAddr("alice");
    address private bob = makeAddr("bob");
    uint256 private constant Q112 = 1 << 112;

    function setUp() public {
        factory = new ArynXFactory(address(this));
        TestERC20 tokenA = new TestERC20("Test USDC", "tUSDC", 6, address(this), address(0), 0);
        TestERC20 tokenB = new TestERC20("Test Wrapped BTC", "tWBTC", 8, address(this), address(0), 0);
        pair = ArynXPair(factory.createPair(address(tokenA), address(tokenB)));
        token0 = TestERC20(pair.token0());
        token1 = TestERC20(pair.token1());
    }

    function testRejectsEmptyAndTooSmallInitialLiquidity() public {
        vm.expectRevert(ArynXPair.InsufficientLiquidityMinted.selector);
        pair.mint(alice);
        vm.expectRevert(ArynXPair.InsufficientLiquidityBurned.selector);
        pair.burn(alice);
        vm.expectRevert(ArynXPair.InsufficientReserves.selector);
        pair.swap(0, 1, alice);

        _deposit(1_000, 1_000);
        vm.expectRevert(ArynXPair.InsufficientLiquidityMinted.selector);
        pair.mint(alice);
        assertEq(pair.totalSupply(), 0);
    }

    function testMintsLockedMinimumAndProportionalSharesThenBurns() public {
        _deposit(1_000_000, 4_000_000);
        assertEq(pair.mint(alice), 1_999_000);
        assertEq(pair.balanceOf(address(0xdEaD)), 1_000);

        _deposit(100_000, 400_000);
        assertEq(pair.mint(bob), 200_000);
        assertEq(pair.totalSupply(), 2_200_000);
        _assertReserves(1_100_000, 4_400_000);

        vm.prank(bob);
        assertTrue(pair.transfer(address(pair), 100_000));
        (uint256 amount0, uint256 amount1) = pair.burn(bob);
        assertEq(amount0, 50_000);
        assertEq(amount1, 200_000);
        assertEq(token0.balanceOf(bob), amount0);
        assertEq(token1.balanceOf(bob), amount1);
        assertEq(pair.balanceOf(bob), 100_000);
        _assertReserves(1_050_000, 4_200_000);
    }

    function testSwapChargesThirtyBasisPointsAndRejectsExcessOutput() public {
        _deposit(1_000_000, 2_000_000);
        pair.mint(alice);
        uint256 input = 50_000;
        uint256 netInput = input * 9_970;
        uint256 expectedOutput = netInput * 2_000_000 / (1_000_000 * 10_000 + netInput);
        token0.mint(address(pair), input);

        vm.expectRevert(ArynXPair.InvariantViolation.selector);
        pair.swap(0, expectedOutput + 1, bob);
        assertEq(token1.balanceOf(bob), 0);

        vm.expectEmit(true, true, false, true, address(pair));
        emit ArynXPair.Swap(address(this), bob, input, 0, 0, expectedOutput);
        pair.swap(0, expectedOutput, bob);
        assertEq(token1.balanceOf(bob), expectedOutput);
        _assertReserves(1_050_000, 2_000_000 - expectedOutput);
    }

    function testRejectsInvalidSwapInputsAndRecipient() public {
        _deposit(1_000_000, 2_000_000);
        pair.mint(alice);

        vm.expectRevert(ArynXPair.InsufficientOutput.selector);
        pair.swap(0, 0, alice);
        vm.expectRevert(ArynXPair.InsufficientInput.selector);
        pair.swap(1, 0, alice);
        vm.expectRevert(ArynXPair.InvalidRecipient.selector);
        pair.swap(1, 0, address(token0));
        vm.expectRevert(ArynXPair.InvalidRecipient.selector);
        pair.swap(1, 0, address(pair));
        _assertReserves(1_000_000, 2_000_000);
    }

    function testSkimReturnsExcessAndSyncUpdatesReserves() public {
        _deposit(1_000_000, 2_000_000);
        pair.mint(alice);
        _deposit(120, 2_000);
        pair.skim(bob);
        assertEq(token0.balanceOf(bob), 120);
        assertEq(token1.balanceOf(bob), 2_000);
        _assertReserves(1_000_000, 2_000_000);

        _deposit(500, 4_000);
        pair.sync();
        pair.skim(bob);
        assertEq(token0.balanceOf(bob), 120);
        assertEq(token1.balanceOf(bob), 2_000);
        _assertReserves(1_000_500, 2_004_000);
    }

    function testSkimRecoversBalanceAbovePackedReserveLimit() public {
        _deposit(1_000_000, 2_000_000);
        pair.mint(alice);
        uint256 donation = uint256(type(uint112).max);
        token0.mint(address(pair), donation);

        vm.expectPartialRevert(SafeCast.SafeCastOverflowedUintDowncast.selector);
        pair.sync();
        pair.skim(bob);
        assertEq(token0.balanceOf(bob), donation);
        _assertReserves(1_000_000, 2_000_000);
    }

    function testTwapUsesPreviousReservesAndWrapsTimestamp() public {
        vm.warp(uint256(type(uint32).max) - 4);
        _deposit(1_000_000, 2_000_000);
        pair.mint(alice);
        assertEq(pair.price0CumulativeLast(), 0);

        vm.warp(uint256(type(uint32).max) + 6);
        _deposit(0, 2_000_000);
        pair.sync();
        (,, uint32 timestamp) = pair.getReserves();
        assertEq(timestamp, 5);
        assertEq(pair.price0CumulativeLast(), 20 * Q112);
        assertEq(pair.price1CumulativeLast(), 5 * Q112);

        pair.sync();
        assertEq(pair.price0CumulativeLast(), 20 * Q112);

        vm.warp(block.timestamp + 4);
        pair.sync();
        assertEq(pair.price0CumulativeLast(), 36 * Q112);
        assertEq(pair.price1CumulativeLast(), 6 * Q112);
    }

    function testFeeSwitchMintsSharesAgainstRootGrowthAndResetsWhenDisabled() public {
        address collector = makeAddr("collector");
        factory.setFeeTo(collector);
        _deposit(1_000_000, 1_000_000);
        pair.mint(alice);
        assertEq(pair.kLast(), 1_000_000 ** 2);

        _deposit(60_000, 60_000);
        pair.sync();
        assertEq(pair.balanceOf(collector), 0);
        _deposit(106_000, 106_000);
        pair.mint(bob);
        assertEq(pair.balanceOf(collector), 9_523);
        assertEq(pair.kLast(), 1_166_000 ** 2);

        factory.setFeeTo(address(0));
        _deposit(106_000, 106_000);
        pair.mint(bob);
        assertEq(pair.balanceOf(collector), 9_523);
        assertEq(pair.kLast(), 0);
    }

    function testSupportsTokensWithNoTransferReturnData() public {
        NoReturnERC20 legacy = new NoReturnERC20();
        ArynXPair legacyPair = ArynXPair(factory.createPair(address(legacy), address(token0)));
        legacy.mint(address(legacyPair), 1_000_000);
        token0.mint(address(legacyPair), 1_000_000);
        legacyPair.mint(alice);

        legacy.mint(address(this), 500);
        legacy.transfer(address(legacyPair), 500);
        legacyPair.skim(bob);
        assertEq(legacy.balanceOf(bob), 500);

        vm.prank(alice);
        assertTrue(legacyPair.transfer(address(legacyPair), 500_000));
        legacyPair.burn(bob);
        assertEq(legacy.balanceOf(bob), 500_500);
        assertEq(token0.balanceOf(bob), 500_000);
    }

    function _deposit(uint256 amount0, uint256 amount1) private {
        token0.mint(address(pair), amount0);
        token1.mint(address(pair), amount1);
    }

    function _assertReserves(uint256 expected0, uint256 expected1) private view {
        (uint112 reserve0, uint112 reserve1,) = pair.getReserves();
        assertEq(reserve0, expected0);
        assertEq(reserve1, expected1);
        assertEq(token0.balanceOf(address(pair)), expected0);
        assertEq(token1.balanceOf(address(pair)), expected1);
    }
}
