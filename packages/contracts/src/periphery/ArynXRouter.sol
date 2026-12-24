// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ArynXFactory} from "../core/ArynXFactory.sol";
import {ArynXPair} from "../core/ArynXPair.sol";
import {ArynXLibrary} from "../core/ArynXLibrary.sol";
import {IWrappedEther} from "../interfaces/IWrappedEther.sol";

/// @notice Atomic liquidity and swap entry points for ArynX V2.
contract ArynXRouter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    error ZeroAddress();
    error Expired();
    error InvalidPath();
    error PairNotFound(address tokenA, address tokenB);
    error InsufficientAmountA();
    error InsufficientAmountB();
    error InsufficientOutput();
    error ExcessiveInput();
    error UnexpectedEther();

    ArynXFactory public immutable factory;
    IWrappedEther public immutable weth;

    constructor(ArynXFactory factory_, IWrappedEther weth_) {
        if (address(factory_) == address(0) || address(weth_) == address(0)) revert ZeroAddress();
        factory = factory_;
        weth = weth_;
    }

    modifier ensure(uint256 deadline) {
        // User-supplied deadlines are evaluated against chain time.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > deadline) revert Expired();
        _;
    }

    receive() external payable {
        if (msg.sender != address(weth)) revert UnexpectedEther();
    }

    function addLiquidity(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) external nonReentrant ensure(deadline) returns (uint256 amountA, uint256 amountB, uint256 liquidity) {
        ArynXPair pair;
        (pair, amountA, amountB) =
            _liquidityAmounts(tokenA, tokenB, amountADesired, amountBDesired, amountAMin, amountBMin);
        liquidity = _fundLiquidity(pair, tokenA, tokenB, amountA, amountB, to);
    }

    function addLiquidityETH(
        address token,
        uint256 amountTokenDesired,
        uint256 amountTokenMin,
        uint256 amountETHMin,
        address to,
        uint256 deadline
    )
        external
        payable
        nonReentrant
        ensure(deadline)
        returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)
    {
        ArynXPair pair;
        (pair, amountToken, amountETH) =
            _liquidityAmounts(token, address(weth), amountTokenDesired, msg.value, amountTokenMin, amountETHMin);
        IERC20(token).safeTransferFrom(msg.sender, address(pair), amountToken);
        _wrapTo(address(pair), amountETH);
        liquidity = pair.mint(to);
        _refundEther(amountETH);
    }

    function removeLiquidity(
        address tokenA,
        address tokenB,
        uint256 liquidity,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) external nonReentrant ensure(deadline) returns (uint256 amountA, uint256 amountB) {
        return _removeLiquidity(tokenA, tokenB, liquidity, amountAMin, amountBMin, to);
    }

    function removeLiquidityETH(
        address token,
        uint256 liquidity,
        uint256 amountTokenMin,
        uint256 amountETHMin,
        address to,
        uint256 deadline
    ) external nonReentrant ensure(deadline) returns (uint256 amountToken, uint256 amountETH) {
        if (to == address(0)) revert ZeroAddress();
        (amountToken, amountETH) =
            _removeLiquidity(token, address(weth), liquidity, amountTokenMin, amountETHMin, address(this));
        IERC20(token).safeTransfer(to, amountToken);
        _unwrapTo(to, amountETH);
    }

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external nonReentrant ensure(deadline) returns (uint256[] memory amounts) {
        amounts = _minimumOutput(amountIn, amountOutMin, path);
        _fundTokenSwap(amounts[0], path);
        _swap(amounts, path, to);
    }

    function swapTokensForExactTokens(
        uint256 amountOut,
        uint256 amountInMax,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external nonReentrant ensure(deadline) returns (uint256[] memory amounts) {
        amounts = _maximumInput(amountOut, amountInMax, path);
        _fundTokenSwap(amounts[0], path);
        _swap(amounts, path, to);
    }

    function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        payable
        nonReentrant
        ensure(deadline)
        returns (uint256[] memory amounts)
    {
        _checkEtherPath(path, true);
        amounts = _minimumOutput(msg.value, amountOutMin, path);
        _wrapTo(address(_pairFor(path[0], path[1])), amounts[0]);
        _swap(amounts, path, to);
    }

    function swapETHForExactTokens(uint256 amountOut, address[] calldata path, address to, uint256 deadline)
        external
        payable
        nonReentrant
        ensure(deadline)
        returns (uint256[] memory amounts)
    {
        _checkEtherPath(path, true);
        amounts = _maximumInput(amountOut, msg.value, path);
        _wrapTo(address(_pairFor(path[0], path[1])), amounts[0]);
        _swap(amounts, path, to);
        _refundEther(amounts[0]);
    }

    function swapExactTokensForETH(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external nonReentrant ensure(deadline) returns (uint256[] memory amounts) {
        _checkEtherPath(path, false);
        amounts = _minimumOutput(amountIn, amountOutMin, path);
        _swapToEther(amounts, path, to);
    }

    function swapTokensForExactETH(
        uint256 amountOut,
        uint256 amountInMax,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external nonReentrant ensure(deadline) returns (uint256[] memory amounts) {
        _checkEtherPath(path, false);
        amounts = _maximumInput(amountOut, amountInMax, path);
        _swapToEther(amounts, path, to);
    }

    function quote(uint256 amountA, uint256 reserveA, uint256 reserveB) external pure returns (uint256) {
        return ArynXLibrary.quote(amountA, reserveA, reserveB);
    }

    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) external pure returns (uint256) {
        return ArynXLibrary.getAmountOut(amountIn, reserveIn, reserveOut);
    }

    function getAmountIn(uint256 amountOut, uint256 reserveIn, uint256 reserveOut) external pure returns (uint256) {
        return ArynXLibrary.getAmountIn(amountOut, reserveIn, reserveOut);
    }

    function getAmountsOut(uint256 amountIn, address[] calldata path) public view returns (uint256[] memory amounts) {
        _checkRoute(path);
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i = 0; i < path.length - 1; ++i) {
            ArynXPair pair = _pairFor(path[i], path[i + 1]);
            (uint256 reserveIn, uint256 reserveOut) = ArynXLibrary.reservesFor(pair, path[i], path[i + 1]);
            amounts[i + 1] = ArynXLibrary.getAmountOut(amounts[i], reserveIn, reserveOut);
        }
    }

    function getAmountsIn(uint256 amountOut, address[] calldata path) public view returns (uint256[] memory amounts) {
        _checkRoute(path);
        amounts = new uint256[](path.length);
        amounts[path.length - 1] = amountOut;
        for (uint256 i = path.length - 1; i != 0; --i) {
            ArynXPair pair = _pairFor(path[i - 1], path[i]);
            (uint256 reserveIn, uint256 reserveOut) = ArynXLibrary.reservesFor(pair, path[i - 1], path[i]);
            amounts[i - 1] = ArynXLibrary.getAmountIn(amounts[i], reserveIn, reserveOut);
        }
    }

    function _liquidityAmounts(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin
    ) private returns (ArynXPair pair, uint256 amountA, uint256 amountB) {
        address pairAddress = factory.getPair(tokenA, tokenB);
        if (pairAddress == address(0)) pairAddress = factory.createPair(tokenA, tokenB);
        pair = ArynXPair(pairAddress);
        (uint256 reserveA, uint256 reserveB) = ArynXLibrary.reservesFor(pair, tokenA, tokenB);
        (amountA, amountB) = (amountADesired, amountBDesired);

        if (reserveA != 0 || reserveB != 0) {
            uint256 optimalB = ArynXLibrary.quote(amountADesired, reserveA, reserveB);
            if (optimalB <= amountBDesired) amountB = optimalB;
            else amountA = ArynXLibrary.quote(amountBDesired, reserveB, reserveA);
        }

        if (amountA == 0 || amountA < amountAMin) revert InsufficientAmountA();
        if (amountB == 0 || amountB < amountBMin) revert InsufficientAmountB();
    }

    function _removeLiquidity(
        address tokenA,
        address tokenB,
        uint256 liquidity,
        uint256 amountAMin,
        uint256 amountBMin,
        address to
    ) private returns (uint256 amountA, uint256 amountB) {
        if (liquidity == 0) revert ArynXPair.InsufficientLiquidityBurned();
        ArynXPair pair = _pairFor(tokenA, tokenB);
        IERC20(address(pair)).safeTransferFrom(msg.sender, address(pair), liquidity);
        (uint256 amount0, uint256 amount1) = pair.burn(to);
        (amountA, amountB) = tokenA == pair.token0() ? (amount0, amount1) : (amount1, amount0);
        if (amountA < amountAMin) revert InsufficientAmountA();
        if (amountB < amountBMin) revert InsufficientAmountB();
    }

    function _fundLiquidity(
        ArynXPair pair,
        address tokenA,
        address tokenB,
        uint256 amountA,
        uint256 amountB,
        address to
    ) private returns (uint256 liquidity) {
        IERC20(tokenA).safeTransferFrom(msg.sender, address(pair), amountA);
        IERC20(tokenB).safeTransferFrom(msg.sender, address(pair), amountB);
        liquidity = pair.mint(to);
    }

    function _swap(uint256[] memory amounts, address[] calldata path, address to) private {
        ArynXPair pair = _pairFor(path[0], path[1]);
        for (uint256 i = 0; i < path.length - 1; ++i) {
            bool hasNextPair = i + 2 < path.length;
            ArynXPair nextPair = hasNextPair ? _pairFor(path[i + 1], path[i + 2]) : ArynXPair(address(0));
            (uint256 out0, uint256 out1) =
                path[i] < path[i + 1] ? (uint256(0), amounts[i + 1]) : (amounts[i + 1], uint256(0));
            // Each hop delivers output to the following pool or final recipient.
            // forge-lint: disable-next-line(calls-loop)
            pair.swap(out0, out1, hasNextPair ? address(nextPair) : to);
            pair = nextPair;
        }
    }

    function _pairFor(address tokenA, address tokenB) private view returns (ArynXPair) {
        // Each hop resolves its registered pool before settlement.
        // forge-lint: disable-next-line(calls-loop)
        address pair = factory.getPair(tokenA, tokenB);
        // A missing pool invalidates the entire path.
        // forge-lint: disable-next-line(require-revert-in-loop)
        if (pair == address(0)) revert PairNotFound(tokenA, tokenB);
        return ArynXPair(pair);
    }

    function _minimumOutput(uint256 amountIn, uint256 amountOutMin, address[] calldata path)
        private
        view
        returns (uint256[] memory amounts)
    {
        amounts = getAmountsOut(amountIn, path);
        if (amounts[amounts.length - 1] < amountOutMin) revert InsufficientOutput();
    }

    function _maximumInput(uint256 amountOut, uint256 amountInMax, address[] calldata path)
        private
        view
        returns (uint256[] memory amounts)
    {
        amounts = getAmountsIn(amountOut, path);
        if (amounts[0] > amountInMax) revert ExcessiveInput();
    }

    function _fundTokenSwap(uint256 amountIn, address[] calldata path) private {
        IERC20(path[0]).safeTransferFrom(msg.sender, address(_pairFor(path[0], path[1])), amountIn);
    }

    function _swapToEther(uint256[] memory amounts, address[] calldata path, address to) private {
        if (to == address(0)) revert ZeroAddress();
        _fundTokenSwap(amounts[0], path);
        _swap(amounts, path, address(this));
        _unwrapTo(to, amounts[amounts.length - 1]);
    }

    function _checkRoute(address[] calldata path) private pure {
        if (path.length < 2) revert InvalidPath();
        for (uint256 i = 0; i < path.length - 1; ++i) {
            address a = path[i];
            address b = path[i + 1];
            // Every hop must trade between two different tokens.
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (a == b) revert InvalidPath();
            for (uint256 j = 0; j < i; ++j) {
                if ((path[j] == a && path[j + 1] == b) || (path[j] == b && path[j + 1] == a)) {
                    // Each pool's reserves are read once for the quote.
                    // forge-lint: disable-next-line(require-revert-in-loop)
                    revert InvalidPath();
                }
            }
        }
    }

    function _checkEtherPath(address[] calldata path, bool isInput) private view {
        if (path.length < 2 || path[isInput ? 0 : path.length - 1] != address(weth)) revert InvalidPath();
    }

    function _wrapTo(address to, uint256 amount) private {
        weth.deposit{value: amount}();
        IERC20(address(weth)).safeTransfer(to, amount);
    }

    function _unwrapTo(address to, uint256 amount) private {
        weth.withdraw(amount);
        // Pay the recipient only the ETH redeemed for this transaction.
        // forge-lint: disable-next-line(arbitrary-send-eth)
        Address.sendValue(payable(to), amount);
    }

    function _refundEther(uint256 amountUsed) private {
        uint256 refund = msg.value - amountUsed;
        if (refund != 0) Address.sendValue(payable(msg.sender), refund);
    }
}
