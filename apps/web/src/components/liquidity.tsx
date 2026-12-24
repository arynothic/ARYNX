"use client";

import { ArynXRouterAbi } from "@arynx/shared/abis";
import { displayAmount, parseTokenAmount } from "@arynx/shared/amounts";
import { BPS, calculateMinimumReceived, estimateLpTokensOut, pendingProtocolShares, quote } from "@arynx/shared/math/v2";
import { CLAddLiquidity } from "@/components/cl-liquidity";
import { useState } from "react";
import { erc20Abi, formatUnits } from "viem";
import { usePublicClient, useWriteContract } from "wagmi";
import { AmountPanel, MarketState, TokenPicker, TransactionStatus } from "@/components/trading-controls";
import { findPool, useMarket, useWalletToken } from "@/hooks/market";
import type { Asset } from "@/hooks/market";
import { getPreference, setPreference, usePreference } from "@/hooks/preferences";
import { useTransaction } from "@/hooks/transaction";
import { chain, factoryAddress, routerAddress } from "@/lib/config";

export function walletPreferences() {
  const slippage = parseTokenAmount(getPreference("arynx-slippage", "0.5"), 2);
  const deadline = getPreference("arynx-deadline", "10");
  const parsedDeadline = /^\d{1,3}$/.test(deadline) ? BigInt(deadline) : 0n;
  return {
    slippage: slippage !== undefined && slippage <= BPS ? slippage : 50n,
    minutes: parsedDeadline > 0n ? parsedDeadline : 10n,
  };
}

export function AddLiquidity({ first, second, pool, engine }: { first?: string; second?: string; pool?: string; engine?: string }) {
  const preference = usePreference("arynx-liquidity-engine", "v2");
  const [selected, setSelected] = useState(engine);
  const concentrated = (selected ?? preference) === "cl";
  return <>
    <div className="pool-toolbar"><div className="preset-row" aria-label="Liquidity engine">
      {([["v2", "Standard V2"], ["cl", "Concentrated range"]] as const).map(([value, label]) =>
        <button type="button" key={value} className="button button-secondary" aria-pressed={concentrated === (value === "cl")}
          onClick={() => { setSelected(value); setPreference("arynx-liquidity-engine", value); }}>{label}</button>)}
    </div></div>
    {concentrated ? <CLAddLiquidity first={first} second={second} initialPool={pool} /> : <V2AddLiquidity first={first} second={second} />}
  </>;
}

function V2AddLiquidity({ first, second }: { first?: string; second?: string }) {
  const market = useMarket();
  const tx = useTransaction();
  const client = usePublicClient({ chainId: chain.id });
  const { writeContractAsync } = useWriteContract();
  const [firstAddress, setFirstAddress] = useState(first);
  const [secondAddress, setSecondAddress] = useState(second);
  const [imported, setImported] = useState<Asset[]>([]);
  const [inputA, setInputA] = useState("");
  const [inputB, setInputB] = useState("");

  const assets = [...(market.data?.assets ?? []), ...imported];
  const assetA = assets.find((asset) => asset.address.toLowerCase() === firstAddress?.toLowerCase()) ??
    assets.find((asset) => asset.symbol === "tUSDC") ?? assets[0];
  const assetB = assets.find((asset) => asset.address.toLowerCase() === secondAddress?.toLowerCase()) ??
    assets.find((asset) => asset.symbol === "tWETH" && asset.address !== assetA?.address) ??
    assets.find((asset) => asset.address !== assetA?.address);
  const walletA = useWalletToken(assetA?.address);
  const walletB = useWalletToken(assetB?.address);
  const pool = findPool(market.data?.pools ?? [], assetA?.address, assetB?.address);
  const [reserveA, reserveB] = pool && assetA?.address === pool.token0.address
    ? [pool.reserve0, pool.reserve1] : [pool?.reserve1 ?? 0n, pool?.reserve0 ?? 0n];
  const hasRatio = reserveA > 0n && reserveB > 0n;
  const amountA = assetA ? parseTokenAmount(inputA, assetA.decimals) : undefined;
  const amountB = assetB
    ? (hasRatio ? amountA !== undefined ? quote(amountA, reserveA, reserveB) : undefined
      : parseTokenAmount(inputB, assetB.decimals))
    : undefined;
  const supply = (pool?.supply ?? 0n) + (pool && market.data?.feeOn
    ? pendingProtocolShares(pool.supply, pool.reserve0, pool.reserve1, pool.kLast)
    : 0n);
  const lpOut = estimateLpTokensOut(amountA ?? 0n, amountB ?? 0n, reserveA, reserveB, supply);
  const share = lpOut > 0n ? lpOut * BPS / (supply + lpOut + (supply === 0n ? 1_000n : 0n)) : 0n;
  const balanceA = walletA.data?.balance;
  const balanceB = walletB.data?.balance;
  const allowA = walletA.data?.allowance;
  const allowB = walletB.data?.allowance;
  const insufficient = (amountA !== undefined && balanceA !== undefined && amountA > balanceA) ||
    (amountB !== undefined && balanceB !== undefined && amountB > balanceB);
  const approvalAsset = allowA !== undefined && amountA !== undefined && allowA < amountA ? assetA :
    allowB !== undefined && amountB !== undefined && allowB < amountB ? assetB : undefined;
  const approvalAmount = approvalAsset === assetA ? amountA : amountB;
  const canAdd = Boolean(tx.ready && assetA && assetB && assetA.address !== assetB.address &&
    amountA && amountB && lpOut && walletA.data && walletB.data && !insufficient);

  function choose(asset: Asset, side: "first" | "second") {
    if (!assets.some((entry) => entry.address === asset.address)) setImported([...imported, asset]);
    if (side === "first") setFirstAddress(asset.address);
    else setSecondAddress(asset.address);
    setInputA("");
    setInputB("");
  }

  function submit() {
    if (!canAdd || !tx.address || !assetA || !assetB || !amountA || !amountB || !routerAddress || !client) return;
    const account = tx.address;
    const router = routerAddress;
    if (approvalAsset && approvalAmount) {
      void tx.send(() => writeContractAsync({
        account, address: approvalAsset.address, abi: erc20Abi, functionName: "approve", args: [router, approvalAmount],
        chainId: chain.id,
      }));
      return;
    }
    void tx.send(async () => {
      const { slippage, minutes } = walletPreferences();
      const block = await client.getBlock();
      return writeContractAsync({
        account, address: router, abi: ArynXRouterAbi, functionName: "addLiquidity", chainId: chain.id,
        args: [assetA.address, assetB.address, amountA, amountB, calculateMinimumReceived(amountA, slippage),
          calculateMinimumReceived(amountB, slippage), account, block.timestamp + minutes * 60n],
      });
    });
  }

  if (!factoryAddress || !routerAddress || market.isPending || market.isError) {
    return <MarketState configured={Boolean(factoryAddress && routerAddress)} loading={market.isPending} error={market.isError} />;
  }
  return (
    <div className="terminal-layout">
      <section className="trade-card" aria-label="Deposit form">
        <div className="section-head"><h2>Deposit</h2><span className="engine-pill">V2 full range</span></div>
        <AmountPanel label="First asset" asset={assetA} balance={balanceA}>
          <input className="amount-input font-mono" aria-label="First deposit amount" inputMode="decimal" placeholder="0.00"
            value={inputA} maxLength={78} onChange={(event) => setInputA(event.target.value)} />
          <TokenPicker label="First deposit token" selected={assetA} assets={assets} onChange={(asset) => choose(asset, "first")} />
        </AmountPanel>
        <AmountPanel label="Second asset" asset={assetB} balance={balanceB}>
          <input className="amount-input font-mono" aria-label="Second deposit amount" inputMode="decimal" placeholder="0.00"
            value={hasRatio && assetB ? (amountB === undefined ? "" : formatUnits(amountB, assetB.decimals)) : inputB}
            readOnly={hasRatio} maxLength={78} onChange={(event) => setInputB(event.target.value)} />
          <TokenPicker label="Second deposit token" selected={assetB} assets={assets} onChange={(asset) => choose(asset, "second")} />
        </AmountPanel>
        {(!pool || pool.supply === 0n) && assetA && assetB &&
          <p className="warning-text">The first deposit sets the pool price. Review the ratio before depositing.</p>}
        {inputA && amountA === undefined && <p className="error-message">Enter a valid amount for the first token.</p>}
        <button className="button button-primary trade-submit" type="button" disabled={!canAdd || tx.busy} onClick={submit}>
          {tx.busy ? "Transaction in progress…" : !tx.ready ? tx.walletLabel : insufficient ? "Insufficient balance" :
            approvalAsset ? `Approve ${approvalAsset.symbol}` : "Add liquidity"}
        </button>
        <TransactionStatus state={tx.state} />
      </section>
      <aside className="execution-card" aria-label="Deposit preview">
        <div className="section-head"><h2>Deposit preview</h2></div>
        <dl className="metric-list">
          <div><dt>LP shares</dt><dd>{displayAmount(lpOut, 18, 9)}</dd></div>
          <div><dt>Share of pool</dt><dd>{formatUnits(share, 2)}%</dd></div>
          <div><dt>Deposit ratio</dt><dd>{hasRatio ? "Current pool ratio" : "Set by this deposit"}</dd></div>
        </dl>
      </aside>
    </div>
  );
}
