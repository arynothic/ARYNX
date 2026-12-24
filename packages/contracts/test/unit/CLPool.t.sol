// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {CLFixture} from "../helpers/CLFixture.sol";
import {CLFactory} from "../../src/cl/CLFactory.sol";
import {CLPool} from "../../src/cl/CLPool.sol";
import {CLPositionManager} from "../../src/cl/CLPositionManager.sol";
import {TickMath} from "../../src/cl/TickMath.sol";

contract CLPoolTest is CLFixture {
    function testCreatesCanonicalPoolsAndRejectsUnsupportedFee() public {
        assertEq(factory.getPool(address(token1), address(token0), 3_000), address(pool));
        assertEq(pool.tickSpacing(), 60);

        vm.expectRevert(CLFactory.PoolExists.selector);
        factory.createPool(address(token1), address(token0), 3_000);
        vm.expectRevert(CLFactory.UnsupportedFee.selector);
        factory.createPool(address(token0), address(token1), 2_000);
        vm.expectRevert(CLPool.AlreadyInitialized.selector);
        pool.initialize(1 << 96);
    }

    function testCrossesTickAndCreditsOnlyLiquidityActiveAtEachStep() public {
        pool.mint(alice, -120, 120, 100 ether);
        pool.mint(bob, -240, -120, 200 ether);
        assertEq(pool.liquidity(), 100 ether);
        uint160 limit = TickMath.getSqrtRatioAtTick(-180);
        (uint256 quotedIn, uint256 quotedOut, uint256 fee, uint160 quotedPrice) = pool.quoteSwap(true, 3 ether, limit);
        assertLt(quotedIn, 3 ether);
        assertGt(quotedOut, 0);
        assertGt(fee, 0);
        assertEq(quotedPrice, limit);

        (uint256 used, uint256 received) = pool.swap(true, 3 ether, limit, quotedOut, address(this), block.timestamp);
        assertEq(used, quotedIn);
        assertEq(received, quotedOut);
        (uint160 price, int24 tick,) = pool.slot0();
        assertEq(price, limit);
        assertEq(tick, -180);
        assertEq(pool.liquidity(), 200 ether);

        CLPool.Position memory first = pool.position(alice, -120, 120);
        CLPool.Position memory second = pool.position(bob, -240, -120);
        assertGt(first.tokensOwed0, 0);
        assertGt(second.tokensOwed0, 0);
        assertLe(first.tokensOwed0 + second.tokensOwed0, fee);
        assertEq(first.tokensOwed1 + second.tokensOwed1, 0);
    }

    function testOutOfRangeDepositsAreSingleSidedAndCanBeCollected() public {
        (uint256 amount0, uint256 amount1) = pool.mint(alice, 120, 240, 100 ether);
        assertGt(amount0, 0);
        assertEq(amount1, 0);
        assertEq(pool.liquidity(), 0);
        (amount0, amount1) = pool.mint(bob, -240, -120, 100 ether);
        assertEq(amount0, 0);
        assertGt(amount1, 0);
        assertEq(pool.liquidity(), 0);

        vm.startPrank(bob);
        (uint256 burn0, uint256 burn1) = pool.burn(-240, -120, 100 ether);
        (uint256 collected0, uint256 collected1) = pool.collect(bob, -240, -120, type(uint256).max, type(uint256).max);
        vm.stopPrank();
        assertEq(burn0, collected0);
        assertEq(burn1, collected1);
        assertLe(collected1, amount1);
        assertLe(amount1 - collected1, 1);
        assertEq(token1.balanceOf(bob), collected1);
        (,,,, bool initialized) = pool.ticks(-120);
        assertFalse(initialized);
    }

    function testNftTransferPreservesDistinctRangeEntitlement() public {
        CLPositionManager.Deposit memory deposit = CLPositionManager.Deposit(6 ether, 6 ether, 0, 0);
        (uint256 first, uint128 initial,,) = manager.mintPosition(pool, -120, 120, deposit, alice, block.timestamp);
        (uint256 second,,,) = manager.mintPosition(pool, -120, 120, deposit, bob, block.timestamp);
        (CLPositionManager.Range memory range1,) = manager.position(first);
        (CLPositionManager.Range memory range2,) = manager.position(second);
        assertNotEq(address(range1.vault), address(range2.vault));

        vm.prank(alice);
        manager.transferFrom(alice, bob, first);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InsufficientApproval.selector, alice, first));
        manager.decreaseLiquidity(first, initial / 2, 0, 0, block.timestamp);

        vm.startPrank(bob);
        (uint256 removed0, uint256 removed1) = manager.decreaseLiquidity(first, initial / 2, 0, 0, block.timestamp);
        (uint256 collected0, uint256 collected1) = manager.collectFees(first, bob, type(uint256).max, type(uint256).max);
        vm.stopPrank();

        assertEq(collected0, removed0);
        assertEq(collected1, removed1);
        (, CLPool.Position memory remaining) = manager.position(first);
        (, CLPool.Position memory sibling) = manager.position(second);
        assertEq(remaining.liquidity, initial - initial / 2);
        assertEq(remaining.tokensOwed0 + remaining.tokensOwed1, 0);
        assertEq(sibling.liquidity, initial);
    }

    function testInvalidPriceLimitsAndMinimumOutputAreAtomic() public {
        pool.mint(alice, -240, 240, 100 ether);
        uint160 limit = TickMath.getSqrtRatioAtTick(-120);

        vm.expectRevert(CLPool.InvalidPriceLimit.selector);
        pool.swap(true, 0.1 ether, TickMath.getSqrtRatioAtTick(120), 0, bob, block.timestamp);
        vm.expectRevert(CLPool.InsufficientOutput.selector);
        pool.swap(true, 0.1 ether, limit, 1 ether, bob, block.timestamp);

        (uint160 price, int24 tick, bool unlocked) = pool.slot0();
        assertEq(price, 1 << 96);
        assertEq(tick, 0);
        assertTrue(unlocked);
        assertEq(token1.balanceOf(bob), 0);
    }
}
