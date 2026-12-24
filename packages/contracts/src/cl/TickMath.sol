// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

library TickMath {
    error TickOutOfRange();
    error PriceOutOfRange();

    int24 internal constant MIN_TICK = -887272;
    int24 internal constant MAX_TICK = 887272;
    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;

    // Nearest integers to 2^128 × sqrt(1.0001)^(-2^i) for the bits of a tick.
    bytes private constant FACTORS = hex"fffcb933bd6fad37aa2d162d1a594001" hex"fff97272373d413259a46990580e213a"
        hex"fff2e50f5f656932ef12357cf3c7fdcc" hex"ffe5caca7e10e4e61c3624eaa0941cd0"
        hex"ffcb9843d60f6159c9db58835c926644" hex"ff973b41fa98c081472e6896dfb254c0"
        hex"ff2ea16466c96a3843ec78b326b52861" hex"fe5dee046a99a2a811c461f1969c3053"
        hex"fcbe86c7900a88aedcffc83b479aa3a4" hex"f987a7253ac413176f2b074cf7815e54"
        hex"f3392b0822b70005940c7a398e4b70f3" hex"e7159475a2c29b7443b29c7fa6e889d9"
        hex"d097f3bdfd2022b8845ad8f792aa5825" hex"a9f746462d870fdf8a65dc1f90e061e5"
        hex"70d869a156d2a1b890bb3df62baf32f7" hex"31be135f97d08fd981231505542fcfa6"
        hex"09aa508b5b7a84e1c677de54f3e99bc9" hex"005d6af8dedb81196699c329225ee604"
        hex"00002216e584f5fa1ea926041bedfe98" hex"00000000048a170391f7dc42444e8fa2";

    function getSqrtRatioAtTick(int24 tick) internal pure returns (uint160) {
        // forge-lint: disable-next-line(require-revert-in-loop)
        if (tick < MIN_TICK || tick > MAX_TICK) revert TickOutOfRange();
        uint256 magnitude = SafeCast.toUint256(tick < 0 ? -int256(tick) : int256(tick));
        uint256 ratio = 1 << 128;
        bytes memory factors = FACTORS;

        for (uint256 index = 0; magnitude != 0; ++index) {
            if (magnitude & 1 != 0) {
                uint256 factor;
                assembly ("memory-safe") {
                    factor := shr(128, mload(add(add(factors, 32), shl(4, index))))
                }
                ratio = ratio * factor >> 128;
            }
            magnitude >>= 1;
        }

        if (tick > 0) ratio = type(uint256).max / ratio;
        return SafeCast.toUint160((ratio >> 32) + (ratio & type(uint32).max == 0 ? 0 : 1));
    }

    function getTickAtSqrtRatio(uint160 price) internal pure returns (int24) {
        // forge-lint: disable-next-line(require-revert-in-loop)
        if (price < MIN_SQRT_RATIO || price > MAX_SQRT_RATIO) revert PriceOutOfRange();
        int256 low = MIN_TICK;
        int256 high = MAX_TICK;
        while (low < high) {
            int256 middle = low + (high - low + 1) / 2;
            if (getSqrtRatioAtTick(SafeCast.toInt24(middle)) <= price) low = middle;
            else high = middle - 1;
        }
        return SafeCast.toInt24(low);
    }
}
