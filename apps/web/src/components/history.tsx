"use client";

import { ArynXPairAbi } from "@arynx/shared/abis";
import { displayAmount } from "@arynx/shared/amounts";
import { activityResponse } from "@arynx/shared/schemas/api";
import { explorerTransactionUrl } from "@arynx/shared/chains";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import type { Address, Hash } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { MarketState } from "@/components/trading-controls";
import { useIndexed } from "@/hooks/indexer";
import { useMarket } from "@/hooks/market";
import type { Pool } from "@/hooks/market";
import { chain, factoryAddress, factoryDeployBlock, indexerUrl } from "@/lib/config";

type Activity = {
  kind: "Swap" | "Add liquidity" | "Remove liquidity";
  address: Address;
  to: Address;
  hash: Hash;
  block: bigint;
  index: number;
  amount0: bigint;
  amount1: bigint;
};

function csvExport(rows: Activity[], pools: Map<string, Pool>) {
  function quoteCell(input: string) {
    const safe = /^[=+\-@\r\n\t]/.test(input) ? `'${input}` : input;
    return `"${safe.replaceAll('"', '""')}"`;
  }

  const body = rows.map((row) => {
    const pool = pools.get(row.address.toLowerCase());
    return [row.kind, row.address, row.block.toString(), row.hash, pool?.token0.symbol ?? "", row.amount0.toString(),
      pool?.token1.symbol ?? "", row.amount1.toString()].map(quoteCell).join(",");
  });
  const csv = ["event,pool,block,transaction,token0,amount0_raw,token1,amount1_raw", ...body].join("\n") + "\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `arynx-${chain.id}-history.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function History({ pool }: { pool?: Address }) {
  const { address: account } = useAccount();
  const client = usePublicClient({ chainId: chain.id });
  const market = useMarket();
  const [walletOnly, setWalletOnly] = useState(false);
  const [kind, setKind] = useState<Activity["kind"] | "all">("all");
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [poolFilter, setPoolFilter] = useState("");
  const [tokenFilter, setTokenFilter] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");

  function resetPage() {
    setPage(0);
    setCursors([undefined]);
  }


  const pools = market.data?.pools ?? [];
  const poolByAddress = new Map(pools.map((entry) => [entry.address.toLowerCase(), entry]));
  const addresses = pool && poolByAddress.has(pool.toLowerCase()) ? [pool] : pool ? [] : pools.map((entry) => entry.address);
  const blockNumber = market.data?.blockNumber;
  const filters = new URLSearchParams({ type: ({
    all: "all", Swap: "swap", "Add liquidity": "mint", "Remove liquidity": "burn",
  } as const)[kind], limit: "15" });
  if (walletOnly && account) filters.set("wallet", account);
  if (pool || poolFilter) filters.set("pool", pool ?? poolFilter);
  if (tokenFilter) filters.set("token", tokenFilter);
  if (since) filters.set("from", Math.floor(Date.parse(since) / 1_000).toString());
  if (until) filters.set("to", Math.floor(Date.parse(until) / 1_000 + 86_399).toString());
  const next = cursors[page];
  if (next) filters.set("cursor", next);
  const feed = useIndexed(`/api/transactions?${filters.toString()}`, activityResponse, !walletOnly || Boolean(account));

  const query = useQuery({
    queryKey: ["history", chain.id, pool, addresses, walletOnly ? account : "protocol"],
    enabled: !indexerUrl && Boolean(client && addresses.length && blockNumber !== undefined && (!walletOnly || account)),
    staleTime: 6_000,
    refetchInterval: 10_000,
    queryFn: async () => {
      if (!client || blockNumber === undefined) return [];
      const recent = blockNumber > 2_000n ? blockNumber - 2_000n : 0n;
      const fromBlock = factoryDeployBlock > recent ? factoryDeployBlock : recent;
      if (fromBlock > blockNumber) return [];
      const params = { address: addresses, abi: ArynXPairAbi, fromBlock, toBlock: blockNumber, strict: true } as const;
      const [swaps, mints, burns] = await Promise.all([
        client.getContractEvents({ ...params, eventName: "Swap" }),
        client.getContractEvents({ ...params, eventName: "Mint" }),
        client.getContractEvents({ ...params, eventName: "Burn" }),
      ]);
      const activities: Activity[] = [];
      for (const log of swaps) activities.push({
        kind: "Swap", address: log.address, to: log.args.to, hash: log.transactionHash, block: log.blockNumber,
        index: log.logIndex, amount0: log.args.amount0In - log.args.amount0Out,
        amount1: log.args.amount1In - log.args.amount1Out,
      });
      for (const log of mints) activities.push({
        kind: "Add liquidity", address: log.address, to: log.args.to, hash: log.transactionHash, block: log.blockNumber,
        index: log.logIndex, amount0: log.args.amount0, amount1: log.args.amount1,
      });
      for (const log of burns) activities.push({
        kind: "Remove liquidity", address: log.address, to: log.args.to, hash: log.transactionHash, block: log.blockNumber,
        index: log.logIndex, amount0: log.args.amount0, amount1: log.args.amount1,
      });
      activities.sort((a, b) => a.block === b.block ? b.index - a.index : a.block > b.block ? -1 : 1);
      if (!walletOnly || !account) return activities;
      const from = new Map<Hash, Address>();
      const hashes = [...new Set(activities.map((activity) => activity.hash))];
      for (let start = 0; start < hashes.length; start += 12) {
        await Promise.all(hashes.slice(start, start + 12).map(async (hash) => {
          const transaction = await client.getTransaction({ hash });
          from.set(hash, transaction.from);
        }));
      }
      return activities.filter((activity) => activity.to.toLowerCase() === account.toLowerCase() ||
        from.get(activity.hash)?.toLowerCase() === account.toLowerCase());
    },
  });

  if (!factoryAddress || market.isPending || market.isError) {
    return <MarketState configured={Boolean(factoryAddress)} loading={market.isPending} error={market.isError} />;
  }

  const indexedRows = feed.data?.items.flatMap((item): Activity[] => {
    if (item.kind === "collect") return [];
    return [{
      kind: item.kind === "swap" ? "Swap" : item.kind === "mint" ? "Add liquidity" : "Remove liquidity",
      address: item.poolAddress, to: item.recipient, hash: item.txHash, block: BigInt(item.blockNumber),
      index: item.logIndex, amount0: BigInt(item.amount0), amount1: BigInt(item.amount1),
    }];
  }) ?? [];
  const rows = indexerUrl ? indexedRows : query.data?.filter((activity) => kind === "all" || kind === activity.kind) ?? [];
  const activePage = indexerUrl ? page : Math.min(page, Math.max(0, Math.ceil(rows.length / 15) - 1));
  const visible = indexerUrl ? rows : rows.slice(activePage * 15, (activePage + 1) * 15);
  const hasNext = indexerUrl ? Boolean(feed.data?.nextCursor) : (activePage + 1) * 15 < rows.length;
  const failed = indexerUrl ? feed.isError : query.isError;
  const loading = indexerUrl ? feed.isPending : query.isFetching && query.data === undefined;
  const message = walletOnly && !account ? "Connect your wallet to see your transactions." :
    failed ? "Could not read transaction history." :
    loading ? "Reading transactions…" : "No matching transactions.";

  return (
    <>
      <div className="pool-toolbar">
        {!pool && <div className="preset-row" aria-label="History view">
          <button className="button button-secondary" type="button" aria-pressed={!walletOnly}
            onClick={() => { setWalletOnly(false); resetPage(); }}>Protocol feed</button>
          <button className="button button-secondary" type="button" aria-pressed={walletOnly}
            onClick={() => { setWalletOnly(true); resetPage(); }}>My wallet</button>
        </div>}
        <label className="filter-field history-select">Type <select value={kind} onChange={(event) => {
          const value = event.target.value;
          if (value === "all" || value === "Swap" || value === "Add liquidity" || value === "Remove liquidity") setKind(value);
          resetPage();
        }}><option value="all">All</option><option>Swap</option><option>Add liquidity</option><option>Remove liquidity</option></select></label>
        {indexerUrl && <details className="history-filters">
          <summary className="button button-secondary">More filters</summary>
          <div className="history-filter-body">
            {!pool && <label className="filter-field">Pool <select value={poolFilter}
              onChange={(event) => { setPoolFilter(event.target.value); resetPage(); }}>
              <option value="">All pools</option>
              {pools.map((entry) => <option key={entry.address} value={entry.address}>{entry.token0.symbol} / {entry.token1.symbol}</option>)}
            </select></label>}
            <label className="filter-field">Token <select value={tokenFilter}
              onChange={(event) => { setTokenFilter(event.target.value); resetPage(); }}>
              <option value="">All tokens</option>
              {market.data?.assets.map((asset) => <option key={asset.address} value={asset.address}>{asset.symbol}</option>)}
            </select></label>
            <label className="filter-field">From <input className="control-input" type="date" value={since}
              onChange={(event) => { setSince(event.target.value); resetPage(); }} /></label>
            <label className="filter-field">Through <input className="control-input" type="date" value={until}
              onChange={(event) => { setUntil(event.target.value); resetPage(); }} /></label>
          </div>
        </details>}
        <button className="button button-secondary" type="button" disabled={!rows.length} onClick={() => csvExport(rows, poolByAddress)}>
          Export CSV
        </button>
      </div>
      <div className="asset-panel table-scroll">
        <table>
          <thead><tr><th scope="col">Type</th><th scope="col">Pool</th><th scope="col">Token amounts</th>
            <th scope="col">Block</th><th scope="col">Transaction</th></tr></thead>
          <tbody>{visible.map((row) => {
            const entry = poolByAddress.get(row.address.toLowerCase());
            const url = explorerTransactionUrl(chain.id, row.hash);
            return <tr key={`${row.hash}:${row.index}`}>
              <th scope="row">{row.kind}</th>
              <td><Link href={`/pools/${row.address}`}>{entry ? `${entry.token0.symbol} / ${entry.token1.symbol}` : row.address}</Link></td>
              <td className="font-mono">{entry ? `${displayAmount(row.amount0, entry.token0.decimals)} ${entry.token0.symbol} / ${displayAmount(row.amount1, entry.token1.decimals)} ${entry.token1.symbol}` :
                `${row.amount0} / ${row.amount1}`}</td>
              <td className="font-mono">{row.block.toString()}</td>
              <td className="font-mono">{url ? <a href={url} target="_blank" rel="noreferrer">{row.hash.slice(0, 10)}…</a> :
                <details className="transaction-hash"><summary>{row.hash.slice(0, 10)}…</summary><code>{row.hash}</code></details>}</td>
            </tr>;
          })}</tbody>
        </table>
        {visible.length === 0 && <p className="empty-state" role={failed ? "alert" : "status"}>{message}</p>}
      </div>
      {(activePage > 0 || hasNext) && <div className="pagination">
        <button className="button button-secondary" type="button" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}>Previous</button>
        <span className="font-mono">Page {activePage + 1}</span>
        <button className="button button-secondary" type="button" disabled={!hasNext} onClick={() => {
          if (indexerUrl) setCursors([...cursors.slice(0, activePage + 1), feed.data?.nextCursor ?? undefined]);
          setPage(activePage + 1);
        }}>Next</button>
      </div>}
    </>
  );
}
