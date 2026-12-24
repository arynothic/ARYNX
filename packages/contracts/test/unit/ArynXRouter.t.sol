// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ArynXPair} from "../../src/core/ArynXPair.sol";
import {ArynXRouter} from "../../src/periphery/ArynXRouter.sol";
import {NoReturnERC20} from "../helpers/NoReturnERC20.sol";
import {RouterFixture} from "../helpers/RouterFixture.sol";

contract ArynXRouterTest is RouterFixture {
    function testAddsAtPoolRatioAndRemovesWithMinima() public {
        address pairAddress = factory.getPair(address(usdc), address(btc));
        ArynXPair pair = ArynXPair(pairAddress);

        vm.startPrank(alice);
        (uint256 depositUSD, uint256 depositBTC, uint256 liquidity) =
            router.addLiquidity(address(usdc), address(btc), 100_000e6, 3e8, 100_000e6, 2e8, bob, block.timestamp);
        assertEq(depositUSD, 100_000e6);
        assertEq(depositBTC, 2e8);
        vm.stopPrank();

        vm.startPrank(bob);
        assertTrue(pair.approve(address(router), liquidity));
        vm.expectRevert(ArynXRouter.InsufficientAmountB.selector);
        router.removeLiquidity(address(usdc), address(btc), liquidity, 0, 3e8, bob, block.timestamp);
        (uint256 amountUSD, uint256 amountBTC) =
            router.removeLiquidity(address(usdc), address(btc), liquidity, 99_999e6, 199_999_990, bob, block.timestamp);
        vm.stopPrank();
        assertEq(usdc.balanceOf(bob), amountUSD);
        assertEq(btc.balanceOf(bob), amountBTC);
        assertEq(pair.balanceOf(bob), 0);
    }

    function testRejectsInitialSlippageWithoutLeavingEmptyPair() public {
        vm.prank(alice);
        vm.expectRevert(ArynXRouter.InsufficientAmountA.selector);
        router.addLiquidity(address(usdc), address(eth), 10_000e6, 2 ether, 10_001e6, 0, alice, block.timestamp);
        assertEq(factory.getPair(address(usdc), address(eth)), address(0));
    }

    function testSupportsLegacyTransferFromAndTransfer() public {
        NoReturnERC20 legacy = new NoReturnERC20();
        legacy.mint(alice, 500_000e6);
        vm.startPrank(alice);
        legacy.approve(address(router), 500_000e6);
        router.addLiquidity(address(usdc), address(legacy), 50_000e6, 50_000e6, 0, 0, alice, block.timestamp);
        address[] memory path = _path(address(usdc), address(legacy));
        uint256[] memory amounts = router.swapExactTokensForTokens(1_000e6, 1, path, bob, block.timestamp);
        vm.stopPrank();
        assertEq(legacy.balanceOf(bob), amounts[1]);
    }

    function testExactInputSlippageMultiHopAndDeadline() public {
        address[] memory path = _path(address(usdc), address(btc), address(eth));
        uint256[] memory quoteOut = router.getAmountsOut(15_000e6, path);

        vm.startPrank(alice);
        vm.expectRevert(ArynXRouter.InsufficientOutput.selector);
        router.swapExactTokensForTokens(15_000e6, quoteOut[2] + 1, path, bob, block.timestamp);
        vm.expectRevert(ArynXRouter.Expired.selector);
        router.swapExactTokensForTokens(15_000e6, quoteOut[2], path, bob, block.timestamp - 1);
        uint256[] memory actual = router.swapExactTokensForTokens(15_000e6, quoteOut[2], path, bob, block.timestamp);
        vm.stopPrank();

        assertEq(actual, quoteOut);
        assertEq(eth.balanceOf(bob), quoteOut[2]);
        assertEq(btc.balanceOf(address(router)), 0);
    }

    function testExactOutputSlippageAndAmountSpent() public {
        address[] memory path = _path(address(eth), address(btc), address(usdc));
        uint256[] memory required = router.getAmountsIn(20_000e6, path);
        uint256 balanceBefore = eth.balanceOf(alice);

        vm.startPrank(alice);
        vm.expectRevert(ArynXRouter.ExcessiveInput.selector);
        router.swapTokensForExactTokens(20_000e6, required[0] - 1, path, bob, block.timestamp);
        uint256[] memory actual = router.swapTokensForExactTokens(20_000e6, required[0], path, bob, block.timestamp);
        vm.stopPrank();

        assertEq(actual, required);
        assertEq(usdc.balanceOf(bob), 20_000e6);
        assertEq(balanceBefore - eth.balanceOf(alice), required[0]);
    }

    function testEtherLiquidityRefundAndWithdrawal() public {
        _seedWrappedPair();
        uint256 ethBefore = alice.balance;

        vm.startPrank(alice);
        (uint256 amountToken, uint256 amountEther, uint256 liquidity) =
            router.addLiquidityETH{value: 3 ether}(address(usdc), 3_000e6, 3_000e6, 1 ether, alice, block.timestamp);
        assertEq(amountToken, 3_000e6);
        assertEq(amountEther, 1 ether);
        assertEq(ethBefore - alice.balance, 1 ether);

        ArynXPair pair = ArynXPair(factory.getPair(address(usdc), address(weth)));
        assertTrue(pair.approve(address(router), liquidity));
        (amountToken, amountEther) = router.removeLiquidityETH(address(usdc), liquidity, 1, 1, bob, block.timestamp);
        vm.stopPrank();

        assertEq(usdc.balanceOf(bob), amountToken);
        assertEq(bob.balance, amountEther);
        assertEq(address(router).balance, 0);
        assertEq(weth.balanceOf(address(router)), 0);
    }

    function testExactInputEtherRoutesInBothDirections() public {
        _seedWrappedPair();
        address[] memory fromEther = _path(address(weth), address(usdc), address(btc));
        uint256[] memory expected = router.getAmountsOut(1 ether, fromEther);
        vm.prank(alice);
        router.swapExactETHForTokens{value: 1 ether}(expected[2], fromEther, bob, block.timestamp);
        assertEq(btc.balanceOf(bob), expected[2]);

        address[] memory toEther = _path(address(btc), address(usdc), address(weth));
        expected = router.getAmountsOut(1e7, toEther);
        vm.prank(alice);
        router.swapExactTokensForETH(1e7, expected[2], toEther, bob, block.timestamp);
        assertEq(bob.balance, expected[2]);
        assertEq(address(router).balance, 0);
    }

    function testExactOutputEtherRoutesRefundsAndUnwraps() public {
        _seedWrappedPair();
        address[] memory fromEther = _path(address(weth), address(usdc), address(btc));
        uint256[] memory required = router.getAmountsIn(1e7, fromEther);
        uint256 ethBefore = alice.balance;
        vm.prank(alice);
        router.swapETHForExactTokens{value: required[0] + 1 ether}(1e7, fromEther, bob, block.timestamp);
        assertEq(ethBefore - alice.balance, required[0]);
        assertEq(btc.balanceOf(bob), 1e7);

        address[] memory toEther = _path(address(btc), address(usdc), address(weth));
        required = router.getAmountsIn(1 ether, toEther);
        uint256 btcBefore = btc.balanceOf(alice);
        vm.prank(alice);
        router.swapTokensForExactETH(1 ether, required[0], toEther, bob, block.timestamp);
        assertEq(bob.balance, 1 ether);
        assertEq(btcBefore - btc.balanceOf(alice), required[0]);
        assertEq(address(router).balance, 0);
    }

    function testInvalidPathsAndUnexpectedEther() public {
        address[] memory empty = new address[](0);
        vm.expectRevert(ArynXRouter.InvalidPath.selector);
        router.getAmountsOut(1, empty);

        address[] memory repeatedPool = _path(address(usdc), address(btc), address(usdc));
        vm.expectRevert(ArynXRouter.InvalidPath.selector);
        router.getAmountsOut(1e6, repeatedPool);

        address[] memory wrong = _path(address(usdc), address(eth));
        vm.expectRevert(ArynXRouter.InvalidPath.selector);
        router.swapExactETHForTokens(0, wrong, bob, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ArynXRouter.PairNotFound.selector, address(usdc), address(eth)));
        router.getAmountsIn(1, wrong);

        vm.prank(alice);
        (bool success, bytes memory reason) = address(router).call{value: 1 ether}("");
        assertFalse(success);
        assertEq(reason, abi.encodeWithSelector(ArynXRouter.UnexpectedEther.selector));
    }
}
