// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ArynXFactory} from "../../src/core/ArynXFactory.sol";
import {ArynXPair} from "../../src/core/ArynXPair.sol";

contract ArynXFactoryTest is Test {
    ArynXFactory private factory;
    address private constant TOKEN0 = address(0x101);
    address private constant TOKEN1 = address(0x202);

    function setUp() public {
        factory = new ArynXFactory(address(this));
    }

    function testCreatesDeterministicPairAndRegistersBothOrders() public {
        bytes32 salt = keccak256(abi.encodePacked(TOKEN0, TOKEN1));
        bytes32 initCodeHash = keccak256(abi.encodePacked(type(ArynXPair).creationCode, abi.encode(TOKEN0, TOKEN1)));
        address predicted = vm.computeCreate2Address(salt, initCodeHash, address(factory));

        vm.expectEmit(true, true, false, true, address(factory));
        emit ArynXFactory.PairCreated(TOKEN0, TOKEN1, predicted, 1);
        address pair = factory.createPair(TOKEN1, TOKEN0);

        assertEq(pair, predicted);
        assertEq(factory.getPair(TOKEN0, TOKEN1), pair);
        assertEq(factory.getPair(TOKEN1, TOKEN0), pair);
        assertEq(factory.allPairs(0), pair);
        assertEq(factory.allPairsLength(), 1);
        assertEq(ArynXPair(pair).factory(), address(factory));
        assertEq(ArynXPair(pair).token0(), TOKEN0);
        assertEq(ArynXPair(pair).token1(), TOKEN1);
    }

    function testRejectsZeroIdenticalAndDuplicateTokens() public {
        vm.expectRevert(ArynXFactory.ZeroAddress.selector);
        factory.createPair(TOKEN0, address(0));
        vm.expectRevert(ArynXFactory.IdenticalTokens.selector);
        factory.createPair(TOKEN0, TOKEN0);

        factory.createPair(TOKEN0, TOKEN1);
        vm.expectRevert(ArynXFactory.PairExists.selector);
        factory.createPair(TOKEN1, TOKEN0);
    }

    function testFeeSetterTransferRequiresAcceptanceBySuccessor() public {
        address successor = makeAddr("successor");
        address collector = makeAddr("collector");

        vm.expectRevert(ArynXFactory.ZeroAddress.selector);
        new ArynXFactory(address(0));
        vm.expectRevert(ArynXFactory.ZeroAddress.selector);
        factory.proposeFeeToSetter(address(0));

        vm.prank(successor);
        vm.expectRevert(ArynXFactory.UnauthorizedFeeSetter.selector);
        factory.setFeeTo(collector);

        vm.expectEmit(true, true, false, true, address(factory));
        emit ArynXFactory.PendingFeeToSetterUpdated(address(this), successor);
        factory.proposeFeeToSetter(successor);
        assertEq(factory.feeToSetter(), address(this));

        vm.prank(collector);
        vm.expectRevert(ArynXFactory.UnauthorizedSuccessor.selector);
        factory.acceptFeeToSetter();

        vm.prank(successor);
        factory.acceptFeeToSetter();
        assertEq(factory.pendingFeeToSetter(), address(0));
        vm.expectRevert(ArynXFactory.UnauthorizedFeeSetter.selector);
        factory.setFeeTo(collector);

        vm.expectEmit(true, true, false, true, address(factory));
        emit ArynXFactory.FeeToUpdated(address(0), collector);
        vm.prank(successor);
        factory.setFeeTo(collector);
        assertEq(factory.feeTo(), collector);
    }
}
