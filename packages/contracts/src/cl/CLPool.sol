// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {FullMath} from "./FullMath.sol";
import {LiquidityAmounts} from "./LiquidityAmounts.sol";
import {SqrtPriceMath} from "./SqrtPriceMath.sol";
import {TickBitmap} from "./TickBitmap.sol";
import {TickMath} from "./TickMath.sol";

contract CLPool {
    using SafeERC20 for IERC20;
    using TickBitmap for mapping(int16 => uint256);

    error InvalidPool();
    error Locked();
    error NotInitialized();
    error AlreadyInitialized();
    error InvalidRange();
    error InvalidPriceLimit();
    error InvalidAmount();
    error TickLiquidityLimit();
    error InvalidRecipient();
    error InsufficientPayment();
    error InsufficientOutput();

    event Initialize(uint160 sqrtPriceX96, int24 tick);
    event Mint(
        address indexed sender,
        address indexed owner,
        int24 lower,
        int24 upper,
        uint128 liquidity,
        uint256 amount0,
        uint256 amount1
    );
    event Burn(address indexed owner, int24 lower, int24 upper, uint128 liquidity, uint256 amount0, uint256 amount1);
    event Collect(
        address indexed owner, address indexed to, int24 lower, int24 upper, uint256 amount0, uint256 amount1
    );
    event Swap(
        address indexed sender,
        address indexed to,
        int256 amount0,
        int256 amount1,
        uint160 sqrtPriceX96,
        uint128 liquidity,
        int24 tick,
        uint256 feeAmount
    );

    struct Slot {
        uint160 sqrtPriceX96;
        int24 tick;
        bool unlocked;
    }

    struct Tick {
        uint128 liquidityGross;
        int128 liquidityNet;
        uint256 feeGrowthOutside0X128;
        uint256 feeGrowthOutside1X128;
        bool initialized;
    }

    struct Position {
        uint128 liquidity;
        uint256 feeGrowthInside0LastX128;
        uint256 feeGrowthInside1LastX128;
        uint256 tokensOwed0;
        uint256 tokensOwed1;
    }

    struct SwapState {
        uint160 price;
        int24 tick;
        uint128 active;
        uint256 remaining;
        uint256 output;
        uint256 feeGrowth;
        uint256 feePaid;
    }

    uint256 private constant Q128 = 1 << 128;
    uint256 private constant FEE_DENOMINATOR = 1_000_000;

    address public immutable factory;
    address public immutable token0;
    address public immutable token1;
    uint24 public immutable fee;
    int24 public immutable tickSpacing;
    uint128 public immutable maxLiquidityPerTick;

    Slot public slot0;
    uint128 public liquidity;
    uint256 public feeGrowthGlobal0X128;
    uint256 public feeGrowthGlobal1X128;
    mapping(int24 tick => Tick) public ticks;
    mapping(int16 word => uint256) public tickBitmap;
    mapping(bytes32 key => Position) public positions;

    constructor(address token0_, address token1_, uint24 fee_, int24 spacing_) {
        if (
            token0_ == address(0) || token1_ == address(0) || token0_ >= token1_ || spacing_ <= 0
                || fee_ >= FEE_DENOMINATOR
        ) {
            revert InvalidPool();
        }
        factory = msg.sender;
        token0 = token0_;
        token1 = token1_;
        fee = fee_;
        tickSpacing = spacing_;
        uint256 tickCount = SafeCast.toUint256(TickMath.MAX_TICK / spacing_ - TickMath.MIN_TICK / spacing_) + 1;
        maxLiquidityPerTick = SafeCast.toUint128(type(uint128).max / tickCount);
        slot0.unlocked = true;
    }

    modifier lock() {
        if (!slot0.unlocked) revert Locked();
        slot0.unlocked = false;
        _;
        slot0.unlocked = true;
    }

    function initialize(uint160 price) external lock {
        if (slot0.sqrtPriceX96 != 0) revert AlreadyInitialized();
        if (price <= TickMath.MIN_SQRT_RATIO || price >= TickMath.MAX_SQRT_RATIO) revert InvalidPriceLimit();
        slot0.sqrtPriceX96 = price;
        slot0.tick = TickMath.getTickAtSqrtRatio(price);
        emit Initialize(price, slot0.tick);
    }

    function positionKey(address owner, int24 lower, int24 upper) public pure returns (bytes32) {
        return keccak256(abi.encode(owner, lower, upper));
    }

    function position(address owner, int24 lower, int24 upper) external view returns (Position memory details) {
        details = positions[positionKey(owner, lower, upper)];
        if (details.liquidity != 0) {
            (uint256 inside0, uint256 inside1) = feeGrowthInside(lower, upper);
            (uint256 new0, uint256 new1) = _accrued(details, inside0, inside1);
            details.tokensOwed0 += new0;
            details.tokensOwed1 += new1;
            details.feeGrowthInside0LastX128 = inside0;
            details.feeGrowthInside1LastX128 = inside1;
        }
    }

    function feeGrowthInside(int24 lower, int24 upper) public view returns (uint256 inside0, uint256 inside1) {
        Tick storage low = ticks[lower];
        Tick storage high = ticks[upper];
        int24 current = slot0.tick;
        // Fee counters and differences use modulo 2^256.
        unchecked {
            uint256 below0 =
                current >= lower ? low.feeGrowthOutside0X128 : feeGrowthGlobal0X128 - low.feeGrowthOutside0X128;
            uint256 below1 =
                current >= lower ? low.feeGrowthOutside1X128 : feeGrowthGlobal1X128 - low.feeGrowthOutside1X128;
            uint256 above0 =
                current < upper ? high.feeGrowthOutside0X128 : feeGrowthGlobal0X128 - high.feeGrowthOutside0X128;
            uint256 above1 =
                current < upper ? high.feeGrowthOutside1X128 : feeGrowthGlobal1X128 - high.feeGrowthOutside1X128;
            inside0 = feeGrowthGlobal0X128 - below0 - above0;
            inside1 = feeGrowthGlobal1X128 - below1 - above1;
        }
    }

    function quoteLiquidity(int24 lower, int24 upper, uint256 amount0, uint256 amount1) public view returns (uint128) {
        (uint160 low, uint160 high) = _range(lower, upper);
        return LiquidityAmounts.getLiquidityForAmounts(slot0.sqrtPriceX96, low, high, amount0, amount1);
    }

    function quoteAmounts(int24 lower, int24 upper, uint128 amount, bool roundUp)
        public
        view
        returns (uint256, uint256)
    {
        (uint160 low, uint160 high) = _range(lower, upper);
        return LiquidityAmounts.getAmountsForLiquidity(slot0.sqrtPriceX96, low, high, amount, roundUp);
    }

    function mint(address owner, int24 lower, int24 upper, uint128 amount)
        external
        lock
        returns (uint256 amount0, uint256 amount1)
    {
        if (owner == address(0)) revert InvalidRecipient();
        if (amount == 0) revert InvalidAmount();
        (amount0, amount1) = quoteAmounts(lower, upper, amount, true);
        _modify(owner, lower, upper, SafeCast.toInt128(SafeCast.toInt256(amount)));
        _pay(token0, amount0);
        _pay(token1, amount1);
        emit Mint(msg.sender, owner, lower, upper, amount, amount0, amount1);
    }

    function burn(int24 lower, int24 upper, uint128 amount) external lock returns (uint256 amount0, uint256 amount1) {
        if (amount == 0) revert InvalidAmount();
        (amount0, amount1) = quoteAmounts(lower, upper, amount, false);
        Position storage entry = _modify(msg.sender, lower, upper, -SafeCast.toInt128(SafeCast.toInt256(amount)));
        entry.tokensOwed0 += amount0;
        entry.tokensOwed1 += amount1;
        emit Burn(msg.sender, lower, upper, amount, amount0, amount1);
    }

    function collect(address to, int24 lower, int24 upper, uint256 desired0, uint256 desired1)
        external
        lock
        returns (uint256 amount0, uint256 amount1)
    {
        _recipient(to);
        Position storage entry = positions[positionKey(msg.sender, lower, upper)];
        if (entry.liquidity != 0) _checkpoint(entry, lower, upper);
        amount0 = Math.min(desired0, entry.tokensOwed0);
        amount1 = Math.min(desired1, entry.tokensOwed1);
        entry.tokensOwed0 -= amount0;
        entry.tokensOwed1 -= amount1;
        if (amount0 != 0) IERC20(token0).safeTransfer(to, amount0);
        if (amount1 != 0) IERC20(token1).safeTransfer(to, amount1);
        emit Collect(msg.sender, to, lower, upper, amount0, amount1);
    }

    function quoteSwap(bool zeroForOne, uint256 amountIn, uint160 priceLimit)
        external
        view
        returns (uint256 amountUsed, uint256 amountOut, uint256 feePaid, uint160 priceAfter)
    {
        SwapState memory state = _start(zeroForOne, amountIn, priceLimit);
        while (state.remaining != 0 && state.price != priceLimit) _step(state, zeroForOne, priceLimit);
        return (amountIn - state.remaining, state.output, state.feePaid, state.price);
    }

    function swap(bool zeroForOne, uint256 amountIn, uint160 priceLimit, uint256 minOut, address to, uint256 deadline)
        external
        lock
        returns (uint256 amountUsed, uint256 amountOut)
    {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > deadline) revert InvalidAmount();
        _recipient(to);
        SwapState memory state = _start(zeroForOne, amountIn, priceLimit);
        while (state.remaining != 0 && state.price != priceLimit) {
            (int24 boundary, bool crossed) = _step(state, zeroForOne, priceLimit);
            if (zeroForOne) feeGrowthGlobal0X128 = state.feeGrowth;
            else feeGrowthGlobal1X128 = state.feeGrowth;
            if (crossed) _cross(boundary);
        }

        amountUsed = amountIn - state.remaining;
        amountOut = state.output;
        if (amountOut == 0 || amountOut < minOut) revert InsufficientOutput();
        slot0.sqrtPriceX96 = state.price;
        slot0.tick = state.tick;
        liquidity = state.active;
        _pay(zeroForOne ? token0 : token1, amountUsed);
        IERC20(zeroForOne ? token1 : token0).safeTransfer(to, amountOut);
        _emitSwap(state, zeroForOne, amountUsed, to);
    }

    function _emitSwap(SwapState memory state, bool zeroForOne, uint256 used, address to) private {
        int256 positive = SafeCast.toInt256(used);
        int256 negative = -SafeCast.toInt256(state.output);
        emit Swap(
            msg.sender,
            to,
            zeroForOne ? positive : negative,
            zeroForOne ? negative : positive,
            state.price,
            state.active,
            state.tick,
            state.feePaid
        );
    }

    function _start(bool zeroForOne, uint256 amountIn, uint160 limit) private view returns (SwapState memory) {
        Slot memory slot = slot0;
        if (slot.sqrtPriceX96 == 0) revert NotInitialized();
        if (amountIn == 0 || amountIn > type(uint128).max) revert InvalidAmount();
        if (zeroForOne
                ? limit >= slot.sqrtPriceX96 || limit <= TickMath.MIN_SQRT_RATIO
                : limit <= slot.sqrtPriceX96 || limit >= TickMath.MAX_SQRT_RATIO) revert InvalidPriceLimit();
        return SwapState(
            slot.sqrtPriceX96,
            slot.tick,
            liquidity,
            amountIn,
            0,
            zeroForOne ? feeGrowthGlobal0X128 : feeGrowthGlobal1X128,
            0
        );
    }

    function _step(SwapState memory state, bool zeroForOne, uint160 limit)
        private
        view
        returns (int24 boundary, bool crossed)
    {
        bool initialized;
        (boundary, initialized) = tickBitmap.nextWithinWord(state.tick, tickSpacing, zeroForOne);
        if (boundary < TickMath.MIN_TICK) boundary = TickMath.MIN_TICK;
        if (boundary > TickMath.MAX_TICK) boundary = TickMath.MAX_TICK;
        uint160 nextPrice = TickMath.getSqrtRatioAtTick(boundary);
        uint160 target = (zeroForOne ? nextPrice < limit : nextPrice > limit) ? limit : nextPrice;
        uint160 previous = state.price;

        if (state.active == 0) state.price = target;
        else _consume(state, target, zeroForOne);

        if (state.price == nextPrice) {
            if (initialized) {
                int128 net = ticks[boundary].liquidityNet;
                state.active = _applyDelta(state.active, zeroForOne ? -net : net);
                crossed = true;
            }
            state.tick = zeroForOne ? boundary - 1 : boundary;
        } else if (state.price != previous) {
            state.tick = TickMath.getTickAtSqrtRatio(state.price);
        }
    }

    function _consume(SwapState memory state, uint160 target, bool zeroForOne) private view {
        uint160 start = state.price;
        uint128 active = state.active;
        uint256 feeComplement = FEE_DENOMINATOR - fee;
        uint256 available = FullMath.mulDiv(state.remaining, feeComplement, FEE_DENOMINATOR);
        uint256 toTarget = zeroForOne
            ? SqrtPriceMath.amount0(target, start, active, true)
            : SqrtPriceMath.amount1(start, target, active, true);
        uint256 net;
        uint256 charged;
        if (available >= toTarget) {
            state.price = target;
            net = toTarget;
            charged = FullMath.mulDivRoundingUp(net, fee, feeComplement);
        } else {
            state.price = SqrtPriceMath.priceAfterInput(start, active, available, zeroForOne);
            net = zeroForOne
                ? SqrtPriceMath.amount0(state.price, start, active, true)
                : SqrtPriceMath.amount1(start, state.price, active, true);
            charged = state.remaining - net;
        }
        state.output += zeroForOne
            ? SqrtPriceMath.amount1(state.price, start, active, false)
            : SqrtPriceMath.amount0(start, state.price, active, false);
        state.remaining -= net + charged;
        state.feePaid += charged;
        unchecked {
            state.feeGrowth += FullMath.mulDiv(charged, Q128, active);
        }
    }

    function _modify(address owner, int24 lower, int24 upper, int128 delta) private returns (Position storage entry) {
        entry = positions[positionKey(owner, lower, upper)];
        if (delta > 0) {
            _editTick(lower, delta, true);
            _editTick(upper, delta, false);
        }

        _checkpoint(entry, lower, upper);
        entry.liquidity = _applyDelta(entry.liquidity, delta);
        if (delta < 0) {
            _editTick(lower, delta, true);
            _editTick(upper, delta, false);
        }
        if (slot0.tick >= lower && slot0.tick < upper) liquidity = _applyDelta(liquidity, delta);
    }

    function _checkpoint(Position storage entry, int24 lower, int24 upper) private {
        (uint256 inside0, uint256 inside1) = feeGrowthInside(lower, upper);
        (uint256 increase0, uint256 increase1) = _accrued(entry, inside0, inside1);
        entry.tokensOwed0 += increase0;
        entry.tokensOwed1 += increase1;
        entry.feeGrowthInside0LastX128 = inside0;
        entry.feeGrowthInside1LastX128 = inside1;
    }

    function _accrued(Position memory entry, uint256 inside0, uint256 inside1) private pure returns (uint256, uint256) {
        if (entry.liquidity == 0) return (0, 0);
        unchecked {
            return (
                FullMath.mulDiv(entry.liquidity, inside0 - entry.feeGrowthInside0LastX128, Q128),
                FullMath.mulDiv(entry.liquidity, inside1 - entry.feeGrowthInside1LastX128, Q128)
            );
        }
    }

    function _editTick(int24 boundary, int128 delta, bool lower) private {
        Tick storage tick = ticks[boundary];
        uint128 next = _applyDelta(tick.liquidityGross, delta);
        if (next > maxLiquidityPerTick) revert TickLiquidityLimit();

        if (!tick.initialized) {
            if (boundary <= slot0.tick) {
                tick.feeGrowthOutside0X128 = feeGrowthGlobal0X128;
                tick.feeGrowthOutside1X128 = feeGrowthGlobal1X128;
            }
            tick.initialized = true;
            tickBitmap.flip(boundary, tickSpacing);
        }

        tick.liquidityGross = next;
        tick.liquidityNet += lower ? delta : -delta;
        if (next == 0) {
            tickBitmap.flip(boundary, tickSpacing);
            delete ticks[boundary];
        }
    }

    function _cross(int24 boundary) private {
        Tick storage tick = ticks[boundary];
        unchecked {
            tick.feeGrowthOutside0X128 = feeGrowthGlobal0X128 - tick.feeGrowthOutside0X128;
            tick.feeGrowthOutside1X128 = feeGrowthGlobal1X128 - tick.feeGrowthOutside1X128;
        }
    }

    function _applyDelta(uint128 current, int128 delta) private pure returns (uint128) {
        return SafeCast.toUint128(SafeCast.toUint256(int256(uint256(current)) + delta));
    }

    function _range(int24 lower, int24 upper) private view returns (uint160 low, uint160 high) {
        if (slot0.sqrtPriceX96 == 0) revert NotInitialized();
        if (lower >= upper || lower % tickSpacing != 0 || upper % tickSpacing != 0) revert InvalidRange();
        return (TickMath.getSqrtRatioAtTick(lower), TickMath.getSqrtRatioAtTick(upper));
    }

    function _recipient(address to) private view {
        if (to == address(0) || to == address(this) || to == token0 || to == token1) revert InvalidRecipient();
    }

    function _pay(address token, uint256 amount) private {
        if (amount == 0) return;
        IERC20 asset = IERC20(token);
        uint256 beforeBalance = asset.balanceOf(address(this));
        asset.safeTransferFrom(msg.sender, address(this), amount);
        if (asset.balanceOf(address(this)) < beforeBalance + amount) revert InsufficientPayment();
    }
}
