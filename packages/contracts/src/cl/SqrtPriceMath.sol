// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {FullMath} from "./FullMath.sol";

library SqrtPriceMath {
    uint256 internal constant Q96 = 1 << 96;

    function amount0(uint160 lower, uint160 upper, uint128 liquidity, bool roundUp) internal pure returns (uint256) {
        uint256 numerator = uint256(liquidity) << 96;
        uint256 difference = upper - lower;
        return roundUp
            ? Math.ceilDiv(FullMath.mulDivRoundingUp(numerator, difference, upper), lower)
            : FullMath.mulDiv(numerator, difference, upper) / lower;
    }

    function amount1(uint160 lower, uint160 upper, uint128 liquidity, bool roundUp) internal pure returns (uint256) {
        uint256 difference = upper - lower;
        return
            roundUp
                ? FullMath.mulDivRoundingUp(liquidity, difference, Q96)
                : FullMath.mulDiv(liquidity, difference, Q96);
    }

    function priceAfterInput(uint160 price, uint128 liquidity, uint256 amount, bool zeroForOne)
        internal
        pure
        returns (uint160)
    {
        if (amount == 0) return price;
        if (!zeroForOne) return SafeCast.toUint160(uint256(price) + FullMath.mulDiv(amount, Q96, liquidity));

        uint256 numerator = uint256(liquidity) << 96;
        unchecked {
            uint256 product = amount * price;
            uint256 denominator = numerator + product;
            if (product / amount == price && denominator >= numerator) {
                return SafeCast.toUint160(FullMath.mulDivRoundingUp(numerator, price, denominator));
            }
        }
        // Divide both terms by price when the direct product does not fit in 256 bits.
        return SafeCast.toUint160(Math.ceilDiv(numerator, numerator / price + amount));
    }
}
