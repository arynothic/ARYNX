// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {RouterFixture} from "../helpers/RouterFixture.sol";

contract ArynXRouterFuzzTest is RouterFixture {
    function testFuzzExactInputAcrossMixedDecimals(uint256 seed) public {
        uint256 amountIn = bound(seed, 1e6, 100_000e6);
        address[] memory path = _path(address(usdc), address(btc), address(eth));
        uint256 expectedBTC = _output(amountIn, USD_RESERVE, BTC_RESERVE);
        uint256 expectedETH = _output(expectedBTC, BTC_RESERVE, ETH_RESERVE);

        vm.prank(alice);
        uint256[] memory actual = router.swapExactTokensForTokens(amountIn, expectedETH, path, bob, block.timestamp);
        assertEq(actual[1], expectedBTC);
        assertEq(actual[2], expectedETH);
        assertEq(eth.balanceOf(bob), expectedETH);
    }

    function testFuzzExactOutputAcrossMixedDecimals(uint256 seed) public {
        uint256 amountOut = bound(seed, 1e6, 100_000e6);
        address[] memory path = _path(address(eth), address(btc), address(usdc));
        uint256 expectedBTC = _input(amountOut, BTC_RESERVE, USD_RESERVE);
        uint256 expectedETH = _input(expectedBTC, ETH_RESERVE, BTC_RESERVE);
        uint256 beforeBalance = eth.balanceOf(alice);

        vm.prank(alice);
        uint256[] memory actual = router.swapTokensForExactTokens(amountOut, expectedETH, path, bob, block.timestamp);
        assertEq(actual[0], expectedETH);
        assertEq(actual[1], expectedBTC);
        assertEq(usdc.balanceOf(bob), amountOut);
        assertEq(beforeBalance - eth.balanceOf(alice), expectedETH);
    }

    function _output(uint256 amount, uint256 x, uint256 y) private pure returns (uint256) {
        uint256 net = amount * 997;
        return net * y / (1_000 * x + net);
    }

    function _input(uint256 amount, uint256 x, uint256 y) private pure returns (uint256) {
        return 1_000 * x * amount / (997 * (y - amount)) + 1;
    }
}
