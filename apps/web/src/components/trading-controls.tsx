"use client";

import { displayAmount } from "@arynx/shared/amounts";
import { explorerTransactionUrl } from "@arynx/shared/chains";
import { useRef, useState } from "react";
import { getAddress, isAddress } from "viem";
import { usePublicClient } from "wagmi";
import { chain } from "@/lib/config";
import { readAsset } from "@/hooks/market";
import type { Asset } from "@/hooks/market";
import type { useTransaction } from "@/hooks/transaction";

export function TokenPicker({ label, selected, assets, onChange }: {
  label: string;
  selected?: Asset;
  assets: Asset[];
  onChange: (asset: Asset) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const client = usePublicClient({ chainId: chain.id });
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const needle = query.trim().toLowerCase();
  const filtered = assets.filter(({ symbol, address }) => symbol.toLowerCase().includes(needle) ||
    address.toLowerCase().includes(needle));
  const canImport = Boolean(client && isAddress(query.trim()) && !filtered.length);

  function select(asset: Asset) {
    onChange(asset);
    dialog.current?.close();
  }

  async function importAsset() {
    if (!client || !canImport) return;
    setImporting(true);
    setError("");
    try {
      const asset = await readAsset(client, getAddress(query.trim()));
      if (dialog.current?.open) select(asset);
    } catch {
      setError("Could not read this token contract.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <>
      <button className="token-button" type="button" aria-label={`${label}: ${selected?.symbol ?? "Select token"}`}
        onClick={() => { setQuery(""); setError(""); dialog.current?.showModal(); search.current?.focus(); }}>
        {selected && <span className="asset-monogram" aria-hidden>{selected.symbol.replace(/^t(?=[A-Z])/, "").slice(0, 1)}</span>}
        {selected?.symbol ?? "Select token"}
        <span aria-hidden className="chevron">⌄</span>
      </button>
      <dialog ref={dialog} className="token-dialog" aria-label={label}>
        <div className="dialog-title">
          <h2>{label}</h2>
          <button type="button" className="button button-secondary" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <input ref={search} className="control-input" value={query} onChange={(event) => setQuery(event.target.value)}
          aria-label="Search tokens by symbol or address" placeholder="Search by symbol or address" />
        <ul className="token-list">
          {filtered.map((asset) => (
            <li key={asset.address}>
              <button type="button" onClick={() => select(asset)}>
                <strong>{asset.symbol}</strong>
                <span className="font-mono" title={asset.address}>{asset.address.slice(0, 8)}…{asset.address.slice(-5)}</span>
              </button>
            </li>
          ))}
        </ul>
        {canImport && <div className="import-token">
          <p className="warning-text">Verify the contract address before adding a token.</p>
          <button type="button" className="button button-secondary" disabled={importing} onClick={() => void importAsset()}>
            {importing ? "Reading token…" : "Import token"}
          </button>
        </div>}
        {!filtered.length && !canImport && <p className="muted">No matching tokens.</p>}
        {error && <p className="error-message" role="alert">{error}</p>}
      </dialog>
    </>
  );
}

export function TransactionStatus({ state }: { state: ReturnType<typeof useTransaction>["state"] }) {
  if (state.status === "idle") return null;
  const url = state.hash ? explorerTransactionUrl(chain.id, state.hash) : undefined;
  return (
    <div className={state.error ? "tx-status error-message" : "tx-status"} role={state.error ? "alert" : "status"}>
      <p>{state.error ?? (state.status === "confirmed" ? "Transaction confirmed" :
        state.status === "pending" ? "Waiting for confirmation…" : "Confirm in your wallet")}</p>
      {url ? <a href={url} target="_blank" rel="noreferrer">View transaction</a> : state.hash &&
        <details className="transaction-hash"><summary>Transaction hash</summary><code>{state.hash}</code></details>}
    </div>
  );
}

export function AmountPanel({ label, asset, children, balance }: {
  label: string; asset?: Asset; balance?: bigint; children: React.ReactNode;
}) {
  return (
    <section className="amount-panel" aria-label={label}>
      <div className="amount-label">
        <span>{label}</span>
        {balance !== undefined && asset && <span className="font-mono">Balance {displayAmount(balance, asset.decimals)}</span>}
      </div>
      <div className="amount-controls">{children}</div>
    </section>
  );
}

export function MarketState({ configured, loading, error }: { configured: boolean; loading?: boolean; error?: boolean }) {
  if (!configured) return <p className="empty-state">Configure the deployed factory and router to open this market.</p>;
  if (error) return <p className="empty-state error-message" role="alert">Could not read pools. Check the chain RPC and deployment.</p>;
  if (loading) return <p className="empty-state" role="status">Reading live pools…</p>;
  return null;
}
