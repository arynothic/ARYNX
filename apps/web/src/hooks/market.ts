"use client";

import { ArynXFactoryAbi, ArynXPairAbi, CLFactoryAbi, CLPoolAbi, TestFaucetAbi } from "@arynx/shared/abis";
import { getAmountOut } from "@arynx/shared/math/v2";
import type { HopReserves } from "@arynx/shared/math/v2";
import { useQuery } from "@tanstack/react-query";
import { erc20Abi, zeroAddress } from "viem";
import type { Address } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { chain, clFactoryAddress, factoryAddress, faucetAddress, routerAddress } from "@/lib/config";

type Client = NonNullable<ReturnType<typeof usePublicClient>>;

export interface Asset {
  address: Address;
  symbol: string;
  decimals: number;
}

export interface Pool {
  address: Address;
  token0: Asset;
  token1: Asset;
  reserve0: bigint;
  reserve1: bigint;
  supply: bigint;
  kLast: bigint;
}

export interface Market {
  blockNumber: bigint;
  pools: Pool[];
  assets: Asset[];
  feeOn: boolean;
  unreadablePools: number;
}

export interface Route {
  path: Address[];
  reserves: HopReserves[];
  amountOut: bigint;
}

export async function readAsset(client: Client, address: Address): Promise<Asset> {
  const [symbol, decimals] = await Promise.all([
    client.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
  ]);
  return { address, symbol, decimals };
}

async function readMarket(client: Client, factory: Address): Promise<Market> {
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const [pairCount, feeTo, faucetAssets] = await Promise.all([
    client.readContract({ address: factory, abi: ArynXFactoryAbi, functionName: "allPairsLength", blockNumber }),
    client.readContract({ address: factory, abi: ArynXFactoryAbi, functionName: "feeTo", blockNumber }),
    faucetAddress ? client.readContract({
      address: faucetAddress, abi: TestFaucetAbi, functionName: "assets", blockNumber,
    }) : Promise.resolve([]),
  ]);

  const assets = new Map<Address, Promise<Asset>>();
  function asset(address: Address) {
    const known = assets.get(address);
    if (known) return known;
    const loading = readAsset(client, address);
    assets.set(address, loading);
    return loading;
  }

  await Promise.allSettled(faucetAssets.map(asset));
  async function readPool(index: bigint): Promise<Pool> {
    const address = await client.readContract({
      address: factory, abi: ArynXFactoryAbi, functionName: "allPairs", args: [index], blockNumber,
    });
    const [token0, token1, reserves, supply, kLast] = await Promise.all([
      client.readContract({ address, abi: ArynXPairAbi, functionName: "token0", blockNumber }),
      client.readContract({ address, abi: ArynXPairAbi, functionName: "token1", blockNumber }),
      client.readContract({ address, abi: ArynXPairAbi, functionName: "getReserves", blockNumber }),
      client.readContract({ address, abi: ArynXPairAbi, functionName: "totalSupply", blockNumber }),
      client.readContract({ address, abi: ArynXPairAbi, functionName: "kLast", blockNumber }),
    ]);
    const [asset0, asset1] = await Promise.all([asset(token0), asset(token1)]);
    return { address, token0: asset0, token1: asset1, reserve0: reserves[0], reserve1: reserves[1], supply, kLast };
  }

  const pools: Pool[] = [];
  let unreadablePools = 0;
  for (let start = 0n; start < pairCount; start += 12n) {
    const indices: bigint[] = [];
    for (let index = start; index < pairCount && index < start + 12n; index++) indices.push(index);
    for (const result of await Promise.allSettled(indices.map(readPool))) {
      if (result.status === "fulfilled") pools.push(result.value);
      else unreadablePools++;
    }
  }
  const readableAssets = (await Promise.allSettled(assets.values())).flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : []);
  return { blockNumber, pools, assets: readableAssets, feeOn: feeTo !== zeroAddress, unreadablePools };
}

export function useMarket() {
  const client = usePublicClient({ chainId: chain.id });
  return useQuery({
    queryKey: ["market", chain.id, factoryAddress],
    enabled: Boolean(client && factoryAddress),
    refetchInterval: 6_000,
    staleTime: 4_000,
    queryFn: () => {
      if (!client || !factoryAddress) throw new Error("Configure a deployed factory.");
      return readMarket(client, factoryAddress);
    },
  });
}

export function useWalletToken(address?: Address, spender = routerAddress) {
  const { address: account } = useAccount();
  const client = usePublicClient({ chainId: chain.id });
  return useQuery({
    queryKey: ["wallet-token", chain.id, account, address, spender],
    enabled: Boolean(client && account && address),
    staleTime: 3_000,
    refetchInterval: 8_000,
    queryFn: async () => {
      if (!client || !account || !address) throw new Error("Connect a wallet and choose an asset.");
      const [balance, allowance] = await Promise.all([
        client.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
        spender ? client.readContract({
          address, abi: erc20Abi, functionName: "allowance", args: [account, spender],
        }) : Promise.resolve(0n),
      ]);
      return { balance, allowance };
    },
  });
}

export function findPool(pools: Pool[], tokenA?: Address, tokenB?: Address) {
  return pools.find(({ token0, token1 }) =>
    (token0.address === tokenA && token1.address === tokenB) ||
    (token1.address === tokenA && token0.address === tokenB));
}

export function bestRoute(pools: Pool[], tokenIn: Address, tokenOut: Address, amountIn: bigint): Route | undefined {
  if (tokenIn === tokenOut || amountIn === 0n) return;
  const adjacency = new Map<Address, { next: Address; reserves: HopReserves }[]>();
  for (const { token0, token1, reserve0, reserve1 } of pools) {
    if (reserve0 === 0n || reserve1 === 0n) continue;
    adjacency.set(token0.address, [...(adjacency.get(token0.address) ?? []), {
      next: token1.address, reserves: [reserve0, reserve1],
    }]);
    adjacency.set(token1.address, [...(adjacency.get(token1.address) ?? []), {
      next: token0.address, reserves: [reserve1, reserve0],
    }]);
  }

  let best: Route | undefined;
  function search(path: Address[], reserves: HopReserves[], current: Address, amount: bigint) {
    if (reserves.length === 3) return;
    for (const edge of adjacency.get(current) ?? []) {
      if (path.includes(edge.next)) continue;
      const amountOut = getAmountOut(amount, ...edge.reserves);
      if (amountOut === 0n) continue;
      const nextPath = [...path, edge.next];
      const nextReserves = [...reserves, edge.reserves];
      if (edge.next === tokenOut) {
        if (!best || amountOut > best.amountOut) best = { path: nextPath, reserves: nextReserves, amountOut };
      } else {
        search(nextPath, nextReserves, edge.next, amountOut);
      }
    }
  }
  search([tokenIn], [], tokenIn, amountIn);
  return best;
}

export interface CLMarketPool extends Pick<Pool, "address" | "token0" | "token1" | "reserve0" | "reserve1"> {
  fee: number;
  spacing: number;
  sqrtPrice: bigint;
  tick: number;
  liquidity: bigint;
}

async function readCLPools(client: Client, factory: Address) {
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const count = await client.readContract({ address: factory, abi: CLFactoryAbi, functionName: "allPoolsLength", blockNumber });
  const poolList: CLMarketPool[] = [];
  let unreadablePools = 0;
  const metadata = new Map<Address, Promise<Asset>>();
  function asset(address: Address) {
    const known = metadata.get(address);
    if (known) return known;
    const pending = readAsset(client, address);
    metadata.set(address, pending);
    return pending;
  }

  async function read(index: bigint): Promise<CLMarketPool> {
    const address = await client.readContract({
      address: factory, abi: CLFactoryAbi, functionName: "allPools", args: [index], blockNumber,
    });
    const [first, second, fee, spacing, slot, liquidity] = await Promise.all([
      client.readContract({ address, abi: CLPoolAbi, functionName: "token0", blockNumber }),
      client.readContract({ address, abi: CLPoolAbi, functionName: "token1", blockNumber }),
      client.readContract({ address, abi: CLPoolAbi, functionName: "fee", blockNumber }),
      client.readContract({ address, abi: CLPoolAbi, functionName: "tickSpacing", blockNumber }),
      client.readContract({ address, abi: CLPoolAbi, functionName: "slot0", blockNumber }),
      client.readContract({ address, abi: CLPoolAbi, functionName: "liquidity", blockNumber }),
    ]);
    const [token0, token1, reserve0, reserve1] = await Promise.all([
      asset(first), asset(second),
      client.readContract({ address: first, abi: erc20Abi, functionName: "balanceOf", args: [address], blockNumber }),
      client.readContract({ address: second, abi: erc20Abi, functionName: "balanceOf", args: [address], blockNumber }),
    ]);
    return { address, token0, token1, reserve0, reserve1, fee, spacing, sqrtPrice: slot[0], tick: slot[1], liquidity };
  }

  for (let start = 0n; start < count; start += 8n) {
    const indices: bigint[] = [];
    for (let index = start; index < count && index < start + 8n; index++) indices.push(index);
    for (const result of await Promise.allSettled(indices.map(read))) {
      if (result.status === "fulfilled") poolList.push(result.value);
      else unreadablePools++;
    }
  }
  return { pools: poolList, blockNumber, unreadablePools };
}

export function useCLMarket() {
  const client = usePublicClient({ chainId: chain.id });
  return useQuery({
    queryKey: ["cl-market", chain.id, clFactoryAddress],
    enabled: Boolean(client && clFactoryAddress),
    refetchInterval: 6_000,
    staleTime: 4_000,
    queryFn: () => {
      if (!client || !clFactoryAddress) throw new Error("Configure a CL factory.");
      return readCLPools(client, clFactoryAddress);
    },
  });
}
