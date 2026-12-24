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
      }
    }
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : "The wallet request failed.";
}
