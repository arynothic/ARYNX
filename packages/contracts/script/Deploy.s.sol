// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {TestFaucet} from "../src/tokens/TestFaucet.sol";
import {MockWETH9} from "../src/tokens/MockWETH9.sol";
import {ArynXFactory} from "../src/core/ArynXFactory.sol";
import {ArynXRouter} from "../src/periphery/ArynXRouter.sol";
import {IWrappedEther} from "../src/interfaces/IWrappedEther.sol";

contract Deploy is Script {
    error UnsupportedChain(uint256 chainId);
    error MissingWrappedEther(address weth);

    address public constant BASE_SEPOLIA_WETH = 0x4200000000000000000000000000000000000006;

    function run(address seedRecipient)
        external
        returns (TestFaucet faucet, IWrappedEther weth, ArynXFactory factory, ArynXRouter router)
    {
        bool local = block.chainid == 31337;
        if (!local && block.chainid != 84532) revert UnsupportedChain(block.chainid);

        uint256 key = local ? 0 : vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        address feeSetter = key == 0 ? msg.sender : vm.addr(key);
        if (!local) {
            address configuredWeth = vm.envOr("BASE_SEPOLIA_WETH", BASE_SEPOLIA_WETH);
            if (configuredWeth.code.length == 0) revert MissingWrappedEther(configuredWeth);
            weth = IWrappedEther(configuredWeth);
        }

        if (key == 0) vm.startBroadcast();
        else vm.startBroadcast(key);
        faucet = new TestFaucet(local ? seedRecipient : address(0));
        if (local) weth = IWrappedEther(address(new MockWETH9()));
        factory = new ArynXFactory(feeSetter);
        router = new ArynXRouter(factory, weth);
        vm.stopBroadcast();
    }
}
