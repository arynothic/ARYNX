// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice A test asset with one immutable faucet minter.
contract TestERC20 is ERC20 {
    error UnauthorizedMinter();

    address public immutable minter;
    uint8 private immutable _tokenDecimals;

    constructor(
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        address minter_,
        address seedRecipient,
        uint256 seedAmount
    ) ERC20(name_, symbol_) {
        if (minter_ == address(0)) revert UnauthorizedMinter();
        _tokenDecimals = decimals_;
        minter = minter_;
        if (seedAmount != 0) _mint(seedRecipient, seedAmount);
    }

    function decimals() public view override returns (uint8) {
        return _tokenDecimals;
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != minter) revert UnauthorizedMinter();
        _mint(to, amount);
    }
}
