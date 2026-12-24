// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ArynXPair} from "./ArynXPair.sol";

/// @notice Permissionless registry with one deterministic pair per two tokens.
contract ArynXFactory {
    error IdenticalTokens();
    error ZeroAddress();
    error PairExists();
    error UnauthorizedFeeSetter();
    error UnauthorizedSuccessor();

    event PairCreated(address indexed token0, address indexed token1, address pair, uint256 allPairsLength);
    event FeeToUpdated(address indexed previousFeeTo, address indexed newFeeTo);
    event PendingFeeToSetterUpdated(address indexed feeToSetter, address indexed successor);
    event FeeToSetterUpdated(address indexed previousSetter, address indexed newSetter);

    address public feeTo;
    address public feeToSetter;
    address public pendingFeeToSetter;

    mapping(address tokenA => mapping(address tokenB => address pair)) public getPair;
    address[] public allPairs;

    constructor(address initialFeeToSetter) {
        if (initialFeeToSetter == address(0)) revert ZeroAddress();
        feeToSetter = initialFeeToSetter;
        emit FeeToSetterUpdated(address(0), initialFeeToSetter);
    }

    modifier onlyFeeToSetter() {
        if (msg.sender != feeToSetter) revert UnauthorizedFeeSetter();
        _;
    }

    function allPairsLength() external view returns (uint256) {
        return allPairs.length;
    }

    function createPair(address tokenA, address tokenB) external returns (address pair) {
        if (tokenA == tokenB) revert IdenticalTokens();
        (address token0, address token1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        if (token0 == address(0)) revert ZeroAddress();
        if (getPair[token0][token1] != address(0)) revert PairExists();

        bytes32 salt = keccak256(abi.encodePacked(token0, token1));
        pair = address(new ArynXPair{salt: salt}(token0, token1));
        getPair[token0][token1] = pair;
        getPair[token1][token0] = pair;
        allPairs.push(pair);
        // The pair constructor never calls either underlying token.
        // forge-lint: disable-next-line(reentrancy-events)
        emit PairCreated(token0, token1, pair, allPairs.length);
    }

    // The zero address disables protocol fees.
    // forge-lint: disable-next-line(missing-zero-check)
    function setFeeTo(address recipient) external onlyFeeToSetter {
        emit FeeToUpdated(feeTo, recipient);
        feeTo = recipient;
    }

    function proposeFeeToSetter(address successor) external onlyFeeToSetter {
        if (successor == address(0)) revert ZeroAddress();
        // PendingFeeToSetterUpdated records the proposed successor below.
        // forge-lint: disable-next-line(missing-events-access-control)
        pendingFeeToSetter = successor;
        emit PendingFeeToSetterUpdated(msg.sender, pendingFeeToSetter);
    }

    function acceptFeeToSetter() external {
        if (msg.sender != pendingFeeToSetter) revert UnauthorizedSuccessor();
        emit FeeToSetterUpdated(feeToSetter, msg.sender);
        feeToSetter = msg.sender;
        // FeeToSetterUpdated records completion of the pending handoff.
        // forge-lint: disable-next-line(missing-events-access-control)
        delete pendingFeeToSetter;
    }
}
