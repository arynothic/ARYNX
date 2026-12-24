"use client";

import { CLPositionManagerAbi } from "@arynx/shared/abis";
import { displayAmount } from "@arynx/shared/amounts";
import { getAmountsForLiquidity, tickToPrice, sqrtRatioAtTick } from "@arynx/shared/math/cl";
import { calculateMinimumReceived } from "@arynx/shared/math/v2";
import type { IndexedPosition } from "@arynx/shared/schemas/api";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { maxUint256 } from "viem";
import { usePublicClient, useWriteContract } from "wagmi";
import { CLDeposit } from "@/components/cl-liquidity";
import { walletPreferences } from "@/components/liquidity";
import { TransactionStatus } from "@/components/trading-controls";
import { formatUsd } from "@/hooks/indexer";
import type { CLMarketPool } from "@/hooks/market";
import { useTransaction } from "@/hooks/transaction";
import { chain, clManagerAddress } from "@/lib/config";

export function CLPosition({ entry, pool, id }: { entry: IndexedPosition; pool: CLMarketPool; id: bigint }) {
  const [percentage, setPercentage] = useState(50);
  const tx = useTransaction();
  const client = usePublicClient({ chainId: chain.id });
  const { writeContractAsync } = useWriteContract();
  const live = useQuery({
    queryKey: ["cl-position", chain.id, clManagerAddress, id.toString()],
    enabled: Boolean(client && clManagerAddress),
    refetchInterval: 6_000,
    queryFn: async () => {
      if (!client || !clManagerAddress) throw new Error("Configure the CL position manager.");
      const [position, owner] = await Promise.all([
        client.readContract({ address: clManagerAddress, abi: CLPositionManagerAbi, functionName: "position", args: [id] }),
        client.readContract({ address: clManagerAddress, abi: CLPositionManagerAbi, functionName: "ownerOf", args: [id] }),
      ]);
      return { position, owner };
    },
  });
  const account = tx.address;
  const data = live.data?.position;
  if (!data) return <p className="empty-state" role="status">{live.isError ? `Position #${id} is unavailable.` : `Reading position #${id}…`}</p>;
  if (account?.toLowerCase() !== live.data?.owner.toLowerCase()) return null;
  const [{ lower, upper }, details] = data;
  const { token0, token1, tick, sqrtPrice } = pool;
  const removed = details.liquidity * BigInt(percentage) / 100n;
  const low = sqrtRatioAtTick(lower);
  const high = sqrtRatioAtTick(upper);
  const [balance0, balance1] = getAmountsForLiquidity(sqrtPrice, low, high, details.liquidity);
  const [out0, out1] = getAmountsForLiquidity(sqrtPrice, low, high, removed);
  const ready = tx.ready && !tx.busy && Boolean(account && clManagerAddress && client);
  const inRange = lower <= tick && tick < upper;
  const amounts = (amount0: bigint, amount1: bigint) =>
    `${displayAmount(amount0, token0.decimals)} ${token0.symbol} + ${displayAmount(amount1, token1.decimals)} ${token1.symbol}`;

  function decrease() {
    if (!client || !account || !clManagerAddress || !ready || !removed) return;
    const manager = clManagerAddress;
    void tx.send(async () => {
      const { slippage, minutes } = walletPreferences();
      const deadline = (await client.getBlock()).timestamp + minutes * 60n;
      return writeContractAsync({
        account, address: manager, abi: CLPositionManagerAbi, functionName: "decreaseLiquidity", chainId: chain.id,
        args: [id, removed, calculateMinimumReceived(out0, slippage), calculateMinimumReceived(out1, slippage), deadline],
      });
    });
  }

  function collect() {
    if (!account || !clManagerAddress || !ready) return;
    const manager = clManagerAddress;
    void tx.send(() => writeContractAsync({
      account, address: manager, abi: CLPositionManagerAbi, functionName: "collectFees", chainId: chain.id,
      args: [id, account, maxUint256, maxUint256],
    }));
  }

  return <article className="position-card">
    <div className="section-head"><h2><Link href={`/pools/${pool.address}`}>{token0.symbol} / {token1.symbol} · #{id.toString()}</Link></h2>
      <span className={inRange ? "engine-pill" : "engine-pill warning-text"}>{!details.liquidity ? "Closed range" : inRange ? "In range" : "Out of range"}</span></div>
    <dl className="metric-list">
      <div><dt>Price range ({token1.symbol} per {token0.symbol})</dt><dd>
        {displayAmount(tickToPrice(lower, token0.decimals, token1.decimals), 18, 8)} to {displayAmount(tickToPrice(upper, token0.decimals, token1.decimals), 18, 8)}
      </dd></div>
      <div><dt>Current underlying</dt><dd>{amounts(balance0, balance1)}</dd></div>
      <div><dt>Indexed deposit value</dt><dd>{formatUsd(entry.entryUsd)}</dd></div>
      <div><dt>Current testnet value</dt><dd>{formatUsd(entry.currentUsd)}</dd></div>
      <div><dt>Value versus holding</dt><dd>{entry.valueChangeVsHold === null ? "—" : `${displayAmount(BigInt(entry.valueChangeVsHold) * 100n, 18, 3)}%`}</dd></div>
      <div><dt>Collectible fees and removed principal</dt><dd>{amounts(details.tokensOwed0, details.tokensOwed1)}</dd></div>
      <div><dt>Collected</dt><dd>{amounts(BigInt(entry.collectedFee0 ?? 0), BigInt(entry.collectedFee1 ?? 0))}</dd></div>
    </dl>
    <div className="position-actions">
      <Link className="button button-secondary" href={`/calculator?position=${id}`}>Simulate position</Link>
      <button type="button" className="button button-primary" disabled={!ready || (!details.tokensOwed0 && !details.tokensOwed1)}
        onClick={collect}>Collect fees and principal</button>
      <details>
        <summary className="button button-secondary">Remove liquidity</summary>
        <div className="withdraw-controls">
          <label className="filter-field">Remove {percentage}% <input type="range" min="0" max="100" value={percentage}
            onChange={(event) => setPercentage(Number(event.target.value))} /></label>
          <div className="preset-row">{[25, 50, 75, 100].map((value) => <button key={value} type="button" className="button button-secondary"
            aria-pressed={percentage === value} onClick={() => setPercentage(value)}>{value}%</button>)}</div>
          <p className="muted font-mono">{amounts(out0, out1)}</p>
          <button type="button" className="button button-primary" disabled={!ready || !removed}
            onClick={decrease}>Decrease liquidity</button>
        </div>
      </details>
    </div>
    <TransactionStatus state={tx.state} />
    <details className="route-details">
      <summary>Increase liquidity</summary>
      <CLDeposit pool={pool} position={{ id, lower, upper }} />
    </details>
  </article>;
}
