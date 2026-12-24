// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {ArynXERC20} from "./ArynXERC20.sol";
import {UQ112x112} from "./UQ112x112.sol";

uint256 constant V2_BPS = 10_000;
uint256 constant V2_FEE_BPS = 30;

interface IArynXFeeRecipient {
    function feeTo() external view returns (address);
}

/// @notice Holds two assets and enforces the fee-adjusted constant-product invariant.
/// @dev Transfer inputs and call the pair in the same transaction. The router provides that flow.
contract ArynXPair is ArynXERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using SafeCast for uint256;

    error InvalidTokens();
    error InsufficientLiquidityMinted();
    error InsufficientLiquidityBurned();
    error InsufficientInput();
    error InsufficientOutput();
    error InsufficientReserves();
    error InvalidRecipient();
    error InvariantViolation();

    event Mint(address indexed sender, address indexed to, uint256 amount0, uint256 amount1);
    event Burn(address indexed sender, address indexed to, uint256 amount0, uint256 amount1);
    event Swap(
        address indexed sender,
        address indexed to,
        uint256 amount0In,
        uint256 amount1In,
        uint256 amount0Out,
        uint256 amount1Out
    );
    event Sync(uint112 reserve0, uint112 reserve1);

    uint256 public constant MINIMUM_LIQUIDITY = 1_000;
    address public constant LOCKED_LIQUIDITY_RECIPIENT = address(0xdEaD);
    uint256 public constant FEE_BPS = V2_FEE_BPS;

    address public immutable factory;
    address public immutable token0;
    address public immutable token1;

    uint112 private _reserve0;
    uint112 private _reserve1;
    uint32 private _blockTimestampLast;

    uint256 public price0CumulativeLast;
    uint256 public price1CumulativeLast;
    uint256 public kLast;

    // Canonical ordering and nonzero token0 imply nonzero token1.
    // forge-lint: disable-next-line(missing-zero-check)
    constructor(address token0_, address token1_) {
        if (token0_ == address(0) || token0_ >= token1_) revert InvalidTokens();
        factory = msg.sender;
        token0 = token0_;
        token1 = token1_;
    }

    function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast) {
        return (_reserve0, _reserve1, _blockTimestampLast);
    }

    /// @notice Issues shares against assets transferred to the pair in the current transaction.
    function mint(address to) external nonReentrant returns (uint256 liquidity) {
        (uint112 balance0, uint112 balance1) = _boundedBalances();
        uint256 amount0 = uint256(balance0) - _reserve0;
        uint256 amount1 = uint256(balance1) - _reserve1;
        bool feeOn = _mintProtocolFee();
        uint256 supply = totalSupply();

        if (supply == 0) {
            uint256 initialLiquidity = Math.sqrt(amount0 * amount1);
            if (initialLiquidity <= MINIMUM_LIQUIDITY) revert InsufficientLiquidityMinted();
            _mint(LOCKED_LIQUIDITY_RECIPIENT, MINIMUM_LIQUIDITY);
            liquidity = initialLiquidity - MINIMUM_LIQUIDITY;
        } else {
            if (_reserve0 == 0 || _reserve1 == 0) revert InsufficientReserves();
            liquidity = Math.min(Math.mulDiv(amount0, supply, _reserve0), Math.mulDiv(amount1, supply, _reserve1));
            if (liquidity == 0) revert InsufficientLiquidityMinted();
        }

        _mint(to, liquidity);
        _update(balance0, balance1);
        if (feeOn) kLast = uint256(balance0) * balance1;
        emit Mint(msg.sender, to, amount0, amount1);
    }

    /// @notice Redeems the LP shares transferred to this pair for their portion of current balances.
    function burn(address to) external nonReentrant returns (uint256 amount0, uint256 amount1) {
        _checkRecipient(to);
        uint256 liquidity = balanceOf(address(this));
        if (liquidity == 0) revert InsufficientLiquidityBurned();

        bool feeOn = _mintProtocolFee();
        uint256 supply = totalSupply();
        amount0 = Math.mulDiv(liquidity, IERC20(token0).balanceOf(address(this)), supply);
        amount1 = Math.mulDiv(liquidity, IERC20(token1).balanceOf(address(this)), supply);
        if (amount0 == 0 || amount1 == 0) revert InsufficientLiquidityBurned();

        _burn(address(this), liquidity);
        IERC20(token0).safeTransfer(to, amount0);
        IERC20(token1).safeTransfer(to, amount1);

        (uint112 balance0, uint112 balance1) = _boundedBalances();
        _update(balance0, balance1);
        if (feeOn) kLast = uint256(balance0) * balance1;
        emit Burn(msg.sender, to, amount0, amount1);
    }

    /// @notice Sends outputs and verifies the net tokens supplied against the prior reserves.
    function swap(uint256 amount0Out, uint256 amount1Out, address to) external nonReentrant {
        if (amount0Out == 0 && amount1Out == 0) revert InsufficientOutput();
        if (amount0Out >= _reserve0 || amount1Out >= _reserve1) revert InsufficientReserves();
        _checkRecipient(to);

        if (amount0Out != 0) IERC20(token0).safeTransfer(to, amount0Out);
        if (amount1Out != 0) IERC20(token1).safeTransfer(to, amount1Out);

        (uint112 balance0, uint112 balance1) = _boundedBalances();
        uint256 amount0In = _amountIn(balance0, _reserve0 - amount0Out);
        uint256 amount1In = _amountIn(balance1, _reserve1 - amount1Out);
        if (amount0In == 0 && amount1In == 0) revert InsufficientInput();

        uint256 adjusted0 = uint256(balance0) * V2_BPS - amount0In * V2_FEE_BPS;
        uint256 adjusted1 = uint256(balance1) * V2_BPS - amount1In * V2_FEE_BPS;
        if (adjusted0 * adjusted1 < uint256(_reserve0) * _reserve1 * V2_BPS ** 2) revert InvariantViolation();

        _update(balance0, balance1);
        emit Swap(msg.sender, to, amount0In, amount1In, amount0Out, amount1Out);
    }

    /// @notice Sends any balance above the recorded reserves to the recipient.
    function skim(address to) external nonReentrant {
        _checkRecipient(to);
        uint256 excess0 = IERC20(token0).balanceOf(address(this)) - _reserve0;
        uint256 excess1 = IERC20(token1).balanceOf(address(this)) - _reserve1;
        if (excess0 != 0) IERC20(token0).safeTransfer(to, excess0);
        if (excess1 != 0) IERC20(token1).safeTransfer(to, excess1);
    }

    /// @notice Records the current token balances as reserves.
    function sync() external nonReentrant {
        (uint112 balance0, uint112 balance1) = _boundedBalances();
        _update(balance0, balance1);
    }

    function _boundedBalances() private view returns (uint112 balance0, uint112 balance1) {
        balance0 = IERC20(token0).balanceOf(address(this)).toUint112();
        balance1 = IERC20(token1).balanceOf(address(this)).toUint112();
    }

    function _amountIn(uint256 balance, uint256 expectedBalance) private pure returns (uint256) {
        return balance > expectedBalance ? balance - expectedBalance : 0;
    }

    function _checkRecipient(address to) private view {
        if (to == address(0) || to == address(this) || to == token0 || to == token1) revert InvalidRecipient();
    }

    function _update(uint112 balance0, uint112 balance1) private {
        // forge-lint: disable-next-line(unsafe-typecast)
        uint32 timestamp = uint32(block.timestamp);
        // Timestamp and cumulative-price differences are also taken modulo their widths.
        unchecked {
            uint32 elapsed = timestamp - _blockTimestampLast;
            if (elapsed != 0 && _reserve0 != 0 && _reserve1 != 0) {
                price0CumulativeLast += uint256(UQ112x112.ratio(_reserve1, _reserve0)) * elapsed;
                price1CumulativeLast += uint256(UQ112x112.ratio(_reserve0, _reserve1)) * elapsed;
            }
        }
        _reserve0 = balance0;
        _reserve1 = balance1;
        _blockTimestampLast = timestamp;
        emit Sync(balance0, balance1);
    }

    function _mintProtocolFee() private returns (bool feeOn) {
        address recipient = IArynXFeeRecipient(factory).feeTo();
        feeOn = recipient != address(0);
        uint256 previousK = kLast;
        if (previousK == 0) return feeOn;

        if (!feeOn) {
            kLast = 0;
            return false;
        }

        uint256 currentRoot = Math.sqrt(uint256(_reserve0) * _reserve1);
        uint256 previousRoot = Math.sqrt(previousK);
        if (currentRoot > previousRoot) {
            uint256 feeShares = Math.mulDiv(totalSupply(), currentRoot - previousRoot, 5 * currentRoot + previousRoot);
            if (feeShares != 0) _mint(recipient, feeShares);
        }
    }
}
