import type { Address } from "viem";
import type { ChainId } from "./chains";

export interface Deployment {
  chainId: ChainId;
  faucet: Address;
  weth: Address;
  factory: Address;
  router: Address;
  factoryBlock: bigint;
}
