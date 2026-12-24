// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TestERC20} from "./TestERC20.sol";

/// @notice Fixed test-token allowances with independent cooldowns per wallet and asset.
contract TestFaucet {
    error UnsupportedChain(uint256 chainId);
    error UnsupportedToken(address token);
    error ClaimOnCooldown(uint256 nextClaimAt);

    event Claimed(address indexed wallet, address indexed token, uint256 amount, uint256 nextClaimAt);

    uint256 public constant COOLDOWN = 1 hours;
    uint256 private constant ANVIL_CHAIN_ID = 31337;
    uint256 private constant BASE_SEPOLIA_CHAIN_ID = 84532;

    address[5] private _assets;
    mapping(address token => uint256 amount) public claimAmounts;
    mapping(address token => mapping(address wallet => uint256 timestamp)) public nextClaimAt;

    constructor(address seedRecipient) {
        _checkTestnet();
        if (block.chainid != ANVIL_CHAIN_ID) seedRecipient = address(0);

        _assets[0] = _deploy("Test Wrapped Ether", "tWETH", 18, 2 ether, seedRecipient);
        _assets[1] = _deploy("Test USD Coin", "tUSDC", 6, 2_000e6, seedRecipient);
        _assets[2] = _deploy("Test Wrapped Bitcoin", "tWBTC", 8, 1e7, seedRecipient);
        _assets[3] = _deploy("Test Dai", "tDAI", 18, 2_000 ether, seedRecipient);
        _assets[4] = _deploy("Test Aryn", "tARYN", 18, 1_000 ether, seedRecipient);
    }

    function assets() external view returns (address[5] memory) {
        return _assets;
    }

    function assetInfo(address token, address wallet)
        external
        view
        returns (string memory symbol, uint8 decimals, uint256 amount, uint256 balance, uint256 availableAt)
    {
        amount = claimAmounts[token];
        if (amount == 0) revert UnsupportedToken(token);

        TestERC20 asset = TestERC20(token);
        return (asset.symbol(), asset.decimals(), amount, asset.balanceOf(wallet), nextClaimAt[token][wallet]);
    }

    function claim(address token) external {
        _checkTestnet();
        uint256 amount = claimAmounts[token];
        if (amount == 0) revert UnsupportedToken(token);

        uint256 availableAt = nextClaimAt[token][msg.sender];
        // The testnet cooldown uses elapsed chain time.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < availableAt) revert ClaimOnCooldown(availableAt);

        uint256 next = block.timestamp + COOLDOWN;
        nextClaimAt[token][msg.sender] = next;
        emit Claimed(msg.sender, token, amount, next);
        TestERC20(token).mint(msg.sender, amount);
    }

    function _deploy(string memory name, string memory symbol, uint8 decimals, uint256 amount, address seedRecipient)
        private
        returns (address token)
    {
        uint256 seedAmount = seedRecipient == address(0) ? 0 : amount * 1_000;
        token = address(new TestERC20(name, symbol, decimals, address(this), seedRecipient, seedAmount));
        claimAmounts[token] = amount;
    }

    function _checkTestnet() private view {
        if (block.chainid != ANVIL_CHAIN_ID && block.chainid != BASE_SEPOLIA_CHAIN_ID) {
            revert UnsupportedChain(block.chainid);
        }
    }
}
