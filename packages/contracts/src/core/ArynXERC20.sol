// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Fungible shares issued and redeemed by an ArynX V2 pair.
abstract contract ArynXERC20 is ERC20 {
    constructor() ERC20("ArynX V2 LP", "ARYNX-LP") {}
}
