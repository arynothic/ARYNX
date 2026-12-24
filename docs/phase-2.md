# Phase 2 · V2 factory and pair

Commit `f2e6a6f` added the [factory](../packages/contracts/src/core/ArynXFactory.sol), [pair](../packages/contracts/src/core/ArynXPair.sol), and [LP share token](../packages/contracts/src/core/ArynXERC20.sol).

The factory sorts two token addresses and uses CREATE2 to deploy one pool for that combination. Either order resolves to the same pool. The pair holds both assets, issues shares to liquidity providers, and enforces the constant-product invariant with a 0.30% swap fee. Its cumulative prices let a reader compute a time-weighted average across two observations. [AMM math](amm-math.md) explains the pool arithmetic.

From the repository root, run:

```bash
(cd packages/contracts && forge fmt --root . --check && forge test --root . --match-path 'test/unit/*' && forge build --root .)
```

**Gate result.** All 20 unit tests passed, and the build emitted zero warnings. The tests cover deterministic creation, duplicate and invalid pairs, fee governance, initial and proportional shares, swap math, skim and sync, timestamp rollover, and a legacy ERC-20 that returns no transfer value.
