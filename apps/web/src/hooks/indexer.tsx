"use client";

import { displayAmount } from "@arynx/shared/amounts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { chain, indexerUrl } from "@/lib/config";

interface Schema<T> {
  parse(data: unknown): T;
}

const StreamStatus = createContext(false);

export function IndexStream({ children }: { children: ReactNode }) {
  const queries = useQueryClient();
  const [online, setOnline] = useState(false);

  useEffect(() => {
    if (!indexerUrl) return;
    const stream = new EventSource(`${indexerUrl}/api/stream`);
    function update() {
      setOnline(true);
      void queries.invalidateQueries({ queryKey: ["indexer", chain.id] });
    }
    stream.addEventListener("ready", update);
    stream.addEventListener("batch", update);
    stream.addEventListener("arbitrage", update);
    stream.addEventListener("reorg", update);
    stream.addEventListener("error", () => setOnline(false));
    return () => stream.close();
  }, [queries]);

  return <StreamStatus.Provider value={online}>{children}</StreamStatus.Provider>;
}

export function useIndexStream() {
  return useContext(StreamStatus);
}

export function useIndexed<T>(path: string, schema: Schema<T>, enabled = true) {
  const live = useIndexStream();
  return useQuery({
    queryKey: ["indexer", chain.id, path],
    enabled: Boolean(indexerUrl) && enabled,
    refetchInterval: live ? 30_000 : 8_000,
    staleTime: 5_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${indexerUrl}${path}`, { signal });
      if (!response.ok) throw new Error("The indexer could not return this data.");
      const payload: unknown = await response.json();
      return schema.parse(payload);
    },
  });
}

export function formatUsd(value?: string | null) {
  if (value == null) return "—";
  const amount = BigInt(value);
  return `${amount < 0n ? "−" : ""}$${displayAmount(amount < 0n ? -amount : amount, 18, 2)}`;
}
