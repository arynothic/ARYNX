"use client";

import { CLFactoryAbi, CLPoolAbi, CLPositionManagerAbi } from "@arynx/shared/abis";
import { displayAmount, parseTokenAmount } from "@arynx/shared/amounts";
import {
  capitalEfficiencyMultiplier, getAmountsForLiquidity, getLiquidityForAmounts, MAX_SQRT_RATIO, MAX_TICK,
  MIN_SQRT_RATIO, MIN_TICK, nearestUsableTick, priceToSqrtX96, sqrtPriceX96ToPrice, sqrtRatioAtTick, tickAtSqrtRatio, tickToPrice,
} from "@arynx/shared/math/cl";
import { calculateMinimumReceived } from "@arynx/shared/math/v2";
import { useState } from "react";
import { erc20Abi, formatUnits } from "viem";
import { usePublicClient, useWriteContract } from "wagmi";
import { TickDepth } from "@/components/tick-depth";
import { TransactionStatus } from "@/components/trading-controls";
import { useCLMarket, useMarket, useWalletToken } from "@/hooks/market";
import type { CLMarketPool } from "@/hooks/market";
import { useTransaction } from "@/hooks/transaction";
import { walletPreferences } from "@/components/liquidity";
import { chain, clFactoryAddress, clManagerAddress } from "@/lib/config";

const tiers = [[500, "0.05%"], [3_000, "0.30%"], [10_000, "1.00%"]] as const;

export function CLDeposit({ pool, position }: { pool: CLMarketPool; position?: { id: bigint; lower: number; upper: number } }) {
  const { address, token0, token1, spacing, sqrtPrice, tick } = pool;
  const wallet0 = useWalletToken(token0.address, clManagerAddress);
  const wallet1 = useWalletToken(token1.address, clManagerAddress);
  const tx = useTransaction();
  const client = usePublicClient({ chainId: chain.id });
  const { writeContractAsync } = useWriteContract();
  const [minimumPrice, setMinimumPrice] = useState("");
  const [maximumPrice, setMaximumPrice] = useState("");
  const [initialPrice, setInitialPrice] = useState("");
  const [max0, setMax0] = useState("");
  const [max1, setMax1] = useState("");
  const current = sqrtPriceX96ToPrice(sqrtPrice, token0.decimals, token1.decimals);

  function snap(value: string, fallback: number) {
    if (!value) return fallback;
    const amount = parseTokenAmount(value, 18);
    if (!amount) return;
    const sqrt = priceToSqrtX96(amount, token0.decimals, token1.decimals);
    const bounded = sqrt < MIN_SQRT_RATIO ? MIN_SQRT_RATIO : sqrt > MAX_SQRT_RATIO ? MAX_SQRT_RATIO : sqrt;
    return nearestUsableTick(tickAtSqrtRatio(bounded), spacing);
  }

  function priceAt(tickIndex: number) {
    return formatUnits(tickToPrice(tickIndex, token0.decimals, token1.decimals), 18);
  }

  const lower = position?.lower ?? snap(minimumPrice, nearestUsableTick(MIN_TICK, spacing));
  const upper = position?.upper ?? snap(maximumPrice, nearestUsableTick(MAX_TICK, spacing));
  const ceiling0 = parseTokenAmount(max0 || "0", token0.decimals);
  const ceiling1 = parseTokenAmount(max1 || "0", token1.decimals);
  const validRange = lower !== undefined && upper !== undefined && upper > lower;
  const low = validRange ? sqrtRatioAtTick(lower) : undefined;
  const high = validRange ? sqrtRatioAtTick(upper) : undefined;
  const liquidity = low && high && sqrtPrice && ceiling0 !== undefined && ceiling1 !== undefined
    ? getLiquidityForAmounts(sqrtPrice, low, high, ceiling0, ceiling1) : 0n;
  const [deposit0, deposit1] = low && high && sqrtPrice ? getAmountsForLiquidity(sqrtPrice, low, high, liquidity, true) : [0n, 0n];
  const efficiency = low && high && sqrtPrice ? capitalEfficiencyMultiplier(sqrtPrice, low, high) : 0n;
  const approve0 = Boolean(wallet0.data && deposit0 > wallet0.data.allowance);
  const approve1 = Boolean(wallet1.data && deposit1 > wallet1.data.allowance);
  const insufficient = Boolean((wallet0.data && deposit0 > wallet0.data.balance) || (wallet1.data && deposit1 > wallet1.data.balance));
  const canDeposit = Boolean(tx.ready && clManagerAddress && wallet0.data && wallet1.data && !insufficient && liquidity &&
    liquidity < 1n << 128n && ceiling0 !== undefined && ceiling1 !== undefined && deposit0 <= ceiling0 && deposit1 <= ceiling1);
  const setup = parseTokenAmount(initialPrice, 18);
  const initial = setup ? priceToSqrtX96(setup, token0.decimals, token1.decimals) : 0n;

  function preset(bps: bigint) {
    setMinimumPrice(bps ? formatUnits(current * (10_000n - bps) / 10_000n, 18) : "");
    setMaximumPrice(bps ? formatUnits(current * (10_000n + bps) / 10_000n, 18) : "");
  }

  function deposit() {
    if (!canDeposit || !tx.address || !clManagerAddress || !client || lower === undefined || upper === undefined ||
      ceiling0 === undefined || ceiling1 === undefined) return;
    const account = tx.address;
    const manager = clManagerAddress;
    if (approve0 || approve1) {
      const token = approve0 ? token0 : token1;
      const amount = approve0 ? ceiling0 : ceiling1;
      void tx.send(() => writeContractAsync({ account, address: token.address, abi: erc20Abi,
        functionName: "approve", args: [manager, amount], chainId: chain.id }));
      return;
    }
    void tx.send(async () => {
      const { slippage, minutes } = walletPreferences();
      const deadline = (await client.getBlock()).timestamp + minutes * 60n;
      const limits = { max0: ceiling0, max1: ceiling1, min0: calculateMinimumReceived(deposit0, slippage),
        min1: calculateMinimumReceived(deposit1, slippage) };
      if (position) return writeContractAsync({
        account, address: manager, abi: CLPositionManagerAbi, functionName: "increaseLiquidity", args: [position.id, limits, deadline], chainId: chain.id,
      });
      return writeContractAsync({
        account, address: manager, abi: CLPositionManagerAbi, functionName: "mintPosition",
        args: [address, lower, upper, limits, account, deadline], chainId: chain.id,
      });
    });
  }

  if (!sqrtPrice) return <div className="execution-card">
    <label className="filter-field">Starting price ({token1.symbol} per {token0.symbol}) <input className="control-input"
      value={initialPrice} inputMode="decimal" onChange={(event) => setInitialPrice(event.target.value)} /></label>
    <button type="button" className="button button-primary" disabled={!tx.ready || tx.busy || initial <= MIN_SQRT_RATIO || initial >= MAX_SQRT_RATIO}
      onClick={() => {
        const account = tx.address;
        if (account) void tx.send(() => writeContractAsync({ account, address, abi: CLPoolAbi, functionName: "initialize", args: [initial], chainId: chain.id }));
      }}>{tx.ready ? "Initialize CL pool" : tx.walletLabel}</button>
    <TransactionStatus state={tx.state} />
  </div>;

  return <div className="terminal-layout">
    <section className="trade-card" aria-label="Concentrated deposit">
      <h2>{position ? `Increase position #${position.id}` : `${token0.symbol} / ${token1.symbol} deposit`}</h2>
      <p className="muted font-mono">Current price {displayAmount(current, 18, 8)} {token1.symbol} per {token0.symbol}</p>
      {!position && <>
        <div className="preset-row">{([[0n, "Full range"], [1_000n, "±10%"], [2_500n, "±25%"], [5_000n, "±50%"]] as const).map(([bps, label]) =>
          <button key={label} type="button" className="button button-secondary" onClick={() => preset(bps)}>{label}</button>)}</div>
        <div className="scenario-fields">
          <label className="filter-field">Lower price <input className="control-input font-mono" inputMode="decimal"
            value={minimumPrice} placeholder="Full range" onChange={(event) => setMinimumPrice(event.target.value)} /></label>
          <label className="filter-field">Upper price <input className="control-input font-mono" inputMode="decimal"
            value={maximumPrice} placeholder="Full range" onChange={(event) => setMaximumPrice(event.target.value)} /></label>
        </div>
      </>}
      <div className="scenario-fields">
        <label className="filter-field">{token0.symbol} maximum <input className="control-input font-mono" inputMode="decimal"
          value={max0} onChange={(event) => setMax0(event.target.value)} /></label>
        <label className="filter-field">{token1.symbol} maximum <input className="control-input font-mono" inputMode="decimal"
          value={max1} onChange={(event) => setMax1(event.target.value)} /></label>
      </div>
      {!validRange && <p className="error-message">Choose two different ticks in increasing price order.</p>}
      {validRange && (tick < lower || tick >= upper) && <p className="warning-text">This range uses one token at the current price.</p>}
      <button type="button" className="button button-primary trade-submit" disabled={!canDeposit || tx.busy} onClick={deposit}>
        {!tx.ready ? tx.walletLabel : insufficient ? "Insufficient balance" : approve0 ? `Approve ${token0.symbol}` :
          approve1 ? `Approve ${token1.symbol}` : position ? "Increase liquidity" : "Mint position"}</button>
      <TransactionStatus state={tx.state} />
    </section>
    <aside className="execution-card" aria-label="Concentrated deposit preview">
      <h2>Deposit preview</h2>
      <dl className="metric-list">
        <div><dt>Tick bounds</dt><dd>{validRange ? `${lower} to ${upper}` : "—"}</dd></div>
        <div><dt>Snapped price bounds</dt><dd>{validRange
          ? `${displayAmount(tickToPrice(lower, token0.decimals, token1.decimals), 18, 8)} to ${displayAmount(tickToPrice(upper, token0.decimals, token1.decimals), 18, 8)}` : "—"}</dd></div>
        <div><dt>{token0.symbol}</dt><dd>{displayAmount(deposit0, token0.decimals)}</dd></div>
        <div><dt>{token1.symbol}</dt><dd>{displayAmount(deposit1, token1.decimals)}</dd></div>
        <div><dt>Position liquidity</dt><dd>{displayAmount(liquidity, 0)}</dd></div>
        <div><dt>Capital efficiency</dt><dd>{efficiency > 0n ? `${displayAmount(efficiency, 18, 2)}×` : "—"}</dd></div>
      </dl>
    </aside>
    <TickDepth address={address} currentTick={tick} range={validRange ? [lower, upper] : undefined}
      onTick={position ? undefined : (selected) => setMinimumPrice(priceAt(selected + 1))} />
  </div>;
}

export function CLAddLiquidity({ first, second, initialPool }: { first?: string; second?: string; initialPool?: string }) {
  const market = useMarket();
  const cl = useCLMarket();
  const tx = useTransaction();
  const { writeContractAsync } = useWriteContract();
  const [firstToken, setFirstToken] = useState(first);
  const [secondToken, setSecondToken] = useState(second);
  const [selectedFee, setSelectedFee] = useState<number>();
  const [entry, setEntry] = useState("");
  const assets = [...new Map([...(market.data?.assets ?? []), ...(cl.data?.pools.flatMap(({ token0, token1 }) => [token0, token1]) ?? [])]
    .map((asset) => [asset.address.toLowerCase(), asset])).values()];
  const preselected = cl.data?.pools.find((pool) => pool.address.toLowerCase() === initialPool?.toLowerCase());
  const a = assets.find((asset) => asset.address.toLowerCase() === (firstToken ?? preselected?.token0.address)?.toLowerCase()) ??
    assets.find((asset) => asset.symbol === "tWETH") ?? assets[0];
  const b = assets.find((asset) => asset.address.toLowerCase() === (secondToken ?? preselected?.token1.address)?.toLowerCase()) ??
    assets.find((asset) => asset.symbol === "tUSDC" && asset.address !== a?.address) ?? assets.find((asset) => asset.address !== a?.address);
  const tier = selectedFee ?? preselected?.fee ?? 3_000;
  const [token0, token1] = a && b && a.address.toLowerCase() > b.address.toLowerCase() ? [b, a] : [a, b];
  const pool = cl.data?.pools.find((item) => item.token0.address === token0?.address && item.token1.address === token1?.address && item.fee === tier);
  const price = parseTokenAmount(entry, 18);
  const sqrtPrice = price && token0 && token1 ? priceToSqrtX96(price, token0.decimals, token1.decimals) : 0n;
  const canCreate = Boolean(tx.ready && token0 && token1 && token0.address !== token1.address &&
    sqrtPrice > MIN_SQRT_RATIO && sqrtPrice < MAX_SQRT_RATIO);

  function create() {
    const account = tx.address;
    if (!account || !token0 || !token1 || !clFactoryAddress || !canCreate) return;
    const factory = clFactoryAddress;
    void tx.send(() => writeContractAsync({
      account, address: factory, abi: CLFactoryAbi, functionName: "createAndInitializePool",
      args: [token0.address, token1.address, tier, sqrtPrice], chainId: chain.id,
    }));
  }

  if (!clFactoryAddress || !clManagerAddress) return <p className="empty-state">Configure the CL factory and position manager.</p>;
  if (cl.isPending || cl.isError) return <p className="empty-state">{cl.isError ? "CL pools are unavailable." : "Reading CL pools…"}</p>;
  return <>
    <div className="pool-toolbar">
      <label className="filter-field">First token <select value={a?.address ?? ""} onChange={(event) => setFirstToken(event.target.value)}>
        {assets.map((asset) => <option key={asset.address} value={asset.address}>{asset.symbol}</option>)}</select></label>
      <label className="filter-field">Second token <select value={b?.address ?? ""} onChange={(event) => setSecondToken(event.target.value)}>
        {assets.map((asset) => <option key={asset.address} value={asset.address}>{asset.symbol}</option>)}</select></label>
      <label className="filter-field">Fee tier <select value={tier} onChange={(event) => setSelectedFee(Number(event.target.value))}>
        {tiers.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </div>
    {pool ? <CLDeposit key={pool.address} pool={pool} /> : <section className="execution-card" aria-label="Create concentrated pool">
      <h2>Create concentrated pool</h2>
      <label className="filter-field">Starting price ({token1?.symbol} per {token0?.symbol}) <input className="control-input" value={entry}
        inputMode="decimal" onChange={(event) => setEntry(event.target.value)} /></label>
      <button type="button" className="button button-primary" disabled={!canCreate || tx.busy} onClick={create}>
        {tx.ready ? "Create and initialize pool" : tx.walletLabel}</button>
      <TransactionStatus state={tx.state} />
    </section>}
  </>;
}
