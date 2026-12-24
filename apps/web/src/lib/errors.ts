import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";

export function transactionError(error: unknown): string {
  if (error instanceof BaseError) {
    const cause = error.walk(
      (item) => item instanceof UserRejectedRequestError || item instanceof ContractFunctionRevertedError,
    );

    if (cause instanceof UserRejectedRequestError) return "You declined the request in your wallet.";
    if (cause instanceof ContractFunctionRevertedError) {
      switch (cause.data?.errorName) {
        case "ClaimOnCooldown":
          return "The cooldown is still active. Wait for the next available claim.";
        case "UnsupportedToken":
          return "This token is unavailable from the faucet.";
        case "UnsupportedChain":
          return "Switch to the configured test network to continue.";
        case "Expired":
          return "The deadline passed. Retry with a fresh quote.";
        case "AmountBounds":
        case "InsufficientOutput":
        case "ExcessiveInput":
        case "InsufficientAmountA":
        case "InsufficientAmountB":
          return "The pool price changed beyond your slippage limit. Refresh the quote and try again.";
        case "ZeroLiquidity":
        case "InsufficientLiquidityMinted":
        case "InsufficientLiquidityBurned":
          return "The liquidity amount is too small. Increase the amount and try again.";
        case "PairNotFound":
        case "InsufficientReserves":
          return "A pool on this route has insufficient liquidity.";
        case "InvalidRange":
          return "Select distinct tick boundaries that match the pool spacing.";
        case "NotInitialized":
          return "Initialize the pool price before adding liquidity or swapping.";
        case "PoolExists":
        case "PairExists":
          return "This token pair already has a pool.";
      }
    }
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : "The wallet request failed.";
}
