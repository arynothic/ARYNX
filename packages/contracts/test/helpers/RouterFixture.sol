// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ArynXFactory} from "../../src/core/ArynXFactory.sol";
import {ArynXRouter} from "../../src/periphery/ArynXRouter.sol";
import {IWrappedEther} from "../../src/interfaces/IWrappedEther.sol";
import {MockWETH9} from "../../src/tokens/MockWETH9.sol";
import {TestERC20} from "../../src/tokens/TestERC20.sol";

abstract contract RouterFixture is Test {
    ArynXFactory internal factory;
    ArynXRouter internal router;
    MockWETH9 internal weth;
    TestERC20 internal usdc;
    TestERC20 internal btc;
    TestERC20 internal eth;
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    uint256 internal constant USD_RESERVE = 1_000_000e6;
    uint256 internal constant BTC_RESERVE = 20e8;
    uint256 internal constant ETH_RESERVE = 400 ether;

    function setUp() public virtual {
        factory = new ArynXFactory(address(this));
        weth = new MockWETH9();
        router = new ArynXRouter(factory, IWrappedEther(address(weth)));
        usdc = new TestERC20("Test USDC", "tUSDC", 6, address(this), alice, USD_RESERVE * 5);
        btc = new TestERC20("Test BTC", "tWBTC", 8, address(this), alice, BTC_RESERVE * 5);
        eth = new TestERC20("Test ETH", "tWETH", 18, address(this), alice, ETH_RESERVE * 5);
        vm.deal(alice, 1_000 ether);

        vm.startPrank(alice);
        assertTrue(usdc.approve(address(router), type(uint256).max));
        assertTrue(btc.approve(address(router), type(uint256).max));
        assertTrue(eth.approve(address(router), type(uint256).max));
        router.addLiquidity(address(usdc), address(btc), USD_RESERVE, BTC_RESERVE, 0, 0, alice, block.timestamp);
        router.addLiquidity(address(btc), address(eth), BTC_RESERVE, ETH_RESERVE, 0, 0, alice, block.timestamp);
        vm.stopPrank();
    }

    function _seedWrappedPair() internal {
        vm.prank(alice);
        router.addLiquidityETH{value: 100 ether}(address(usdc), 300_000e6, 0, 0, alice, block.timestamp);
    }

    function _path(address a, address b) internal pure returns (address[] memory path) {
        path = new address[](2);
        (path[0], path[1]) = (a, b);
    }

    function _path(address a, address b, address c) internal pure returns (address[] memory path) {
        path = new address[](3);
        (path[0], path[1], path[2]) = (a, b, c);
    }
}
