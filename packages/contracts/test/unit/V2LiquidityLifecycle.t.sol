// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArynXPair} from "../../src/core/ArynXPair.sol";
import {RouterFixture} from "../helpers/RouterFixture.sol";

contract V2LiquidityLifecycleTest is RouterFixture {
    function testSwapFeesAreRealizedAsProtocolAndProviderShares() public {
        address collector = makeAddr("protocol");
        factory.setFeeTo(collector);
        vm.prank(alice);
        router.addLiquidity(address(usdc), address(eth), 1_000_000e6, 400 ether, 0, 0, alice, block.timestamp);
        ArynXPair pair = ArynXPair(factory.getPair(address(usdc), address(eth)));
        uint256 initialRoot = Math.sqrt(pair.kLast());

        vm.prank(alice);
        router.swapExactTokensForTokens(300_000e6, 1, _path(address(usdc), address(eth)), bob, block.timestamp);
        (uint112 reserve0, uint112 reserve1,) = pair.getReserves();
        uint256 afterSwapRoot = Math.sqrt(uint256(reserve0) * reserve1);
        assertGt(afterSwapRoot, initialRoot);
        assertEq(pair.balanceOf(collector), 0);
        uint256 expectedProtocolShares =
            pair.totalSupply() * (afterSwapRoot - initialRoot) / (5 * afterSwapRoot + initialRoot);
        assertGt(expectedProtocolShares, 0);

        vm.prank(alice);
        router.addLiquidity(address(usdc), address(eth), 40_000e6, 40 ether, 0, 0, bob, block.timestamp);
        assertEq(pair.balanceOf(collector), expectedProtocolShares);

        uint256 halfAlice = pair.balanceOf(alice) / 2;
        _burnAndVerify(pair, alice, halfAlice);
        _burnAndVerify(pair, bob, pair.balanceOf(bob));
        _burnAndVerify(pair, alice, pair.balanceOf(alice));
        _burnAndVerify(pair, collector, expectedProtocolShares);

        assertEq(pair.totalSupply(), pair.MINIMUM_LIQUIDITY());
        assertEq(pair.balanceOf(pair.LOCKED_LIQUIDITY_RECIPIENT()), pair.MINIMUM_LIQUIDITY());
    }

    function _burnAndVerify(ArynXPair pair, address owner, uint256 shares) private {
        uint256 supply = pair.totalSupply();
        uint256 expectedUSD = shares * usdc.balanceOf(address(pair)) / supply;
        uint256 expectedETH = shares * eth.balanceOf(address(pair)) / supply;
        uint256 usdBefore = usdc.balanceOf(owner);
        uint256 ethBefore = eth.balanceOf(owner);

        vm.startPrank(owner);
        assertTrue(pair.approve(address(router), shares));
        router.removeLiquidity(address(usdc), address(eth), shares, expectedUSD, expectedETH, owner, block.timestamp);
        vm.stopPrank();
        assertEq(usdc.balanceOf(owner) - usdBefore, expectedUSD);
        assertEq(eth.balanceOf(owner) - ethBefore, expectedETH);
    }
}
