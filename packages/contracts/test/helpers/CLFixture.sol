// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {CLFactory} from "../../src/cl/CLFactory.sol";
import {CLPool} from "../../src/cl/CLPool.sol";
import {CLPositionManager} from "../../src/cl/CLPositionManager.sol";
import {TestERC20} from "../../src/tokens/TestERC20.sol";

abstract contract CLFixture is Test {
    CLFactory internal factory;
    CLPool internal pool;
    CLPositionManager internal manager;
    TestERC20 internal token0;
    TestERC20 internal token1;
    address internal alice = makeAddr("range-alice");
    address internal bob = makeAddr("range-bob");

    function setUp() public virtual {
        factory = new CLFactory();
        TestERC20 a = new TestERC20("Token A", "tA", 18, address(this), address(this), 10_000 ether);
        TestERC20 b = new TestERC20("Token B", "tB", 18, address(this), address(this), 10_000 ether);
        pool = factory.createAndInitializePool(address(a), address(b), 3_000, 1 << 96);
        token0 = TestERC20(pool.token0());
        token1 = TestERC20(pool.token1());
        manager = new CLPositionManager(factory);
        assertTrue(token0.approve(address(pool), type(uint256).max));
        assertTrue(token1.approve(address(pool), type(uint256).max));
        assertTrue(token0.approve(address(manager), type(uint256).max));
        assertTrue(token1.approve(address(manager), type(uint256).max));
    }
}
