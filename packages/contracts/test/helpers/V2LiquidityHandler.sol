// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ArynXPair} from "../../src/core/ArynXPair.sol";
import {ArynXRouter} from "../../src/periphery/ArynXRouter.sol";

contract V2LiquidityHandler is Test {
    ArynXRouter private immutable _router;
    ArynXPair private immutable _pair;
    address private immutable _token0;
    address private immutable _token1;
    address private immutable _alice;
    address private immutable _bob;

    bool public swapProductDecreased;

    constructor(ArynXRouter router, ArynXPair pair, address alice, address bob) {
        _router = router;
        _pair = pair;
        _token0 = pair.token0();
        _token1 = pair.token1();
        _alice = alice;
        _bob = bob;
    }

    function deposit(bool firstActor, uint256 shareSeed) external {
        (uint112 reserve0, uint112 reserve1,) = _pair.getReserves();
        uint256 supply = _pair.totalSupply();
        uint256 minShares = supply / 100 + 1;
        uint256 shares = bound(shareSeed, minShares, minShares * 3);
        uint256 amount0 = uint256(reserve0) * shares / supply;
        uint256 amount1 = uint256(reserve1) * shares / supply;
        if (amount0 == 0 || amount1 == 0) return;
        uint256 matched1 = _router.quote(amount0, reserve0, reserve1);
        if (amount0 * supply < reserve0 || matched1 * supply < reserve1) return;

        address actor = _actor(firstActor);
        vm.prank(actor);
        _router.addLiquidity(_token0, _token1, amount0, amount1, 0, 0, actor, block.timestamp);
    }

    function withdraw(bool firstActor, uint256 shareSeed) external {
        address actor = _actor(firstActor);
        uint256 shares = _pair.balanceOf(actor);
        if (shares == 0) return;

        uint256 liquidity = bound(shareSeed, 1, shares / 5 + 1);
        (uint112 reserve0, uint112 reserve1,) = _pair.getReserves();
        uint256 supply = _pair.totalSupply();
        if (liquidity * reserve0 < supply || liquidity * reserve1 < supply) return;

        vm.prank(actor);
        _router.removeLiquidity(_token0, _token1, liquidity, 0, 0, actor, block.timestamp);
    }

    function trade(bool firstActor, bool zeroForOne, uint256 amountSeed) external {
        (uint112 reserve0, uint112 reserve1,) = _pair.getReserves();
        uint256 reserveIn = zeroForOne ? reserve0 : reserve1;
        uint256 reserveOut = zeroForOne ? reserve1 : reserve0;
        uint256 amount = bound(amountSeed, 1, reserveIn / 10 + 1);
        uint256 quoted = _router.getAmountOut(amount, reserveIn, reserveOut);
        if (quoted == 0) return;

        address[] memory path = new address[](2);
        (path[0], path[1]) = zeroForOne ? (_token0, _token1) : (_token1, _token0);
        address actor = _actor(firstActor);
        vm.prank(actor);
        _router.swapExactTokensForTokens(amount, quoted, path, actor, block.timestamp);

        (uint112 balance0, uint112 balance1,) = _pair.getReserves();
        if (uint256(balance0) * balance1 < uint256(reserve0) * reserve1) swapProductDecreased = true;
    }

    function transferShares(bool fromFirstActor, uint256 shareSeed) external {
        address from = _actor(fromFirstActor);
        uint256 shares = _pair.balanceOf(from);
        if (shares == 0) return;

        uint256 amount = bound(shareSeed, 1, shares);
        vm.prank(from);
        assertTrue(_pair.transfer(_actor(!fromFirstActor), amount));
    }

    function _actor(bool firstActor) private view returns (address) {
        return firstActor ? _alice : _bob;
    }
}
