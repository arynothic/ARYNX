"use client";

import { TestFaucetAbi } from "@arynx/shared/abis";
import { displayAmount } from "@arynx/shared/amounts";
import { explorerTransactionUrl } from "@arynx/shared/chains";
import { useEffect } from "react";
import { formatUnits, zeroAddress } from "viem";
import type { Address } from "viem";
import { useAccount, useBlock, useReadContract, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { chain, faucetAddress } from "@/lib/config";
import { transactionError } from "@/lib/errors";

function remainingTime(seconds: bigint) {
  const minutes = seconds / 60n;
  return minutes ? `${minutes}m ${seconds % 60n}s` : `${seconds}s`;
}

function AssetRow({ token, faucet, timestamp }: { token: Address; faucet: Address; timestamp?: bigint }) {
  const { address, chainId } = useAccount();
  const {
    data: info, error: readError, refetch,
  } = useReadContract({
    chainId: chain.id,
    address: faucet,
    abi: TestFaucetAbi,
    functionName: "assetInfo",
    args: [token, address ?? zeroAddress],
    query: { refetchInterval: 12_000 },
  });
  const write = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ chainId: chain.id, hash: write.data });
  const confirmed = receipt.data?.status === "success";

  useEffect(() => {
    if (confirmed) void refetch();
  }, [confirmed, refetch]);

  if (!info) {
    return (
      <tr>
        <td colSpan={4} className={readError ? "error-message" : ""}>
          {readError ? "Could not read this token. Check the testnet RPC." : "Loading token…"}
        </td>
      </tr>
    );
  }

  const [symbol, decimals, amount, balance, availableAt] = info;
  const remaining = timestamp !== undefined && availableAt > timestamp ? availableAt - timestamp : 0n;
  const pending = write.isPending || (write.data !== undefined && receipt.isPending);
  const canClaim = !!address && chainId === chain.id && timestamp !== undefined && remaining === 0n && !pending;
  const error = write.error ?? receipt.error;
  const claimError = error ? transactionError(error) : receipt.data?.status === "reverted" ? "The claim reverted." : null;
  const explorerUrl = write.data ? explorerTransactionUrl(chain.id, write.data) : undefined;

  return (
    <tr>
      <th scope="row">
        <div className="asset-name"><span className="asset-monogram" aria-hidden>{symbol.slice(1, 2)}</span>{symbol}</div>
      </th>
      <td className="font-mono" title={formatUnits(amount, decimals)}>{displayAmount(amount, decimals)}</td>
      <td className="font-mono" title={address ? formatUnits(balance, decimals) : undefined}>
        {address ? displayAmount(balance, decimals) : "—"}
      </td>
      <td>
        <button className="button button-secondary" type="button" disabled={!canClaim} onClick={() => {
          write.writeContract({ address: faucet, abi: TestFaucetAbi, functionName: "claim", args: [token], chainId: chain.id });
        }}>
          {write.isPending ? "Confirm in wallet" : pending ? "Pending…" : remaining > 0n ? remainingTime(remaining) : "Claim"}
        </button>
        {confirmed && <p className="claim-status" role="status">Claim confirmed</p>}
        {claimError && <p className="error-message claim-status" role="alert">{claimError}</p>}
        {explorerUrl && <a className="transaction-link" href={explorerUrl} target="_blank" rel="noreferrer">View transaction</a>}
        {write.data && !explorerUrl && (
          <details className="transaction-hash">
            <summary>Transaction hash</summary>
            <code>{write.data}</code>
          </details>
        )}
      </td>
    </tr>
  );
}

function FaucetAssets({ faucet }: { faucet: Address }) {
  const { address } = useAccount();
  const { data: block, error: blockError } = useBlock({ chainId: chain.id, watch: true });
  const { data: tokens, error } = useReadContract({
    address: faucet,
    abi: TestFaucetAbi,
    chainId: chain.id,
    functionName: "assets",
  });

  if (error) return <div className="empty-state error-message" role="alert">Could not read the faucet. Check the contract address and RPC.</div>;
  if (!tokens) return <div className="empty-state" role="status">Reading faucet assets from {chain.name}…</div>;

  return (
    <>
      {blockError && <p className="empty-state error-message" role="alert">Could not read the latest block.</p>}
      <div className="table-scroll">
        <table>
          <thead>
            <tr><th scope="col">Asset</th><th scope="col">Per claim</th><th scope="col">Your balance</th><th scope="col">Claim</th></tr>
          </thead>
          <tbody>
            {tokens.map((token) => (
              <AssetRow key={`${token}:${address ?? "disconnected"}`} token={token} faucet={faucet} timestamp={block?.timestamp} />
            ))}
          </tbody>
        </table>
      </div>
      {!address && <p className="panel-footer">Connect your wallet to see your balances and claim tokens.</p>}
    </>
  );
}

export function Faucet() {
  return faucetAddress ? <FaucetAssets faucet={faucetAddress} /> : (
    <div className="empty-state">
      <h2>Faucet address required</h2>
      <p>Configure a deployed faucet on {chain.name} to see available assets.</p>
    </div>
  );
}
