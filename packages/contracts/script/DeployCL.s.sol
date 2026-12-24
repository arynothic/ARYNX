// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {CLFactory} from "../src/cl/CLFactory.sol";
import {CLPool} from "../src/cl/CLPool.sol";
import {CLPositionManager} from "../src/cl/CLPositionManager.sol";
import {TickMath} from "../src/cl/TickMath.sol";
import {TestFaucet} from "../src/tokens/TestFaucet.sol";

contract DeployCL is Script {
    using SafeERC20 for IERC20;

    error UnsupportedChain();
    error SeedOnlyOnAnvil();

    function run(TestFaucet faucet, bool seed) external returns (CLFactory factory, CLPositionManager manager) {
        bool local = block.chainid == 31337;
        if (!local && block.chainid != 84532) revert UnsupportedChain();
        if (seed && !local) revert SeedOnlyOnAnvil();

        uint256 key = local ? 0 : vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        address provider = key == 0 ? msg.sender : vm.addr(key);
        if (key == 0) vm.startBroadcast();
        else vm.startBroadcast(key);

        factory = new CLFactory();
        manager = new CLPositionManager(factory);
        if (seed) _seed(faucet, factory, manager, provider);

        vm.stopBroadcast();
    }

    function _seed(TestFaucet faucet, CLFactory factory, CLPositionManager manager, address provider) private {
        address[5] memory assets = faucet.assets();
        IERC20(assets[0]).forceApprove(address(manager), type(uint256).max);
        IERC20(assets[1]).forceApprove(address(manager), type(uint256).max);

        bool ethFirst = assets[0] < assets[1];
        uint160 startingPrice = ethFirst ? _sqrtPrice(3_025e6, 1 ether) : _sqrtPrice(1 ether, 3_025e6);
        CLPool pool = factory.createAndInitializePool(assets[0], assets[1], 3_000, startingPrice);
        int24 center = (TickMath.getTickAtSqrtRatio(startingPrice) / 60) * 60;
        uint256 deadline = block.timestamp + 15 minutes;
        manager.mintPosition(
            pool, center - 1_200, center + 1_200, _amounts(ethFirst, 24 ether, 75_000e6), provider, deadline
        );
        manager.mintPosition(
            pool, center - 3_600, center + 3_600, _amounts(ethFirst, 35 ether, 105_000e6), provider, deadline
        );
        CLPool lowerFee = factory.createAndInitializePool(assets[0], assets[1], 500, startingPrice);
        manager.mintPosition(
            lowerFee, center - 800, center + 800, _amounts(ethFirst, 15 ether, 45_000e6), provider, deadline
        );

        IERC20(assets[1]).forceApprove(address(pool), type(uint256).max);
        IERC20(assets[0]).forceApprove(address(pool), type(uint256).max);
        pool.swap(!ethFirst, 500e6, _limit(!ethFirst), 1, provider, deadline);
        pool.swap(ethFirst, 0.05 ether, _limit(ethFirst), 1, provider, deadline);
    }

    function _sqrtPrice(uint256 numerator, uint256 denominator) private pure returns (uint160) {
        return SafeCast.toUint160(Math.sqrt((numerator << 192) / denominator));
    }

    function _limit(bool zeroForOne) private pure returns (uint160) {
        return zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1;
    }

    function _amounts(bool ethFirst, uint256 eth, uint256 usd) private pure returns (CLPositionManager.Deposit memory) {
        return ethFirst ? CLPositionManager.Deposit(eth, usd, 0, 0) : CLPositionManager.Deposit(usd, eth, 0, 0);
    }
}
