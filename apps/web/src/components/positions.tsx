"use client";

import Link from "next/link";
import { ArynXRouterAbi } from "@arynx/shared/abis";
import { displayAmount } from "@arynx/shared/amounts";
import { positionsResponse } from "@arynx/shared/schemas/api";
import type { IndexedPosition } from "@arynx/shared/schemas/api";
import { calculateMinimumReceived, estimateUnderlyingFromLp, pendingProtocolShares } from "@arynx/shared/math/v2";
import { useState } from "react";
import { erc20Abi } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { CLPosition } from "@/components/cl-position";
import { MarketState, TransactionStatus } from "@/components/trading-controls";
import { walletPreferences } from "@/components/liquidity";
import { useCLMarket, useMarket, useWalletToken } from "@/hooks/market";
import type { Pool } from "@/hooks/market";
import { useTransaction } from "@/hooks/transaction";
import { formatUsd, useIndexed } from "@/hooks/indexer";
import { chain, factoryAddress, routerAddress } from "@/lib/config";

function PositionRow({ pool, feeOn, analytics }: { pool: Pool; feeOn: boolean; analytics?: IndexedPosition }) {
  const position = useWalletToken(pool.address);
  const tx = useTransaction();
  const client = usePublicClient({ chainId: chain.id });
  const { writeContractAsync } = useWriteContract();
  const [percentage, setPercentage] = useState(50);
  const shares = position.data?.balance ?? 0n;
  const pendingFee = feeOn ? pendingProtocolShares(pool.supply, pool.reserve0, pool.reserve1, pool.kLast) : 0n;
  const supply = pool.supply + pendingFee;
  const [balance0, balance1] = estimateUnderlyingFromLp(shares, pool.reserve0, pool.reserve1, supply);
  const removeShares = shares * BigInt(percentage) / 100n;
  const [amount0, amount1] = estimateUnderlyingFromLp(removeShares, pool.reserve0, pool.reserve1, supply);
  const needsApproval = (position.data?.allowance ?? 0n) < removeShares;
  const canRemove = tx.ready && removeShares > 0n && amount0 > 0n && amount1 > 0n;

  if (position.isPending) return <p className="muted" role="status">Reading {pool.token0.symbol} / {pool.token1.symbol} shares…</p>;
  if (position.isError) return <p className="error-message" role="alert">Could not read shares for {pool.token0.symbol} / {pool.token1.symbol}.</p>;
  if (shares === 0n) return null;

  function remove() {
    if (!tx.address || !routerAddress || !client || !canRemove) return;
    const account = tx.address;
    const router = routerAddress;
    if (needsApproval) {
      void tx.send(() => writeContractAsync({
        account, address: pool.address, abi: erc20Abi, functionName: "approve",
        args: [router, removeShares], chainId: chain.id,
      }));
      return;
    }
    void tx.send(async () => {
      const { slippage, minutes } = walletPreferences();
      const block = await client.getBlock();
      return writeContractAsync({
        account, address: router, abi: ArynXRouterAbi, functionName: "removeLiquidity", chainId: chain.id,
        args: [pool.token0.address, pool.token1.address, removeShares,
          calculateMinimumReceived(amount0, slippage), calculateMinimumReceived(amount1, slippage),
          account, block.timestamp + minutes * 60n],
      });
    });
  }

  return (
    <article className="position-card">
      <div className="section-head"><h2><Link href={`/pools/${pool.address}`}>{pool.token0.symbol} / {pool.token1.symbol}</Link></h2>
        <span className="engine-pill">Full range</span></div>
      <dl className="metric-list">
        <div><dt>LP shares</dt><dd>{displayAmount(shares, 18, 9)}</dd></div>
        <div><dt>Estimated underlying</dt><dd>{displayAmount(balance0, pool.token0.decimals)} {pool.token0.symbol}
          {" + "}{displayAmount(balance1, pool.token1.decimals)} {pool.token1.symbol}</dd></div>
        {analytics && <>
          <div><dt>Indexed deposit value</dt><dd>{formatUsd(analytics.entryUsd)}</dd></div>
          <div><dt>Current testnet value</dt><dd>{formatUsd(analytics.currentUsd)}</dd></div>
          <div><dt>Value versus holding</dt><dd>{analytics.valueChangeVsHold === null ? "—" :
            `${displayAmount(BigInt(analytics.valueChangeVsHold) * 100n, 18, 3)}%`}</dd></div>
          <div><dt>Estimated earned fees</dt><dd>{displayAmount(BigInt(analytics.earnedFee0), pool.token0.decimals, 8)} {pool.token0.symbol}
            {" + "}{displayAmount(BigInt(analytics.earnedFee1), pool.token1.decimals, 8)} {pool.token1.symbol}</dd></div>
        </>}
      </dl>
      <div className="position-actions">
        <Link className="button button-secondary" href={`/add?from=${pool.token0.address}&to=${pool.token1.address}`}>Add liquidity</Link>
        <details>
          <summary className="button button-secondary">Remove liquidity</summary>
          <div className="withdraw-controls">
            <label className="row-between">Remove <strong className="font-mono">{percentage}%</strong>
              <input type="range" min="0" max="100" value={percentage} aria-label="Liquidity percentage"
                onChange={(event) => setPercentage(Number(event.target.value))} />
            </label>
            <div className="preset-row">{[25, 50, 75, 100].map((preset) => (
              <button type="button" key={preset} className="button button-secondary" aria-pressed={percentage === preset}
                onClick={() => setPercentage(preset)}>{preset}%</button>
            ))}</div>
            <p className="muted font-mono">{displayAmount(amount0, pool.token0.decimals)} {pool.token0.symbol}
              {" + "}{displayAmount(amount1, pool.token1.decimals)} {pool.token1.symbol}</p>
            <button className="button button-primary" type="button" disabled={!canRemove || tx.busy} onClick={remove}>
              {!tx.ready ? tx.walletLabel : needsApproval ? "Approve LP shares" : "Confirm withdrawal"}
            </button>
          </div>
        </details>
      </div>
      <TransactionStatus state={tx.state} />
    </article>
  );
}

export function Positions() {
  const market = useMarket();
  const cl = useCLMarket();
  const { address } = useAccount();
  const indexed = useIndexed(`/api/positions/${address}`, positionsResponse, Boolean(address));
  if (!factoryAddress || !routerAddress || market.isPending || market.isError) {
    return <MarketState configured={Boolean(factoryAddress && routerAddress)} loading={market.isPending} error={market.isError} />;
  }
  if (!address) return <p className="empty-state">Connect your wallet to see your liquidity positions.</p>;
  return (
    <div className="position-list" key={address}>
      {market.data?.pools.map((pool) => <PositionRow key={pool.address} pool={pool} feeOn={market.data?.feeOn ?? false}
        analytics={indexed.data?.find((position) => position.poolAddress === pool.address.toLowerCase())} />)}
      {indexed.data?.flatMap((position) => {
        if (position.engine !== "cl" || position.tokenId === null) return [];
        const pool = cl.data?.pools.find((item) => item.address.toLowerCase() === position.poolAddress.toLowerCase());
        if (!pool) return [];
        return [<CLPosition key={position.tokenId} entry={position} pool={pool} id={BigInt(position.tokenId)} />];
      })}
      <p className="empty-state no-positions">You have no liquidity positions. <Link href="/add">Add liquidity</Link></p>
    </div>
  );
}
