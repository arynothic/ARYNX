"use client";

import { analyticsResponse, healthResponse } from "@arynx/shared/schemas/api";
import Link from "next/link";
import { useState } from "react";
import { ProtocolChart } from "@/components/index-charts";
import { formatUsd, useIndexed, useIndexStream } from "@/hooks/indexer";
import { indexerUrl } from "@/lib/config";

const ranges = ["24h", "7d", "30d", "all"] as const;
const metrics = [["tvlUsd", "Value locked"], ["volumeUsd", "Volume"], ["feesUsd", "Fees"]] as const;

export function Analytics() {
  const [range, setRange] = useState<(typeof ranges)[number]>("24h");
  const [metric, setMetric] = useState<(typeof metrics)[number][0]>("tvlUsd");
  const query = useIndexed(`/api/analytics/overview?range=${range}`, analyticsResponse);
  const health = useIndexed("/api/health", healthResponse);
  const live = useIndexStream();
  if (!indexerUrl) return <p className="empty-state">Configure the indexer URL to view protocol analytics.</p>;
  if (query.isPending || query.isError) return <p className="empty-state" role="status">
    {query.isError ? "The indexer is unavailable. Try again once it has caught up." : "Reading protocol analytics…"}
  </p>;
  const data = query.data;
  return (
    <>
      <div className="pool-toolbar">
        <div className="preset-row" aria-label="Analytics period">
          {ranges.map((item) => <button type="button" className="button button-secondary" key={item}
            aria-pressed={range === item} onClick={() => setRange(item)}>{item === "all" ? "All time" : item}</button>)}
        </div>
        <p className="muted font-mono" role="status">{live ? "Live" : "Polling"}
          {health.data?.indexedBlock ? ` · Block ${health.data.indexedBlock}` : ""}</p>
      </div>
      <dl className="analytics-metrics">
        <div><dt>Value locked</dt><dd>{formatUsd(data.tvlUsd)}</dd></div>
        <div><dt>Volume</dt><dd>{formatUsd(data.volumeUsd)}</dd></div>
        <div><dt>Fees</dt><dd>{formatUsd(data.feesUsd)}</dd></div>
        <div><dt>Cumulative fees</dt><dd>{formatUsd(data.cumulativeFeesUsd)}</dd></div>
        <div><dt>Swaps</dt><dd>{data.swapCount}</dd></div>
        <div><dt>Active pools</dt><dd>{data.activePools}</dd></div>
      </dl>
      <section className="execution-card" aria-label="Value locked by engine">
        <h2>Value locked by engine</h2>
        <dl className="metric-list">
          <div><dt>V2</dt><dd>{formatUsd(data.engineTvl.v2)}</dd></div>
          <div><dt>Concentrated liquidity</dt><dd>{formatUsd(data.engineTvl.cl)}</dd></div>
        </dl>
      </section>
      <section className="execution-card price-card" aria-label="Protocol trends">
        <div className="section-head"><h2>Protocol trends</h2>
          <div className="preset-row">{metrics.map(([key, label]) => <button key={key} type="button"
            className="button button-secondary" aria-pressed={metric === key} onClick={() => setMetric(key)}>{label}</button>)}</div>
        </div>
        {data.snapshots.some((point) => point[metric] !== null) ? <ProtocolChart points={data.snapshots} metric={metric} /> :
          <p className="empty-state">No priced activity in this range.</p>}
        <p className="chart-caption">Prices are derived from testnet pools with tUSDC as the USD anchor.</p>
      </section>
      <div className="analytics-tables">
        <section className="asset-panel table-scroll"><h2>Top pools</h2>
          <table><thead><tr><th scope="col">Pool</th><th scope="col">TVL</th><th scope="col">24h volume</th></tr></thead><tbody>
            {data.topPools.map((pool) => <tr key={pool.address}>
              <th scope="row"><Link href={`/pools/${pool.address}`}>{pool.asset0?.symbol ?? pool.token0.slice(0, 8)} / {pool.asset1?.symbol ?? pool.token1.slice(0, 8)}</Link></th>
              <td className="font-mono">{formatUsd(pool.tvlUsd)}</td><td className="font-mono">{formatUsd(pool.volume24hUsd)}</td>
            </tr>)}
          </tbody></table>
        </section>
        <section className="asset-panel table-scroll"><h2>Priced tokens</h2>
          <table><thead><tr><th scope="col">Token</th><th scope="col">Testnet price</th></tr></thead><tbody>
            {data.topTokens.map((token) => <tr key={token.address}><th scope="row">{token.symbol}</th>
              <td className="font-mono">{formatUsd(token.priceUsd)}</td></tr>)}
          </tbody></table>
        </section>
      </div>
    </>
  );
}
