// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CLPool} from "./CLPool.sol";

contract CLFactory {
    error InvalidPair();
    error UnsupportedFee();
    error PoolExists();

    event PoolCreated(
        address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool
    );

    mapping(address tokenA => mapping(address tokenB => mapping(uint24 fee => address pool))) public getPool;
    address[] public allPools;

    function tickSpacingForFee(uint24 tier) public pure returns (int24) {
        if (tier == 500) return 10;
        if (tier == 3_000) return 60;
        if (tier == 10_000) return 200;
        revert UnsupportedFee();
    }

    function allPoolsLength() external view returns (uint256) {
        return allPools.length;
    }

    function createPool(address tokenA, address tokenB, uint24 tier) public returns (CLPool pool) {
        if (tokenA == tokenB || tokenA.code.length == 0 || tokenB.code.length == 0) revert InvalidPair();
        (address token0, address token1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        int24 spacing = tickSpacingForFee(tier);
        if (getPool[token0][token1][tier] != address(0)) revert PoolExists();
        pool = new CLPool{salt: keccak256(abi.encode(token0, token1, tier))}(token0, token1, tier, spacing);
        getPool[token0][token1][tier] = address(pool);
        getPool[token1][token0][tier] = address(pool);
        allPools.push(address(pool));
        // The pool constructor does not call either token.
        // forge-lint: disable-next-line(reentrancy-events)
        emit PoolCreated(token0, token1, tier, spacing, address(pool));
    }

    function createAndInitializePool(address tokenA, address tokenB, uint24 tier, uint160 price)
        external
        returns (CLPool pool)
    {
        pool = createPool(tokenA, tokenB, tier);
        pool.initialize(price);
    }
}
