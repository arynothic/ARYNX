// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MockWETH9} from "../../src/tokens/MockWETH9.sol";

contract MockWETH9Test is Test {
    MockWETH9 private weth;
    address private alice = makeAddr("alice");

    function setUp() public {
        weth = new MockWETH9();
        vm.deal(alice, 2 ether);
    }

    function testDepositReceiveAndWithdrawStayFullyBacked() public {
        vm.startPrank(alice);
        weth.deposit{value: 1 ether}();

        (bool success,) = address(weth).call{value: 0.25 ether}("");
        assertTrue(success);

        weth.withdraw(0.5 ether);
        vm.stopPrank();

        assertEq(alice.balance, 1.25 ether);
        assertEq(weth.balanceOf(alice), 0.75 ether);
        assertEq(weth.totalSupply(), address(weth).balance);
    }

    function testRevertWhenEtherTransferFailsRestoresBurnedBalance() public {
        vm.deal(address(this), 1 ether);
        weth.deposit{value: 1 ether}();

        vm.expectRevert(MockWETH9.EtherTransferFailed.selector);
        weth.withdraw(1 ether);
        assertEq(weth.balanceOf(address(this)), 1 ether);
        assertEq(address(weth).balance, 1 ether);
    }
}
