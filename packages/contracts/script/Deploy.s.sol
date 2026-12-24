// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {TestFaucet} from "../src/tokens/TestFaucet.sol";
import {MockWETH9} from "../src/tokens/MockWETH9.sol";
import {ArynXFactory} from "../src/core/ArynXFactory.sol";
import {ArynXRouter} from "../src/periphery/ArynXRouter.sol";
import {IWrappedEther} from "../src/interfaces/IWrappedEther.sol";

contract Deploy is Script {
    error AnvilOnly(uint256 chainId);

    function run(address seedRecipient)
        external
        returns (TestFaucet faucet, MockWETH9 weth, ArynXFactory factory, ArynXRouter router)
    {
        if (block.chainid != 31337) revert AnvilOnly(block.chainid);

        vm.startBroadcast();
        faucet = new TestFaucet(seedRecipient);
        weth = new MockWETH9();
        factory = new ArynXFactory(msg.sender);
        router = new ArynXRouter(factory, IWrappedEther(address(weth)));
        vm.stopBroadcast();
    }
}
