"use client";

import { displayAmount } from "@arynx/shared/amounts";
import { candlesResponse } from "@arynx/shared/schemas/api";
import { AreaSeries, CandlestickSeries, ColorType, HistogramSeries, createChart } from "lightweight-charts";
import type { UTCTimestamp } from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatUnits } from "viem";
import type { Address } from "viem";
import { formatUsd, useIndexed } from "@/hooks/indexer";
import { indexerUrl } from "@/lib/config";

const SCALE = 10n ** 18n;
const color = { ink: "#adbdcc", bg: "#171e27", grid: "#273441", up: "#83d8d9", down: "#ffb4b0" };
const intervals = ["15m", "1h", "4h", "1d"] as const;

function chart(container: HTMLElement) {
  return createChart(container, {
    autoSize: true,
    layout: { textColor: color.ink, background: { type: ColorType.Solid, color: color.bg } },
    grid: { vertLines: { color: color.grid }, horzLines: { color: color.grid } },
    leftPriceScale: { visible: false }, rightPriceScale: { borderColor: color.grid },
    timeScale: { timeVisible: true, borderColor: color.grid },
  });
}

function plotValue(value: string | bigint) {
  return Number(formatUnits(BigInt(value), 18));
}

function inverse(value: string) {
  const amount = BigInt(value);
  return amount === 0n ? 0n : SCALE * SCALE / amount;
}

export function PoolPriceChart({ address, symbol0, symbol1 }: { address: Address; symbol0: string; symbol1: string }) {
  const [interval, setInterval] = useState<(typeof intervals)[number]>("15m");
  const [inverted, setInverted] = useState(false);
  const query = useIndexed(`/api/pools/${address}/candles?interval=${interval}`, candlesResponse);
  const container = useRef<HTMLDivElement>(null);
  const items = query.data?.items;
  const data = useMemo(() => (items ?? []).filter((row) => !inverted || BigInt(row.low) > 0n).map((row) => ({
    time: Number(row.bucketStart) as UTCTimestamp,
    open: plotValue(inverted ? inverse(row.open) : row.open),
    high: plotValue(inverted ? inverse(row.low) : row.high),
    low: plotValue(inverted ? inverse(row.high) : row.low),
    close: plotValue(inverted ? inverse(row.close) : row.close),
    volume: row.volumeUsd === null ? undefined : plotValue(row.volumeUsd),
  })), [items, inverted]);

  useEffect(() => {
    if (!container.current || !data.length) return;
    const frame = chart(container.current);
    const candles = frame.addSeries(CandlestickSeries, {
      upColor: color.up, downColor: color.down, borderVisible: false, wickUpColor: color.up, wickDownColor: color.down,
      priceFormat: { type: "custom", formatter: (price: number) => price.toLocaleString("en-US", { maximumSignificantDigits: 6 }) },
    });
    candles.setData(data);
    const volume = frame.addSeries(HistogramSeries, { priceScaleId: "", color: "rgba(131,216,217,0.35)" });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    volume.setData(data.flatMap((row) => row.volume === undefined ? [] : [{ time: row.time, value: row.volume }]));
    frame.timeScale().fitContent();
    return () => frame.remove();
  }, [data]);

  const last = items?.at(-1);
  const lastPrice = last && (!inverted || BigInt(last.close) > 0n) ? (inverted ? inverse(last.close) : BigInt(last.close)) : null;
  const priceSymbol = inverted ? symbol0 : symbol1;
  const baseSymbol = inverted ? symbol1 : symbol0;
  if (!indexerUrl) return null;
  return (
    <section className="execution-card price-card" aria-label="Pool price history">
      <div className="section-head">
        <div><h2>{priceSymbol} per {baseSymbol}</h2>
          {lastPrice !== null && <p className="price-readout font-mono">Last close {displayAmount(lastPrice, 18, 8)}</p>}</div>
        <div className="preset-row">
          {intervals.map((value) => <button type="button" className="button button-secondary" key={value}
            aria-pressed={interval === value} onClick={() => setInterval(value)}>{value}</button>)}
          <button type="button" className="button button-secondary" aria-pressed={inverted}
            onClick={() => setInverted(!inverted)}>Invert</button>
        </div>
      </div>
      {data.length ? <div className="chart-surface" ref={container} role="img"
        aria-label={`Pool price candles, ${interval} interval, in ${priceSymbol} per ${baseSymbol}`} /> :
        <p className="empty-state" role="status">{query.isError ? "Price history is unavailable." :
          query.isPending ? "Reading indexed swaps…" : "No indexed swaps for this interval."}</p>}
      {last && <p className="chart-caption">Last candle volume {formatUsd(last.volumeUsd)} testnet USD.</p>}
    </section>
  );
}

export function ProtocolChart({ points, metric }: {
  points: { bucketStart: string; tvlUsd: string | null; volumeUsd: string | null; feesUsd: string | null }[];
  metric: "tvlUsd" | "volumeUsd" | "feesUsd";
}) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!container.current) return;
    const plot = chart(container.current);
    const data = points.flatMap((point) => {
      const value = point[metric];
      return value === null ? [] : [{ time: Number(point.bucketStart) as UTCTimestamp, value: plotValue(value) }];
    });
    if (metric === "tvlUsd") {
      plot.addSeries(AreaSeries, { lineColor: color.up, topColor: "rgba(131,216,217,0.3)",
        bottomColor: "rgba(131,216,217,0.02)" }).setData(data);
    } else {
      plot.addSeries(HistogramSeries, { color: color.up }).setData(data);
    }
    plot.timeScale().fitContent();
    return () => plot.remove();
  }, [points, metric]);
  return <div className="chart-surface" ref={container} role="img" aria-label="Time series from indexed chain events" />;
}
