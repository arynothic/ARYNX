# Phase 3 · Router and swaps

Commit `e7a96a7` added the [router](../packages/contracts/src/periphery/ArynXRouter.sol) and [quote library](../packages/contracts/src/core/ArynXLibrary.sol).

The router quotes and executes a path across registered pools. Exact-input swaps enforce a minimum output. Exact-output swaps enforce a maximum input. Each route checks the user's deadline and settles every hop in one transaction. Native ETH uses the wrapped ETH contract at the start or end of the route. Liquidity deposits can create a new pair or use the existing reserve ratio.

From the repository root, run:

```bash
(cd packages/contracts && forge fmt --root . --check && forge build --root . && forge test --root .)
pnpm contracts:sync
pnpm typecheck
```

**Gate result.** All 31 Foundry tests passed. The two multi-hop fuzz tests each ran 512 cases using 6-, 8-, and 18-decimal assets. The generated ABI exports passed TypeScript checking. The deployment script broadcast the factory and router to local Anvil, and the factory returned the deployer's address as its fee setter.
