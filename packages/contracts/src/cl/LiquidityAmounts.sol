// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {FullMath} from "./FullMath.sol";
import {SqrtPriceMath} from "./SqrtPriceMath.sol";

library LiquidityAmounts {
    function getAmountsForLiquidity(uint160 price, uint160 lower, uint160 upper, uint128 liquidity, bool roundUp)
        internal
        pure
        returns (uint256 amount0, uint256 amount1)
    {
        if (price < upper) {
            amount0 = SqrtPriceMath.amount0(price <= lower ? lower : price, upper, liquidity, roundUp);
        }
        if (price > lower) {
            amount1 = SqrtPriceMath.amount1(lower, price >= upper ? upper : price, liquidity, roundUp);
        }
    }

    function getLiquidityForAmounts(uint160 price, uint160 lower, uint160 upper, uint256 amount0, uint256 amount1)
        internal
        pure
        returns (uint128)
    {
        if (price <= lower) return SafeCast.toUint128(_liquidity0(lower, upper, amount0));
        if (price >= upper) return SafeCast.toUint128(_liquidity1(lower, upper, amount1));
        return SafeCast.toUint128(Math.min(_liquidity0(price, upper, amount0), _liquidity1(lower, price, amount1)));
    }

    function _liquidity0(uint160 lower, uint160 upper, uint256 amount) private pure returns (uint256) {
        return FullMath.mulDiv(amount, FullMath.mulDiv(lower, upper, SqrtPriceMath.Q96), upper - lower);
    }

    function _liquidity1(uint160 lower, uint160 upper, uint256 amount) private pure returns (uint256) {
        return FullMath.mulDiv(amount, SqrtPriceMath.Q96, upper - lower);
    }
}
