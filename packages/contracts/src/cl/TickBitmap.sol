// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

library TickBitmap {
    function flip(mapping(int16 => uint256) storage words, int24 tick, int24 spacing) internal {
        (int16 word, uint8 index) = _position(tick / spacing);
        words[word] ^= 1 << index;
    }

    function nextWithinWord(mapping(int16 => uint256) storage words, int24 tick, int24 spacing, bool atOrBelow)
        internal
        view
        returns (int24 next, bool initialized)
    {
        int24 compressed = tick / spacing;
        if (tick < 0 && tick % spacing != 0) compressed--;

        if (atOrBelow) {
            (int16 lowerWord, uint8 lowerIndex) = _position(compressed);
            uint256 lowerBits = words[lowerWord] & (type(uint256).max >> (255 - lowerIndex));
            int24 down =
                lowerBits == 0 ? int24(uint24(lowerIndex)) : int24(uint24(lowerIndex)) - _bit(Math.log2(lowerBits));
            return ((compressed - down) * spacing, lowerBits != 0);
        }

        compressed++;
        (int16 word, uint8 index) = _position(compressed);
        uint256 available = words[word] & (type(uint256).max << index);
        int24 distance = available == 0
            ? 255 - int24(uint24(index))
            : _bit(Math.log2(available & (~available + 1))) - int24(uint24(index));
        return ((compressed + distance) * spacing, available != 0);
    }

    function _bit(uint256 index) private pure returns (int24) {
        return SafeCast.toInt24(SafeCast.toInt256(index));
    }

    function _position(int24 compressed) private pure returns (int16 word, uint8 index) {
        word = SafeCast.toInt16(compressed >> 8);
        index = SafeCast.toUint8(uint24(compressed & 255));
    }
}
