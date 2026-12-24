// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {CLFactory} from "./CLFactory.sol";
import {CLPool} from "./CLPool.sol";

/// @dev A distinct pool owner for each NFT so fee checkpoints remain independent.
contract CLPositionVault {
    error OnlyManager();
    CLPool private immutable _pool;
    address private immutable _manager;
    int24 private immutable _lower;
    int24 private immutable _upper;

    constructor(CLPool pool, int24 lower, int24 upper) {
        _pool = pool;
        _lower = lower;
        _upper = upper;
        _manager = msg.sender;
    }

    modifier onlyManager() {
        if (msg.sender != _manager) revert OnlyManager();
        _;
    }

    function burn(uint128 liquidity) external onlyManager returns (uint256 amount0, uint256 amount1) {
        return _pool.burn(_lower, _upper, liquidity);
    }

    function collect(address to, uint256 max0, uint256 max1)
        external
        onlyManager
        returns (uint256 amount0, uint256 amount1)
    {
        return _pool.collect(to, _lower, _upper, max0, max1);
    }
}

contract CLPositionManager is ERC721, ReentrancyGuard {
    using SafeERC20 for IERC20;

    error ZeroAddress();
    error UnknownPool();
    error Expired();
    error AmountBounds();
    error ZeroLiquidity();

    event PositionMinted(
        uint256 indexed tokenId,
        address indexed owner,
        address indexed pool,
        address vault,
        int24 lower,
        int24 upper,
        uint128 liquidity,
        uint256 amount0,
        uint256 amount1
    );
    event LiquidityIncreased(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
    event LiquidityDecreased(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
    event FeesCollected(uint256 indexed tokenId, address indexed recipient, uint256 amount0, uint256 amount1);

    struct Range {
        CLPool pool;
        CLPositionVault vault;
        int24 lower;
        int24 upper;
    }

    struct Deposit {
        uint256 max0;
        uint256 max1;
        uint256 min0;
        uint256 min1;
    }

    CLFactory public immutable factory;
    uint256 public nextTokenId = 1;
    mapping(uint256 tokenId => Range) private _ranges;

    constructor(CLFactory factory_) ERC721("ArynX Concentrated Position", "ARYNX-CL") {
        if (address(factory_) == address(0)) revert ZeroAddress();
        factory = factory_;
    }

    modifier ensure(uint256 deadline) {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > deadline) revert Expired();
        _;
    }

    function position(uint256 tokenId) external view returns (Range memory range, CLPool.Position memory details) {
        _requireOwned(tokenId);
        range = _ranges[tokenId];
        details = range.pool.position(address(range.vault), range.lower, range.upper);
    }

    function mintPosition(CLPool pool, int24 lower, int24 upper, Deposit calldata limits, address to, uint256 deadline)
        external
        nonReentrant
        ensure(deadline)
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)
    {
        if (factory.getPool(pool.token0(), pool.token1(), pool.fee()) != address(pool)) {
            revert UnknownPool();
        }
        Range memory range = Range(pool, new CLPositionVault(pool, lower, upper), lower, upper);
        (liquidity, amount0, amount1) = _increase(range, limits);
        tokenId = nextTokenId++;
        _ranges[tokenId] = range;
        // The manager stays locked while settling and recording NFT changes.
        // forge-lint: disable-next-line(reentrancy-events)
        emit PositionMinted(tokenId, to, address(pool), address(range.vault), lower, upper, liquidity, amount0, amount1);
        _safeMint(to, tokenId);
    }

    function increaseLiquidity(uint256 tokenId, Deposit calldata limits, uint256 deadline)
        external
        nonReentrant
        ensure(deadline)
        returns (uint128 liquidity, uint256 amount0, uint256 amount1)
    {
        _checkAuthorized(_requireOwned(tokenId), msg.sender, tokenId);
        (liquidity, amount0, amount1) = _increase(_ranges[tokenId], limits);
        // forge-lint: disable-next-line(reentrancy-events)
        emit LiquidityIncreased(tokenId, liquidity, amount0, amount1);
    }

    function decreaseLiquidity(uint256 tokenId, uint128 liquidity, uint256 min0, uint256 min1, uint256 deadline)
        external
        nonReentrant
        ensure(deadline)
        returns (uint256 amount0, uint256 amount1)
    {
        _checkAuthorized(_requireOwned(tokenId), msg.sender, tokenId);
        (amount0, amount1) = _ranges[tokenId].vault.burn(liquidity);
        if (amount0 < min0 || amount1 < min1) revert AmountBounds();
        // forge-lint: disable-next-line(reentrancy-events)
        emit LiquidityDecreased(tokenId, liquidity, amount0, amount1);
    }

    function collectFees(uint256 tokenId, address recipient, uint256 max0, uint256 max1)
        external
        nonReentrant
        returns (uint256 amount0, uint256 amount1)
    {
        _checkAuthorized(_requireOwned(tokenId), msg.sender, tokenId);
        (amount0, amount1) = _ranges[tokenId].vault.collect(recipient, max0, max1);
        // forge-lint: disable-next-line(reentrancy-events)
        emit FeesCollected(tokenId, recipient, amount0, amount1);
    }

    function _increase(Range memory range, Deposit calldata limits)
        private
        returns (uint128 liquidity, uint256 amount0, uint256 amount1)
    {
        CLPool pool = range.pool;
        liquidity = pool.quoteLiquidity(range.lower, range.upper, limits.max0, limits.max1);
        if (liquidity == 0) revert ZeroLiquidity();
        (amount0, amount1) = pool.quoteAmounts(range.lower, range.upper, liquidity, true);
        if (amount0 > limits.max0 || amount1 > limits.max1 || amount0 < limits.min0 || amount1 < limits.min1) {
            revert AmountBounds();
        }
        _prepare(IERC20(pool.token0()), address(pool), amount0);
        _prepare(IERC20(pool.token1()), address(pool), amount1);
        (uint256 paid0, uint256 paid1) = pool.mint(address(range.vault), range.lower, range.upper, liquidity);
        if (paid0 != amount0 || paid1 != amount1) revert AmountBounds();
    }

    function _prepare(IERC20 asset, address pool, uint256 amount) private {
        if (amount == 0) return;
        uint256 beforeBalance = asset.balanceOf(address(this));
        asset.safeTransferFrom(msg.sender, address(this), amount);
        if (asset.balanceOf(address(this)) < beforeBalance + amount) revert AmountBounds();
        asset.forceApprove(pool, amount);
    }
}
