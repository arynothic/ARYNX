// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArynXPair, V2_BPS, V2_FEE_BPS} from "./ArynXPair.sol";

library ArynXLibrary {
    error InvalidAmount();
    error InvalidReserves();

    function reservesFor(ArynXPair pair, address tokenA, address tokenB)
        internal
        view
        returns (uint256 reserveA, uint256 reserveB)
    {
        // Quote each hop from its reserves. The observation timestamp is only used for TWAPs.
        // forge-lint: disable-next-line(unused-return,calls-loop)
        (uint112 reserve0, uint112 reserve1,) = pair.getReserves();
        return tokenA < tokenB ? (reserve0, reserve1) : (reserve1, reserve0);
    }

    function quote(uint256 amountA, uint256 reserveA, uint256 reserveB) internal pure returns (uint256) {
        if (amountA == 0) revert InvalidAmount();
        if (reserveA == 0 || reserveB == 0) revert InvalidReserves();
        return Math.mulDiv(amountA, reserveB, reserveA);
    }

    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) internal pure returns (uint256) {
        // Each hop must have an input within the reserve representation.
        // forge-lint: disable-next-line(require-revert-in-loop)
        if (amountIn == 0 || amountIn > type(uint112).max) revert InvalidAmount();
        _checkSwapReserves(reserveIn, reserveOut);
        uint256 net = amountIn * (V2_BPS - V2_FEE_BPS);
        return net * reserveOut / (reserveIn * V2_BPS + net);
    }

    function getAmountIn(uint256 amountOut, uint256 reserveIn, uint256 reserveOut) internal pure returns (uint256) {
        _checkSwapReserves(reserveIn, reserveOut);
        // Every pool must retain a positive reserve after the output.
        // forge-lint: disable-next-line(require-revert-in-loop)
        if (amountOut == 0 || amountOut >= reserveOut) revert InvalidAmount();
        return reserveIn * amountOut * V2_BPS / ((reserveOut - amountOut) * (V2_BPS - V2_FEE_BPS)) + 1;
    }

    function _checkSwapReserves(uint256 reserveIn, uint256 reserveOut) private pure {
        if (reserveIn == 0 || reserveOut == 0 || reserveIn > type(uint112).max || reserveOut > type(uint112).max) {
            // An invalid reserve anywhere invalidates the entire quote.
            // forge-lint: disable-next-line(require-revert-in-loop)
            revert InvalidReserves();
        }
    }
}
