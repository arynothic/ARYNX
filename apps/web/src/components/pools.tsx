"use client";

import { ArynXFactoryAbi } from "@arynx/shared/abis";
import { poolsResponse, poolResponse } from "@arynx/shared/schemas/api";
import { sqrtPriceX96ToPrice } from "@arynx/shared/math/cl";
import { displayAmount } from "@arynx/shared/amounts";
import Link from "next/link";
import { useRef, useState } from "react";
import type { Address } from "viem";
import { useWriteContract } from "wagmi";
import { MarketState, TransactionStatus } from "@/components/trading-controls";
import { findPool, useCLMarket, useMarket } from "@/hooks/market";
import type { Asset } from "@/hooks/market";
import { useTransaction } from "@/hooks/transaction";
import { chain, clFactoryAddress, factoryAddress, indexerUrl } from "@/lib/config";
import { PoolPriceChart } from "@/components/index-charts";
import { formatUsd, useIndexed } from "@/hooks/indexer";
import { History } from "@/components/history";
import { TickDepth } from "@/components/tick-depth";

function CreatePool({ assets }: { assets: Asset[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [addressA, setAddressA] = useState("");
  const [addressB, setAddressB] = useState("");
  const tx = useTransaction();
  const market = useMarket();
  const { writeContractAsync } = useWriteContract();
  const tokenA = assets.find((asset) => asset.address === addressA) ?? assets[0];
  const tokenB = assets.find((asset) => asset.address === addressB) ?? assets.find((asset) => asset.address !== tokenA?.address);
  const existing = findPool(market.data?.pools ?? [], tokenA?.address, tokenB?.address);

  function create() {
    if (!tx.address || !factoryAddress || !tokenA || !tokenB) return;
    const account = tx.address;
    const address = factoryAddress;
    void tx.send(() => writeContractAsync({
      account, address, abi: ArynXFactoryAbi, functionName: "createPair", args: [tokenA.address, tokenB.address],
      chainId: chain.id,
    }));
  }

  return <>
    <button className="button button-secondary" type="button" onClick={() => dialog.current?.showModal()}>Create pool</button>
    <dialog ref={dialog} className="token-dialog" aria-label="Create pool">
      <div className="dialog-title"><h2>Create pool</h2>
        <button type="button" className="button button-secondary" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <label className="filter-field">First token<select value={tokenA?.address ?? ""} onChange={(event) => setAddressA(event.target.value)}>
        {assets.map((asset) => <option key={asset.address} value={asset.address}>{asset.symbol}</option>)}
      </select></label>
      <label className="filter-field">Second token<select value={tokenB?.address ?? ""} onChange={(event) => setAddressB(event.target.value)}>
        {assets.map((asset) => <option key={asset.address} value={asset.address}>{asset.symbol}</option>)}
      </select></label>
      {existing && <p className="muted">This pool exists. <Link href={`/pools/${existing.address}`}>Open pool</Link></p>}
      <button type="button" className="button button-primary" disabled={!tx.ready || tx.busy || Boolean(existing) ||
        !tokenA || !tokenB || tokenA.address === tokenB.address} onClick={create}>{tx.ready ? "Create V2 pool" : tx.walletLabel}</button>
      <TransactionStatus state={tx.state} />
    </dialog>
  </>;
}

export function PoolList() {
  const market = useMarket();
  const cl = useCLMarket();
  const [engine, setEngine] = useState("all");
  const [fee, setFee] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("tvl");
  const indexed = useIndexed("/api/pools?limit=100", poolsResponse);
  const analytics = new Map(indexed.data?.items.map((pool) => [pool.address.toLowerCase(), pool]));
  function metric(address: string) {
    const row = analytics.get(address.toLowerCase());
    return sort === "volume" ? row?.volume24hUsd : sort === "fees" ? row?.fees24hUsd : sort === "apr" ? row?.apr24h : row?.tvlUsd;
  }
  if (!factoryAddress || market.isPending || market.isError) {
    return <MarketState configured={Boolean(factoryAddress)} loading={market.isPending} error={market.isError} />;
  }
  const needle = search.trim().toLowerCase();
  const pools = [
    ...(market.data?.pools.map((pool) => ({ ...pool, engine: "v2", fee: 3_000 })) ?? []),
    ...(cl.data?.pools.map((pool) => ({ ...pool, engine: "cl" })) ?? []),
  ].filter((pool) => (engine === "all" || pool.engine === engine) && (!fee || pool.fee === Number(fee)) &&
    `${pool.token0.symbol} ${pool.token1.symbol} ${pool.address}`.toLowerCase().includes(needle));
  if (indexerUrl) pools.sort((a, b) => {
    const left = BigInt(metric(a.address) ?? -1);
    const right = BigInt(metric(b.address) ?? -1);
    return right > left ? 1 : right < left ? -1 : a.address.localeCompare(b.address);
  });

  return (
    <>
      {market.data?.unreadablePools || cl.data?.unreadablePools || cl.isError ? <p className="warning-text" role="status">
        Some pools could not be read from the chain.
      </p> : null}
      <div className="pool-toolbar">
        <input className="control-input" aria-label="Search pools" placeholder="Search token or pool address"
          value={search} onChange={(event) => setSearch(event.target.value)} />
        <div className="toolbar-actions">
          {clFactoryAddress && <>
            <label className="filter-field">Engine <select value={engine} onChange={(event) => setEngine(event.target.value)}>
              <option value="all">All</option><option value="v2">V2</option><option value="cl">Concentrated</option>
            </select></label>
            <label className="filter-field">Fee tier <select value={fee} onChange={(event) => setFee(event.target.value)}>
              <option value="">All fees</option><option value="500">0.05%</option><option value="3000">0.30%</option><option value="10000">1.00%</option>
            </select></label>
          </>}
          {indexerUrl && <label className="filter-field">Sort by <select value={sort}
          onChange={(event) => setSort(event.target.value)}>
          <option value="tvl">TVL</option><option value="volume">24h volume</option>
          <option value="fees">24h fees</option><option value="apr">24h APR</option>
        </select></label>}{engine === "cl" ? <Link className="button button-secondary" href="/add?engine=cl">Create CL pool</Link> :
          <CreatePool assets={market.data?.assets ?? []} />}
          <Link className="button button-primary" href="/add">Add liquidity</Link>
        </div>
      </div>
      <div className="asset-panel table-scroll">
        <table>
          <thead><tr><th scope="col">Pool</th><th scope="col">Reserve 1</th><th scope="col">Reserve 2</th>
            <th scope="col">Engine</th><th scope="col">Swap fee</th>{indexerUrl && <>
              <th scope="col">TVL</th><th scope="col">24h volume</th><th scope="col">24h fees</th><th scope="col">APR</th>
            </>}<th scope="col">Actions</th></tr></thead>
          <tbody>{pools.map((pool) => (
            <tr key={pool.address}>
              <th scope="row"><Link className="pool-name" href={`/pools/${pool.address}`}>{pool.token0.symbol} / {pool.token1.symbol}</Link></th>
              <td className="font-mono">{displayAmount(pool.reserve0, pool.token0.decimals)} {pool.token0.symbol}</td>
              <td className="font-mono">{displayAmount(pool.reserve1, pool.token1.decimals)} {pool.token1.symbol}</td>
              <td>{pool.engine === "cl" ? "CL" : "V2"}</td>
              <td className="font-mono">{displayAmount(BigInt(pool.fee), 4)}%</td>
              {indexerUrl && <>
                <td className="font-mono">{formatUsd(analytics.get(pool.address.toLowerCase())?.tvlUsd)}</td>
                <td className="font-mono">{formatUsd(analytics.get(pool.address.toLowerCase())?.volume24hUsd)}</td>
                <td className="font-mono">{formatUsd(analytics.get(pool.address.toLowerCase())?.fees24hUsd)}</td>
                <td className="font-mono">{percent(analytics.get(pool.address.toLowerCase())?.apr24h)}</td>
              </>}
              <td><Link href={`/swap?from=${pool.token0.address}&to=${pool.token1.address}`}>Swap</Link></td>
            </tr>
          ))}</tbody>
        </table>
        {pools.length === 0 && <p className="empty-state">{needle ? "No pools match this search." : "No pools have been created."}</p>}
      </div>
    </>
  );
}

function percent(value?: string | null) {
  return value == null ? "—" : `${displayAmount(BigInt(value) * 100n, 18, 2)}%`;
}

export function PoolDetail({ address }: { address: Address }) {
  const market = useMarket();
  const cl = useCLMarket();
  const indexed = useIndexed(`/api/pools/${address}`, poolResponse);
  if (!factoryAddress || market.isPending || market.isError) {
    return <MarketState configured={Boolean(factoryAddress)} loading={market.isPending} error={market.isError} />;
  }
  const concentrated = cl.data?.pools.find((entry) => entry.address.toLowerCase() === address.toLowerCase());
  const pool = concentrated ?? market.data?.pools.find((entry) => entry.address.toLowerCase() === address.toLowerCase());
  if (!pool) return <p className="empty-state">{clFactoryAddress && cl.isPending ? "Reading pool state…" : "Pool unavailable."}</p>;
  const { token0, token1, reserve0, reserve1 } = pool;
  const [from, to] = [token0.address, token1.address];
  return (
    <section aria-labelledby="pool-heading">
      <div className="page-intro row-between">
        <div><h1 id="pool-heading">{token0.symbol} / {token1.symbol}</h1><p className="font-mono address-line">{pool.address}</p></div>
        <div className="toolbar-actions">
          <Link className="button button-secondary" href={`/swap?from=${from}&to=${to}`}>Swap pair</Link>
          <Link className="button button-primary" href={concentrated ? `/add?engine=cl&pool=${pool.address}` : `/add?engine=v2&from=${from}&to=${to}`}>Add liquidity</Link>
        </div>
      </div>
      <div className="execution-card pool-overview">
        <h2>Pool reserves</h2>
        <dl className="metric-list">
          <div><dt>{token0.symbol}</dt><dd>{displayAmount(reserve0, token0.decimals)}</dd></div>
          <div><dt>{token1.symbol}</dt><dd>{displayAmount(reserve1, token1.decimals)}</dd></div>
          <div><dt>Engine</dt><dd>{concentrated ? "Concentrated liquidity" : "V2"}</dd></div>
          <div><dt>Swap fee</dt><dd>{displayAmount(BigInt(concentrated?.fee ?? 3_000), 4)}%</dd></div>
          {indexerUrl && <>
            <div><dt>Value locked</dt><dd>{formatUsd(indexed.data?.tvlUsd)}</dd></div>
            <div><dt>24h volume</dt><dd>{formatUsd(indexed.data?.volume24hUsd)}</dd></div>
            <div><dt>24h fees</dt><dd>{formatUsd(indexed.data?.fees24hUsd)}</dd></div>
            <div><dt>24h annualized fee yield</dt><dd>{percent(indexed.data?.apr24h)}</dd></div>
          </>}
          {(concentrated ? concentrated.sqrtPrice > 0n : reserve0 > 0n) && <div><dt>{token1.symbol} per {token0.symbol}</dt>
            <dd>{concentrated ? displayAmount(sqrtPriceX96ToPrice(concentrated.sqrtPrice, token0.decimals, token1.decimals), 18, 8) :
              displayAmount(reserve1 * 10n ** BigInt(token0.decimals) / reserve0, token1.decimals)}</dd></div>}
        </dl>
      </div>
      {concentrated && <TickDepth address={pool.address} currentTick={concentrated.tick} />}
      <PoolPriceChart address={pool.address} symbol0={token0.symbol} symbol1={token1.symbol} />
      <section className="history-panel" aria-label="Pool activity"><h2>Recent activity</h2><History pool={address} /></section>
    </section>
  );
}
