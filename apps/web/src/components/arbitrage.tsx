"use client";

import { displayAmount } from "@arynx/shared/amounts";
import { arbitrageResponse } from "@arynx/shared/schemas/api";
import Link from "next/link";
import { useState } from "react";
import { formatUsd, useIndexed, useIndexStream } from "@/hooks/indexer";
import { indexerUrl } from "@/lib/config";

export function Arbitrage() {
  const [strategy, setStrategy] = useState("");
  const [profitable, setProfitable] = useState(false);
  const [minimum, setMinimum] = useState("");
  const params = new URLSearchParams({ onlyProfitable: String(profitable) });
  if (strategy) params.set("strategy", strategy);
  const valid = !minimum || /^-?\d{1,12}(\.\d{1,2})?$/.test(minimum);
  if (minimum && valid) params.set("minProfitUsd", minimum);
  const query = useIndexed(`/api/arbitrage/opportunities?${params}`, arbitrageResponse);
  const live = useIndexStream();

  if (!indexerUrl) return <p className="empty-state">Connect the indexer to see observed routes.</p>;
  return <>
    <div className="pool-toolbar">
      <label className="filter-field">Strategy <select value={strategy} onChange={(event) => setStrategy(event.target.value)}>
        <option value="">All strategies</option><option value="triangular">Triangular</option><option value="v2_vs_cl">V2 vs. CL</option>
      </select></label>
      <label className="filter-field">Minimum net USD <input className="control-input" inputMode="decimal" value={minimum}
        aria-invalid={!valid} placeholder="Any" onChange={(event) => setMinimum(event.target.value)} /></label>
      <label className="filter-field"><input type="checkbox" checked={profitable} onChange={(event) => setProfitable(event.target.checked)} />
        Profitable only</label>
      <p className="muted" role="status">{live ? "Live" : "Polling"}</p>
    </div>
    {!valid && <p className="error-message" role="alert">Enter an amount with up to two decimal places.</p>}
    {query.isPending || query.isError || !query.data.length ? <p className="empty-state" role="status">
      {query.isError ? "The indexer could not load observed routes." : query.isPending ? "Reading observed routes…" : "No routes match these filters."}
    </p> : <div className="position-list">{query.data.map((entry) => {
      const first = entry.route[0];
      if (!first) return null;
      const path = [first.inputSymbol, ...entry.route.map((leg) => leg.outputSymbol)].join(" → ");
      const status = entry.isProfitable ? "Net profitable" : entry.netProfitUsd === null ? "Gas estimate unavailable" : "Below break-even";
      return <article className="position-card" key={entry.id}>
        <div className="section-head"><div><h2>{path}</h2>
          <p className="muted font-mono">Block {entry.blockNumber} · {new Date(Number(entry.detectedAt) * 1_000).toLocaleString()}</p>
        </div><span className="engine-pill">{entry.strategy === "triangular" ? "Triangular" : "V2 vs. CL"} · {status}</span></div>
        <dl className="metric-list">
          <div><dt>Input size</dt><dd>{displayAmount(BigInt(entry.optimalAmountIn), first.inputDecimals)} {first.inputSymbol}</dd></div>
          <div><dt>Spot spread</dt><dd>{entry.spreadBps === null ? "—" : `${displayAmount(BigInt(entry.spreadBps), 2)}%`}</dd></div>
          <div><dt>Gross at this size</dt><dd>{formatUsd(entry.grossProfitUsd)}</dd></div>
          <div><dt>Swap fees</dt><dd>{formatUsd(entry.swapFeesUsd)}</dd></div>
          <div><dt>Estimated gas</dt><dd>{formatUsd(entry.estimatedGasUsd)}</dd></div>
          <div><dt>Estimated net</dt><dd>{formatUsd(entry.netProfitUsd)}</dd></div>
        </dl>
        <details className="route-details"><summary>Route breakdown</summary>
          <div className="table-scroll"><table>
            <thead><tr><th scope="col">Pool</th><th scope="col">Input</th><th scope="col">Output</th>
              <th scope="col">Input reserve</th><th scope="col">Output reserve</th><th scope="col">Swap fee</th></tr></thead>
            <tbody>{entry.route.map((leg) => <tr key={leg.pool}>
              <th scope="row"><Link href={`/pools/${leg.pool}`}>{leg.inputSymbol} / {leg.outputSymbol} · {leg.engine.toUpperCase()}</Link></th>
              <td className="font-mono">{displayAmount(BigInt(leg.amountIn), leg.inputDecimals)}</td>
              <td className="font-mono">{displayAmount(BigInt(leg.amountOut), leg.outputDecimals)}</td>
              <td className="font-mono">{displayAmount(BigInt(leg.reserveIn), leg.inputDecimals)}</td>
              <td className="font-mono">{displayAmount(BigInt(leg.reserveOut), leg.outputDecimals)}</td>
              <td className="font-mono">{displayAmount(BigInt(leg.fee), leg.inputDecimals)}</td>
            </tr>)}</tbody>
          </table></div>
        </details>
      </article>;
    })}</div>}
  </>;
}
