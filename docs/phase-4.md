# Phase 4 · Liquidity accounting and invariants

Commit `6f1fd37` added the [liquidity lifecycle test](../packages/contracts/test/unit/V2LiquidityLifecycle.t.sol) and [stateful invariant suite](../packages/contracts/test/invariant/V2LiquidityInvariant.t.sol).

The lifecycle test follows a deposit through trading fees, the optional protocol fee, and full withdrawal. The stateful suite mixes swaps, deposits, withdrawals, and share transfers across two providers. It checks that swaps preserve the reserve product, token balances cover published reserves, and the tracked LP balances account for the full supply. After each sequence it consolidates the remaining circulating shares and withdraws the corresponding assets.

From the repository root, run:

```bash
(cd packages/contracts && forge test --root . && forge snapshot --root . --fuzz-seed 0x4152594e58)
```

**Gate result.** All 33 Foundry tests passed. The stateful suite completed 256 runs of 128 calls, for 32,768 calls with zero reverts. The generated [gas snapshot](../packages/contracts/.gas-snapshot) records the test and fuzz measurements.
