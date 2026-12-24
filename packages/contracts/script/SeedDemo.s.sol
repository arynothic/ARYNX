// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {TestFaucet} from "../src/tokens/TestFaucet.sol";
import {ArynXRouter} from "../src/periphery/ArynXRouter.sol";
import {ArynXPair} from "../src/core/ArynXPair.sol";

contract SeedDemo is Script {
    using SafeERC20 for IERC20;

    error AnvilOnly();

    function run(TestFaucet faucet, ArynXRouter router) external {
        if (block.chainid != 31337) revert AnvilOnly();

        address[5] memory assets = faucet.assets();
        address provider = msg.sender;

        vm.startBroadcast();
        for (uint256 i; i < assets.length; ++i) IERC20(assets[i]).forceApprove(address(router), type(uint256).max);

        _seed(router, assets[0], assets[1], 200 ether, 600_000e6, provider);
        _seed(router, assets[2], assets[1], 10e8, 500_000e6, provider);
        _seed(router, assets[3], assets[1], 250_000 ether, 250_000e6, provider);
        _seed(router, assets[4], assets[1], 600_000 ether, 120_000e6, provider);
        _seed(router, assets[0], assets[2], 50 ether, 3e8, provider);
        if (_needsLiquidity(router, assets[1], address(router.weth()))) {
            router.addLiquidityETH{value: 30 ether}(
                assets[1], 90_000e6, 90_000e6, 30 ether, provider, block.timestamp + 15 minutes
            );
        }

        address[] memory path = new address[](2);
        (path[0], path[1]) = (assets[1], assets[0]);
        _swap(router, path, 3_000e6, provider);
        (path[0], path[1]) = (assets[0], assets[2]);
        _swap(router, path, 0.25 ether, provider);
        (path[0], path[1]) = (assets[2], assets[1]);
        _swap(router, path, 1e7, provider);
        (path[0], path[1]) = (assets[1], assets[4]);
        _swap(router, path, 500e6, provider);
        vm.stopBroadcast();
    }

    function _seed(ArynXRouter router, address a, address b, uint256 amountA, uint256 amountB, address provider)
        private
    {
        if (_needsLiquidity(router, a, b)) {
            router.addLiquidity(a, b, amountA, amountB, amountA, amountB, provider, block.timestamp + 15 minutes);
        }
    }

    function _needsLiquidity(ArynXRouter router, address a, address b) private view returns (bool) {
        address pair = router.factory().getPair(a, b);
        return pair == address(0) || ArynXPair(pair).totalSupply() == 0;
    }

    function _swap(ArynXRouter router, address[] memory path, uint256 amount, address provider) private {
        uint256[] memory amounts = router.getAmountsOut(amount, path);
        router.swapExactTokensForTokens(amount, amounts[1], path, provider, block.timestamp + 15 minutes);
    }
}
