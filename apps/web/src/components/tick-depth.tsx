"use client";

import { displayAmount } from "@arynx/shared/amounts";
import { ticksResponse } from "@arynx/shared/schemas/api";
import type { Address } from "viem";
import { useIndexed } from "@/hooks/indexer";
import { indexerUrl } from "@/lib/config";

export function TickDepth({ address, currentTick, onTick, range }: {
  address: Address; currentTick: number; onTick?: (tick: number) => void; range?: readonly [number, number];
}) {
  const query = useIndexed(`/api/pools/${address}/ticks`, ticksResponse);
  if (!indexerUrl) return null;
  const buckets: { tick: number; next: number; liquidity: bigint }[] = [];
  let liquidity = 0n;
  let peak = 0n;
  for (const [index, entry] of (query.data ?? []).entries()) {
    liquidity += BigInt(entry.netLiquidity);
    const next = query.data?.[index + 1];
    if (next && liquidity > 0n) {
      buckets.push({ tick: entry.tick, next: next.tick, liquidity });
      if (liquidity > peak) peak = liquidity;
    }
  }
  return <section className="execution-card price-card" aria-label="Tick liquidity distribution">
    <div className="section-head"><h2>Tick liquidity</h2><span className="engine-pill font-mono">Active tick {currentTick}</span></div>
    {buckets.length && peak > 0n ? <div className="depth-bars" aria-label="Liquidity at initialized intervals">
      {buckets.map((bucket) => {
        const active = bucket.tick <= currentTick && currentTick < bucket.next;
        const selected = range && range[0] <= bucket.tick && bucket.next <= range[1];
        const label = `${bucket.tick} to ${bucket.next}, liquidity ${displayAmount(bucket.liquidity, 0)}${active ? ", current interval" : ""}`;
        return <button key={bucket.tick} type="button" aria-label={label} title={label} aria-current={active || undefined}
          aria-pressed={onTick ? selected : undefined} onClick={onTick ? () => onTick(bucket.tick) : undefined}
          className="depth-bar" style={{ height: `${Math.max(3, Number(bucket.liquidity * 100n / peak))}%` }} />;
      })}
    </div> : <p className="empty-state">{query.isPending ? "Reading tick liquidity…" : query.isError ? "Tick data is unavailable." : "No funded tick intervals."}</p>}
  </section>;
}
