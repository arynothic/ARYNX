// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {TestFaucet} from "../src/tokens/TestFaucet.sol";
import {MockWETH9} from "../src/tokens/MockWETH9.sol";

contract Deploy is Script {
    error AnvilOnly(uint256 chainId);

    function run(address seedRecipient) external returns (TestFaucet faucet, MockWETH9 weth) {
        if (block.chainid != 31337) revert AnvilOnly(block.chainid);

        vm.startBroadcast();
        faucet = new TestFaucet(seedRecipient);
        weth = new MockWETH9();
        vm.stopBroadcast();
    }
}
