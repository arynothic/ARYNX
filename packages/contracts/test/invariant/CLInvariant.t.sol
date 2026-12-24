// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {CLFixture} from "../helpers/CLFixture.sol";
import {CLPool} from "../../src/cl/CLPool.sol";
import {TestERC20} from "../../src/tokens/TestERC20.sol";
import {TickMath} from "../../src/cl/TickMath.sol";

contract CLHandler is Test {
    CLPool private immutable _pool;

    constructor(CLPool pool, TestERC20 token0, TestERC20 token1) {
        _pool = pool;
        assertTrue(token0.approve(address(pool), type(uint256).max));
        assertTrue(token1.approve(address(pool), type(uint256).max));
    }

    function trade(bool zeroForOne, uint256 seed) external {
        uint160 limit = TickMath.getSqrtRatioAtTick(zeroForOne ? int24(-300) : int24(300));
        (uint160 price,,) = _pool.slot0();
        if (zeroForOne ? price <= limit : price >= limit) return;
        uint256 amount = bound(seed, 1e12, 0.05 ether);
        (, uint256 output,,) = _pool.quoteSwap(zeroForOne, amount, limit);
        if (output != 0) _pool.swap(zeroForOne, amount, limit, output, address(this), block.timestamp);
    }

    function deposit(uint256 seed) external {
        _pool.mint(address(this), -180, 180, uint128(bound(seed, 1e12, 0.5 ether)));
    }

    function withdraw(uint256 seed) external {
        CLPool.Position memory entry = _pool.position(address(this), -180, 180);
        if (entry.liquidity == 0) return;
        _pool.burn(-180, 180, uint128(bound(seed, 1, entry.liquidity)));
    }

    function collect() external {
        _pool.collect(address(this), -180, 180, type(uint256).max, type(uint256).max);
    }
}

contract CLInvariantTest is CLFixture {
    CLHandler private handler;

    function setUp() public override {
        super.setUp();
        pool.mint(alice, -360, 360, 200 ether);
        pool.mint(bob, -120, 120, 100 ether);
        handler = new CLHandler(pool, token0, token1);
        token0.mint(address(handler), 100 ether);
        token1.mint(address(handler), 100 ether);
        bytes4[] memory methods = new bytes4[](4);
        methods[0] = handler.trade.selector;
        methods[1] = handler.deposit.selector;
        methods[2] = handler.withdraw.selector;
        methods[3] = handler.collect.selector;
        targetSelector(FuzzSelector(address(handler), methods));
        targetContract(address(handler));
    }

    function invariantTickLiquidityNetSumsToZero() public view {
        (, int128 net0,,,) = pool.ticks(-360);
        (, int128 net1,,,) = pool.ticks(-120);
        (, int128 net2,,,) = pool.ticks(120);
        (, int128 net3,,,) = pool.ticks(360);
        (, int128 net4,,,) = pool.ticks(-180);
        (, int128 net5,,,) = pool.ticks(180);
        assertEq(int256(net0) + net1 + net2 + net3 + net4 + net5, 0);
    }

    function invariantBalancesCoverAllRedeemablePrincipalAndFees() public view {
        (uint256 alice0, uint256 alice1) = _owed(alice, -360, 360);
        (uint256 bob0, uint256 bob1) = _owed(bob, -120, 120);
        (uint256 handler0, uint256 handler1) = _owed(address(handler), -180, 180);
        assertGe(token0.balanceOf(address(pool)), alice0 + bob0 + handler0);
        assertGe(token1.balanceOf(address(pool)), alice1 + bob1 + handler1);
    }

    function _owed(address owner, int24 lower, int24 upper) private view returns (uint256, uint256) {
        CLPool.Position memory position = pool.position(owner, lower, upper);
        (uint256 amount0, uint256 amount1) = pool.quoteAmounts(lower, upper, position.liquidity, false);
        return (amount0 + position.tokensOwed0, amount1 + position.tokensOwed1);
    }
}
