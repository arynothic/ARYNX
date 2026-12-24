"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { chain, walletConnectId } from "@/lib/config";
import { transactionError } from "@/lib/errors";

function InjectedWallet() {
  const { address, isConnected } = useAccount();
  const { connect, connectors, error, isPending } = useConnect();
  const { disconnect } = useDisconnect();

  if (isConnected && address) {
    return (
      <button type="button" className="button button-secondary font-mono" onClick={() => disconnect()}
        aria-label={`Disconnect ${address}`}>
        {address.slice(0, 6)}…{address.slice(-4)}
      </button>
    );
  }

  return (
    <details className="wallet-menu">
      <summary className="button button-primary">Connect wallet</summary>
      <div className="wallet-menu-body">
        <p>WalletConnect is unavailable. Use a browser wallet extension.</p>
        {connectors.map((connector) => (
          <button type="button" key={connector.uid} className="button button-secondary"
            disabled={isPending} onClick={() => connect({ connector })}>
            {connector.type === "injected" && connector.id === "injected" ? "Browser wallet" : connector.name}
          </button>
        ))}
        {error && <p className="error-message" role="alert">{transactionError(error)}</p>}
      </div>
    </details>
  );
}

export function Wallet() {
  return walletConnectId
    ? <ConnectButton showBalance={false} accountStatus={{ smallScreen: "avatar", largeScreen: "address" }} />
    : <InjectedWallet />;
}

export function WrongNetwork() {
  const account = useAccount();
  const { switchChain, isPending, error } = useSwitchChain();

  if (!account.isConnected || account.chainId === chain.id) return null;
  return (
    <div className="network-warning" role="status">
      <div>
        <p>Switch your wallet to {chain.name} to claim tokens.</p>
        {error && <p className="error-message">{transactionError(error)}</p>}
      </div>
      <button type="button" className="button button-secondary" disabled={isPending}
        onClick={() => switchChain({ chainId: chain.id })}>
        {isPending ? "Check your wallet…" : `Switch to ${chain.name}`}
      </button>
    </div>
  );
}
