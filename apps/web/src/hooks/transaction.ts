"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { Hash } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { chain } from "@/lib/config";
import { transactionError } from "@/lib/errors";

type TransactionState = {
  status: "idle" | "confirming" | "pending" | "confirmed" | "error";
  hash?: Hash;
  error?: string;
};

export function useTransaction() {
  const { address, chainId } = useAccount();
  const client = usePublicClient({ chainId: chain.id });
  const cache = useQueryClient();
  const active = useRef(false);
  const [state, setState] = useState<TransactionState>({ status: "idle" });
  const ready = Boolean(address && chainId === chain.id && client);

  async function send(write: () => Promise<Hash>) {
    if (!client || !ready || active.current) return;
    active.current = true;
    setState({ status: "confirming" });
    let hash: Hash | undefined;
    try {
      hash = await write();
      setState({ status: "pending", hash });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status === "reverted") throw new Error("The transaction reverted on chain.");
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["market", chain.id] }),
        cache.invalidateQueries({ queryKey: ["cl-market", chain.id] }),
        cache.invalidateQueries({ queryKey: ["cl-position", chain.id] }),
        cache.invalidateQueries({ queryKey: ["wallet-token", chain.id] }),
        cache.invalidateQueries({ queryKey: ["history", chain.id] }),
      ]);
      setState({ status: "confirmed", hash: receipt.transactionHash });
    } catch (error) {
      setState({ status: "error", hash, error: transactionError(error) });
    } finally {
      active.current = false;
    }
  }

  return {
    state, send, ready, address,
    busy: state.status === "confirming" || state.status === "pending",
    walletLabel: address ? "Switch network" : "Connect wallet",
  };
}
