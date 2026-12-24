"use client";

import { ArynXRouterAbi } from "@arynx/shared/abis";
import { displayAmount, parseTokenAmount } from "@arynx/shared/amounts";
import { BPS, V2_FEE_BPS, calculateMinimumReceived, calculatePriceImpactBps } from "@arynx/shared/math/v2";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { erc20Abi, formatUnits, maxUint256 } from "viem";
import type { Address } from "viem";
import { usePublicClient, useWriteContract } from "wagmi";
import { AmountPanel, MarketState, TokenPicker, TransactionStatus } from "@/components/trading-controls";
import { PoolPriceChart } from "@/components/index-charts";
import { bestRoute, findPool, useMarket, useWalletToken } from "@/hooks/market";
import type { Asset } from "@/hooks/market";
import { useTransaction } from "@/hooks/transaction";
import { chain, factoryAddress, routerAddress } from "@/lib/config";

export function SwapTerminal({ from, to }: { from?: string; to?: string }) {
  const market = useMarket();
  const tx = useTransaction();
  const client = usePublicClient({ chainId: chain.id });
  const { writeContractAsync } = useWriteContract();
  const [imported, setImported] = useState<Asset[]>([]);
  const [tokenIn, setTokenIn] = useState<string | undefined>(from);
  const [tokenOut, setTokenOut] = useState<string | undefined>(to);
  const [amount, setAmount] = useState("");
  const [debouncedAmount, setDebouncedAmount] = useState("");
  const [slippage, setSlippage] = useState("0.5");
  const [deadline, setDeadline] = useState("10");
  const [approveMax, setApproveMax] = useState(false);
  const [impactAccepted, setImpactAccepted] = useState(false);

  useEffect(() => {
    const savedSlippage = localStorage.getItem("arynx-slippage");
    const savedDeadline = localStorage.getItem("arynx-deadline");
    if (savedSlippage) setSlippage(savedSlippage);
    if (savedDeadline) setDeadline(savedDeadline);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedAmount(amount), 200);
    return () => window.clearTimeout(timer);
  }, [amount]);

  const assets = [...(market.data?.assets ?? []), ...imported];
  const input = assets.find((asset) => asset.address.toLowerCase() === tokenIn?.toLowerCase()) ??
    assets.find((asset) => asset.symbol === "tUSDC") ?? assets[0];
  const output = assets.find((asset) => asset.address.toLowerCase() === tokenOut?.toLowerCase()) ??
    assets.find((asset) => asset.symbol === "tWETH" && asset.address !== input?.address) ??
    assets.find((asset) => asset.address !== input?.address);
  const chartPool = findPool(market.data?.pools ?? [], input?.address, output?.address);
  const walletIn = useWalletToken(input?.address);
  const walletOut = useWalletToken(output?.address);
  const writtenAmount = input ? parseTokenAmount(amount, input.decimals) : undefined;
  const inputUnits = input ? parseTokenAmount(debouncedAmount, input.decimals) : undefined;
  const quoteRoute = input && output && inputUnits
    ? bestRoute(market.data?.pools ?? [], input.address, output.address, inputUnits)
    : undefined;
  const current = amount === debouncedAmount;
  const quote = useQuery({
    queryKey: ["quote", chain.id, routerAddress, inputUnits?.toString(), quoteRoute?.path, market.data?.blockNumber.toString()],
    enabled: Boolean(client && routerAddress && quoteRoute && inputUnits && current),
    queryFn: async ({ signal }) => {
      if (!routerAddress || !client || !quoteRoute || !inputUnits) throw new Error("No route is available.");
      const result = await client.readContract({
        address: routerAddress, abi: ArynXRouterAbi, functionName: "getAmountsOut",
        args: [inputUnits, quoteRoute.path], blockNumber: market.data?.blockNumber,
      });
      signal.throwIfAborted();
      return result;
    },
    staleTime: 3_000,
  });

  const amountOut = current ? quote.data?.at(-1) : undefined;
  const slippageBps = parseTokenAmount(slippage, 2);
  const validSlippage = slippageBps !== undefined && slippageBps <= BPS;
  const validDeadline = /^\d{1,3}$/.test(deadline) && BigInt(deadline) > 0n;
  const minimum = amountOut !== undefined && validSlippage
    ? calculateMinimumReceived(amountOut, slippageBps)
    : undefined;
  const impact = writtenAmount && amountOut && quoteRoute
    ? calculatePriceImpactBps(writtenAmount, amountOut, quoteRoute.reserves) : 0n;
  const needsApproval = writtenAmount !== undefined && walletIn.data !== undefined && walletIn.data.allowance < writtenAmount;
  const insufficient = writtenAmount !== undefined && walletIn.data !== undefined && walletIn.data.balance < writtenAmount;
  const action = !tx.ready ? tx.walletLabel : insufficient ? "Insufficient balance" :
    needsApproval && input ? `Approve ${input.symbol}` : "Swap";
  const highImpact = impact > 500n;
  const canTrade = Boolean(
    tx.ready && routerAddress && tx.address && current && writtenAmount && amountOut && quoteRoute &&
    minimum !== undefined && output && input && walletIn.data && !insufficient && validDeadline &&
    (!highImpact || impactAccepted),
  );

  const gas = useQuery({
    queryKey: ["swap-gas", chain.id, tx.address, quoteRoute?.path, writtenAmount?.toString(), minimum?.toString()],
    enabled: canTrade && !needsApproval && Boolean(client),
    retry: false,
    queryFn: async () => {
      if (!client || !routerAddress || !tx.address || !quoteRoute || !writtenAmount || minimum === undefined) return;
      const block = await client.getBlock();
      const [units, price] = await Promise.all([
        client.estimateContractGas({
          address: routerAddress, abi: ArynXRouterAbi, functionName: "swapExactTokensForTokens",
          account: tx.address, args: [writtenAmount, minimum, quoteRoute.path, tx.address, block.timestamp + BigInt(deadline) * 60n],
        }),
        client.getGasPrice(),
      ]);
      return units * price;
    },
  });

  function select(asset: Asset, side: "in" | "out") {
    if (!assets.some((entry) => entry.address === asset.address)) setImported([...imported, asset]);
    if (side === "in") setTokenIn(asset.address);
    else setTokenOut(asset.address);
    setImpactAccepted(false);
  }

  function swap() {
    if (!tx.address || !routerAddress || !input || !quoteRoute ||
        !writtenAmount || minimum === undefined || !client || !canTrade) return;
    const account = tx.address;
    const router = routerAddress;
    const path: Address[] = quoteRoute.path;
    if (needsApproval) {
      void tx.send(() => writeContractAsync({
        address: input.address, abi: erc20Abi, functionName: "approve",
        args: [router, approveMax ? maxUint256 : writtenAmount], chainId: chain.id, account,
      }));
      return;
    }
    void tx.send(async () => {
      const { timestamp } = await client.getBlock();
      return writeContractAsync({
        address: router, abi: ArynXRouterAbi, functionName: "swapExactTokensForTokens",
        args: [writtenAmount, minimum, path, account, timestamp + BigInt(deadline) * 60n], chainId: chain.id, account,
      });
    });
  }

  if (!factoryAddress || !routerAddress || market.isPending || market.isError) {
    return <MarketState configured={Boolean(factoryAddress && routerAddress)} loading={market.isPending} error={market.isError} />;
  }

  return (
    <>
    <div className="terminal-layout">
      <section className="trade-card" aria-label="Swap form">
        <div className="section-head"><h2>{input && output ? `${input.symbol} / ${output.symbol}` : "Swap tokens"}</h2>
          <details className="settings-menu">
            <summary className="button button-secondary">Settings</summary>
            <div className="settings-body">
              <label htmlFor="slippage">Slippage tolerance (%)</label>
              <div className="preset-row">{["0.1", "0.5", "1.0"].map((preset) => <button
                className="button button-secondary" type="button" key={preset} aria-pressed={slippage === preset}
                onClick={() => { setSlippage(preset); localStorage.setItem("arynx-slippage", preset); }}>{preset}%</button>)}</div>
              <input id="slippage" className="control-input" inputMode="decimal" value={slippage}
                onChange={(event) => { setSlippage(event.target.value); localStorage.setItem("arynx-slippage", event.target.value); }} />
              {validSlippage && slippageBps > 500n && <p className="warning-text">Slippage above 5% allows a substantially lower output.</p>}
              {!validSlippage && <p className="error-message">Enter a percentage from 0 to 100 with up to two decimal places.</p>}
              <label htmlFor="deadline">Deadline (minutes)</label>
              <input id="deadline" className="control-input" inputMode="numeric" value={deadline}
                onChange={(event) => { setDeadline(event.target.value); localStorage.setItem("arynx-deadline", event.target.value); }} />
              {!validDeadline && <p className="error-message">Enter a deadline from 1 to 999 minutes.</p>}
            </div>
          </details></div>
        <AmountPanel label="You sell" asset={input} balance={walletIn.data?.balance}>
          <input aria-label="Sell amount" className="amount-input font-mono" inputMode="decimal" placeholder="0.00"
            value={amount} maxLength={78} onChange={(event) => { setAmount(event.target.value); setImpactAccepted(false); }} />
          {input && walletIn.data && <button className="text-button" type="button"
            onClick={() => { setAmount(formatUnits(walletIn.data.balance, input.decimals)); setImpactAccepted(false); }}>Max</button>}
          <TokenPicker label="Sell token" selected={input} assets={assets} onChange={(asset) => select(asset, "in")} />
        </AmountPanel>
        <button className="direction-button" type="button" aria-label="Reverse swap direction" onClick={() => {
          setTokenIn(output?.address); setTokenOut(input?.address); setAmount(""); setImpactAccepted(false);
        }}>⇅</button>
        <AmountPanel label="You receive" asset={output} balance={walletOut.data?.balance}>
          <output className="amount-output font-mono" aria-label="Quoted receive amount">
            {amountOut !== undefined && output ? displayAmount(amountOut, output.decimals) : "—"}
          </output>
          <TokenPicker label="Receive token" selected={output} assets={assets} onChange={(asset) => select(asset, "out")} />
        </AmountPanel>
        {amount && writtenAmount === undefined && <p className="error-message">Enter a valid amount for this token.</p>}
        {writtenAmount && current && !quoteRoute ? <p className="muted" role="status">No liquid route for this amount.</p> : null}
        {quote.isError && <p className="error-message" role="alert">Could not quote this route. Try a smaller amount.</p>}
        {highImpact && <label className="checkbox-row warning-text"><input type="checkbox" checked={impactAccepted}
          onChange={(event) => setImpactAccepted(event.target.checked)} /> Accept price impact above 5%</label>}
        {needsApproval && <label className="checkbox-row"><input type="checkbox" checked={approveMax}
          onChange={(event) => setApproveMax(event.target.checked)} /> Allow future swaps without another approval</label>}
        <button className="button button-primary trade-submit" type="button" disabled={!canTrade || tx.busy}
          onClick={swap}>{tx.busy ? "Transaction in progress…" : action}</button>
        <TransactionStatus state={tx.state} />
      </section>
      <aside className="execution-card" aria-label="Trade execution">
        <div className="section-head"><h2>Execution</h2><span className="engine-pill">V2 · 0.30% per hop</span></div>
        {quoteRoute && amountOut !== undefined && output && input && writtenAmount ? (
          <>
            <ol className="route-path" aria-label="Swap route">{quoteRoute.path.map((address) =>
              <li key={address}>{assets.find((asset) => asset.address === address)?.symbol ?? address.slice(0, 8)}</li>)}</ol>
            <dl className="metric-list">
              <div><dt>Rate for 1 {input.symbol}</dt><dd>{displayAmount(amountOut * 10n ** BigInt(input.decimals) / writtenAmount, output.decimals)} {output.symbol}</dd></div>
              <div><dt>Minimum received</dt><dd>{minimum === undefined ? "—" : `${displayAmount(minimum, output.decimals)} ${output.symbol}`}</dd></div>
              <div><dt>Price impact with fees</dt><dd className={highImpact ? "warning-text" : ""}>{formatUnits(impact, 2)}%</dd></div>
              <div><dt>First-hop swap fee</dt><dd>{displayAmount(writtenAmount * V2_FEE_BPS / BPS, input.decimals)} {input.symbol}</dd></div>
              <div><dt>Estimated network fee</dt><dd>{gas.data === undefined ? "—" : `${displayAmount(gas.data, 18, 9)} ETH`}</dd></div>
            </dl>
          </>
        ) : <p className="muted">{quote.isFetching ? "Checking the route on chain…" : "Enter an amount to see the route and minimum received."}</p>}
      </aside>
    </div>
    {chartPool && <PoolPriceChart key={chartPool.address} address={chartPool.address}
      symbol0={chartPool.token0.symbol} symbol1={chartPool.token1.symbol} />}
    </>
  );
}
