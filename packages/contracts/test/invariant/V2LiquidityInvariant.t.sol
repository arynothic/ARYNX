// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ArynXPair} from "../../src/core/ArynXPair.sol";
import {RouterFixture} from "../helpers/RouterFixture.sol";
import {V2LiquidityHandler} from "../helpers/V2LiquidityHandler.sol";

contract V2LiquidityInvariantTest is RouterFixture {
    ArynXPair private pair;
    V2LiquidityHandler private handler;

    function setUp() public override {
        super.setUp();
        pair = ArynXPair(factory.getPair(address(usdc), address(btc)));
        handler = new V2LiquidityHandler(router, pair, alice, bob);
        usdc.mint(alice, 1e23);
        btc.mint(alice, 1e23);
        usdc.mint(bob, 1e23);
        btc.mint(bob, 1e23);

        vm.prank(alice);
        assertTrue(pair.approve(address(router), type(uint256).max));
        vm.startPrank(bob);
        assertTrue(usdc.approve(address(router), type(uint256).max));
        assertTrue(btc.approve(address(router), type(uint256).max));
        assertTrue(pair.approve(address(router), type(uint256).max));
        vm.stopPrank();

        bytes4[] memory selectors = new bytes4[](4);
        selectors[0] = handler.deposit.selector;
        selectors[1] = handler.withdraw.selector;
        selectors[2] = handler.trade.selector;
        selectors[3] = handler.transferShares.selector;
        targetSelector(FuzzSelector(address(handler), selectors));
        targetContract(address(handler));
    }

    function invariantSwapsNeverReduceK() public view {
        assertFalse(handler.swapProductDecreased());
    }

    function invariantShareSupplyMatchesOwnersAndLockedMinimum() public view {
        assertEq(pair.balanceOf(pair.LOCKED_LIQUIDITY_RECIPIENT()), pair.MINIMUM_LIQUIDITY());
        assertEq(pair.totalSupply(), pair.balanceOf(alice) + pair.balanceOf(bob) + pair.MINIMUM_LIQUIDITY());
    }

    function invariantBalancesBackReserves() public view {
        (uint256 reserveUSD, uint256 reserveBTC) = _orderedReserves();
        assertGe(usdc.balanceOf(address(pair)), reserveUSD);
        assertGe(btc.balanceOf(address(pair)), reserveBTC);
    }

    /// @dev Exercise real settlement after each stateful sequence. Consolidate dust shares first.
    function afterInvariant() public {
        uint256 bobShares = pair.balanceOf(bob);
        vm.prank(bob);
        assertTrue(pair.transfer(alice, bobShares));

        uint256 shares = pair.balanceOf(alice);
        if (shares == 0) return;
        (uint256 reserveUSD, uint256 reserveBTC) = _orderedReserves();
        uint256 supply = pair.totalSupply();
        uint256 expectedUSD = shares * reserveUSD / supply;
        uint256 expectedBTC = shares * reserveBTC / supply;
        assertGt(expectedUSD, 0);
        assertGt(expectedBTC, 0);

        vm.prank(alice);
        (uint256 actualUSD, uint256 actualBTC) = router.removeLiquidity(
            address(usdc), address(btc), shares, expectedUSD, expectedBTC, alice, block.timestamp
        );
        assertEq(actualUSD, expectedUSD);
        assertEq(actualBTC, expectedBTC);
        assertEq(pair.totalSupply(), pair.MINIMUM_LIQUIDITY());
        assertEq(usdc.balanceOf(address(pair)), reserveUSD - expectedUSD);
        assertEq(btc.balanceOf(address(pair)), reserveBTC - expectedBTC);
    }

    function _orderedReserves() private view returns (uint256 reserveUSD, uint256 reserveBTC) {
        (uint112 reserve0, uint112 reserve1,) = pair.getReserves();
        return address(usdc) == pair.token0() ? (reserve0, reserve1) : (reserve1, reserve0);
    }
}
