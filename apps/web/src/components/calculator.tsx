"use client";

import { displayAmount, parseTokenAmount } from "@arynx/shared/amounts";
import { PRICE_SCALE, tickToPrice } from "@arynx/shared/math/cl";
import { simulateLoss } from "@arynx/shared/math/il";
import { positionsResponse } from "@arynx/shared/schemas/api";
import type { IndexedPosition } from "@arynx/shared/schemas/api";
import { ColorType, createChart, LineSeries } from "lightweight-charts";
import type { UTCTimestamp } from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { formatUnits } from "viem";
import { useAccount } from "wagmi";
import { formatUsd, useIndexed } from "@/hooks/indexer";

const fields = [
  ["budget", "Starting value"], ["entry", "Entry price"], ["target", "Target price"],
  ["feeApr", "Expected fee APR (%)"], ["days", "Holding days"],
] as const;
const presets = [[50n, "−50%"], [75n, "−25%"], [125n, "+25%"], [150n, "+50%"], [200n, "2×"], [500n, "5×"]] as const;
const initial = {
  budget: "1000", entry: "1", target: "1.25", feeApr: "0", days: "30", lower: "0.75", upper: "1.5",
};
type Inputs = typeof initial;
type Scenario = Parameters<typeof simulateLoss>[0];
type Parsed = { scenario: Scenario; result: ReturnType<typeof simulateLoss> };

function parseScenario(inputs: Inputs, concentrated: boolean): Parsed | undefined {
  const numbers = [inputs.budget, inputs.entry, inputs.target, inputs.feeApr, inputs.lower, inputs.upper];
  if (numbers.slice(0, concentrated ? 6 : 4).some((value) => !/^\d{1,16}(\.\d{1,18})?$/.test(value)) ||
      !/^\d{1,6}$/.test(inputs.days)) return;
  const budget = parseTokenAmount(inputs.budget, 18);
  const entry = parseTokenAmount(inputs.entry, 18);
  const target = parseTokenAmount(inputs.target, 18);
  const apr = parseTokenAmount(inputs.feeApr, 18);
  const lower = concentrated ? parseTokenAmount(inputs.lower, 18) : undefined;
  const upper = concentrated ? parseTokenAmount(inputs.upper, 18) : undefined;
  if (budget === undefined || entry === undefined || target === undefined || apr === undefined) return;
  try {
    const scenario = { budget, entry, target, feeApr: apr / 100n, days: BigInt(inputs.days), lower, upper };
    return { scenario, result: simulateLoss(scenario) };
  } catch (error) {
    if (error instanceof RangeError) return;
    throw error;
  }
}

const metrics = [
  ["holdValue", "Hold", "#aebdcd"], ["lpValue", "Selected LP", "#83d8d9"],
  ["standard", "V2 LP", "#e5aa7c"], ["net", "LP + fees", "#9ab5ff"],
] as const;

function ScenarioChart({ parsed }: { parsed: Parsed }) {
  const container = useRef<HTMLDivElement>(null);
  const scenario = parsed.scenario;
  useEffect(() => {
    if (!container.current) return;
    const labels = new Map<number, string>();
    const selected = scenario.target * 100n / scenario.entry;
    const percentages = [...new Set([5n, 25n, 50n, 75n, 100n, 125n, 150n, 200n, 300n, 400n, 500n, selected])]
      .filter((ratio) => ratio > 0n).sort((a, b) => a > b ? 1 : a < b ? -1 : 0);
    const data = percentages.flatMap((ratio, index) => {
      const target = scenario.entry * ratio / 100n;
      if (target === 0n) return [];
      const result = simulateLoss({ ...scenario, target });
      const standard = simulateLoss({ ...scenario, target, lower: undefined, upper: undefined }).lpValue;
      const time = (index + 1) as UTCTimestamp;
      labels.set(time, `${formatUnits(ratio, 2)}×`);
      return [{ time, standard, ...result }];
    });
    const chart = createChart(container.current, {
      autoSize: true,
      layout: { textColor: "#adbdcc", background: { type: ColorType.Solid, color: "#171e27" } },
      grid: { horzLines: { color: "#273441" }, vertLines: { color: "#273441" } },
      timeScale: { tickMarkFormatter: (time: UTCTimestamp) => labels.get(time) ?? "" },
      localization: { timeFormatter: (time: UTCTimestamp) => labels.get(time) ?? "" },
    });
    for (const [key, title, color] of metrics) {
      if (key === "standard" && scenario.lower === undefined) continue;
      chart.addSeries(LineSeries, { title, color, lineWidth: 2 }).setData(data.map((point) => ({
        time: point.time, value: Number(formatUnits(point[key], 18)),
      })));
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [scenario]);
  return <div className="chart-surface" ref={container} role="img" aria-label="Simulated portfolio value across price changes" />;
}

export function Calculator({ initialPosition }: { initialPosition?: string }) {
  const { address } = useAccount();
  const indexed = useIndexed(`/api/positions/${address}`, positionsResponse, Boolean(address));
  const position = initialPosition ? indexed.data?.find((row) => (row.tokenId ?? row.poolAddress) === initialPosition) : undefined;
  return <CalculatorForm key={position?.tokenId ?? position?.poolAddress ?? "manual"} position={position} />;
}

function fromPosition(position: IndexedPosition, current: Inputs) {
  const { asset0, asset1 } = position.pool;
  const entry = position.entryPrice === null ? "1" : formatUnits(BigInt(position.entryPrice), 18);
  const quoteValue = asset0 && asset1 && position.deposited0 && position.deposited1 && position.entryPrice
    ? BigInt(position.deposited0) * BigInt(position.entryPrice) / 10n ** BigInt(asset0.decimals) +
      BigInt(position.deposited1) * PRICE_SCALE / 10n ** BigInt(asset1.decimals)
    : undefined;
  return {
    ...current, budget: quoteValue !== undefined && quoteValue > 0n ? formatUnits(quoteValue, 18) : current.budget,
    entry, target: entry,
    lower: position.tickLower !== null && asset0 && asset1 ? formatUnits(tickToPrice(position.tickLower, asset0.decimals, asset1.decimals), 18) : current.lower,
    upper: position.tickUpper !== null && asset0 && asset1 ? formatUnits(tickToPrice(position.tickUpper, asset0.decimals, asset1.decimals), 18) : current.upper,
  };
}

function CalculatorForm({ position }: { position?: IndexedPosition }) {
  const { address } = useAccount();
  const indexed = useIndexed(`/api/positions/${address}`, positionsResponse, Boolean(address));
  const [values, setValues] = useState(() => position ? fromPosition(position, initial) : initial);
  const [concentrated, setConcentrated] = useState(position?.engine === "cl");
  const [loaded, setLoaded] = useState(position);
  const parsed = parseScenario(values, concentrated);
  const entry = parseTokenAmount(values.entry, 18) ?? 0n;

  function update(field: keyof Inputs, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  function preset(percent: bigint) {
    if (entry > 0n) update("target", formatUnits(entry * percent / 100n, 18));
  }

  function load(position: IndexedPosition) {
    setLoaded(position);
    setConcentrated(position.engine === "cl");
    setValues((current) => fromPosition(position, current));
  }

  const label = loaded?.pool.asset1?.symbol;
  const format = (value: bigint) => label ? `${displayAmount(value, 18, 4)} ${label}` : formatUsd(value.toString());
  const editable = concentrated ? [...fields, ["lower", "Lower price"], ["upper", "Upper price"]] as const : fields;
  return <div className="terminal-layout">
    <section className="execution-card price-card" aria-label="Scenario inputs">
      <div className="preset-row">
        <button type="button" className="button button-secondary" aria-pressed={!concentrated} onClick={() => setConcentrated(false)}>Standard V2</button>
        <button type="button" className="button button-secondary" aria-pressed={concentrated} onClick={() => setConcentrated(true)}>Concentrated range</button>
      </div>
      <label className="filter-field">Load from my position <select value={loaded?.tokenId ?? loaded?.poolAddress ?? ""}
        disabled={!indexed.data?.length} onChange={(event) => {
          const position = indexed.data?.find((row) => (row.tokenId ?? row.poolAddress) === event.target.value);
          if (position) load(position);
          else setLoaded(undefined);
        }}>
        <option value="">{address ? "Select a position" : "Connect wallet to load positions"}</option>
        {indexed.data?.map((row) => <option key={row.tokenId ?? row.poolAddress} value={row.tokenId ?? row.poolAddress}>
          {row.pool.asset0?.symbol} / {row.pool.asset1?.symbol} {row.tokenId ? `#${row.tokenId}` : "V2"}
        </option>)}
      </select></label>
      <div className="scenario-fields">
        {editable.map(([key, title]) => <label className="filter-field" key={key}>{title}
          <input className="control-input font-mono" inputMode="decimal" value={values[key]}
            onChange={(event) => update(key, event.target.value)} />
        </label>)}
      </div>
      <label className="filter-field">Price change
        <input type="range" min="5" max="500" value={Math.min(500, Math.max(5,
          Number(entry > 0n ? (parseTokenAmount(values.target, 18) ?? entry) * 100n / entry : 100n)))}
          onChange={(event) => preset(BigInt(event.target.value))} />
      </label>
      <div className="preset-row">{presets.map(([value, name]) => <button type="button" className="button button-secondary"
        key={name} onClick={() => preset(value)}>{name}</button>)}</div>
    </section>
    <section className="execution-card price-card" aria-label="Scenario results">
      <h2>Position value</h2>
      {parsed ? <>
        <ScenarioChart parsed={parsed} />
        <dl className="metric-list">
          <div><dt>Holding the initial tokens</dt><dd>{format(parsed.result.holdValue)}</dd></div>
          <div><dt>Liquidity position</dt><dd>{format(parsed.result.lpValue)}</dd></div>
          <div><dt>Impermanent loss</dt><dd>{displayAmount(parsed.result.loss * 100n, 18, 3)}% · {format(parsed.result.difference)}</dd></div>
          <div><dt>Estimated fees</dt><dd>{format(parsed.result.fees)}</dd></div>
          <div><dt>Fee-adjusted value</dt><dd>{format(parsed.result.net)}</dd></div>
          <div><dt>Break-even fee APR</dt><dd>{parsed.scenario.days ? `${displayAmount(parsed.result.breakEvenApr * 100n, 18, 2)}%` : "—"}</dd></div>
          <div><dt>Capital efficiency at entry</dt><dd>{parsed.result.efficiency ? `${displayAmount(parsed.result.efficiency, 18, 2)}×` : "Out of range"}</dd></div>
          <div><dt>{loaded?.pool.asset0?.symbol ?? "Base token"}</dt><dd>{displayAmount(parsed.result.entry0, 18)} → {displayAmount(parsed.result.end0, 18)}</dd></div>
          <div><dt>{label ?? "Quote token"}</dt><dd>{displayAmount(parsed.result.entry1, 18)} → {displayAmount(parsed.result.end1, 18)}</dd></div>
        </dl>
      </> : <p className="empty-state" role="status">Enter positive prices, a starting value, and an ordered range.</p>}
    </section>
  </div>;
}
