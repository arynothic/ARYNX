// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {SqrtPriceMath} from "../../src/cl/SqrtPriceMath.sol";
import {TickMath} from "../../src/cl/TickMath.sol";

contract CLMathTest is Test {
    function testBoundaryRatiosAndParity() public pure {
        assertEq(TickMath.getSqrtRatioAtTick(TickMath.MIN_TICK), TickMath.MIN_SQRT_RATIO);
        assertEq(TickMath.getSqrtRatioAtTick(TickMath.MAX_TICK), TickMath.MAX_SQRT_RATIO);
        assertEq(TickMath.getSqrtRatioAtTick(0), 1 << 96);
        assertEq(TickMath.getSqrtRatioAtTick(1), 79232123823359799118286999568);
    }

    function testFuzzTicksRoundTrip(int256 seed) public pure {
        int24 tick = SafeCast.toInt24(bound(seed, TickMath.MIN_TICK, TickMath.MAX_TICK));
        uint160 price = TickMath.getSqrtRatioAtTick(tick);
        assertEq(TickMath.getTickAtSqrtRatio(price), tick);
    }

    function testFuzzRoundingFavorsPool(int256 seedA, int256 seedB, uint128 liquidity) public pure {
        int24 low = SafeCast.toInt24(bound(seedA, TickMath.MIN_TICK, TickMath.MAX_TICK - 1));
        int24 high = SafeCast.toInt24(bound(seedB, low + 1, TickMath.MAX_TICK));
        uint160 a = TickMath.getSqrtRatioAtTick(low);
        uint160 b = TickMath.getSqrtRatioAtTick(high);
        uint256 pay0 = SqrtPriceMath.amount0(a, b, liquidity, true);
        uint256 pay1 = SqrtPriceMath.amount1(a, b, liquidity, true);
        uint256 withdraw0 = SqrtPriceMath.amount0(a, b, liquidity, false);
        uint256 withdraw1 = SqrtPriceMath.amount1(a, b, liquidity, false);
        assertGe(pay0, withdraw0);
        assertGe(pay1, withdraw1);
        assertLe(pay0 - withdraw0, 1);
        assertLe(pay1 - withdraw1, 1);
    }
}
