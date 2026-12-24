// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @dev Encodes a ratio of two packed reserves with 112 fractional bits.
library UQ112x112 {
    function ratio(uint112 numerator, uint112 denominator) internal pure returns (uint224) {
        return (uint224(numerator) << 112) / denominator;
    }
}
