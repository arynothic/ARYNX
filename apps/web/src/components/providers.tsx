"use client";

import { connectorsForWallets, darkTheme, RainbowKitProvider } from "@rainbow-me/rainbowkit";
import { injectedWallet, metaMaskWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import { anvil, baseSepolia } from "@arynx/shared/chains";
import { http, createConfig, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { IndexStream } from "@/hooks/indexer";
import { chain, rpcUrl, walletConnectId } from "@/lib/config";

const config = createConfig({
  chains: [chain],
  connectors: walletConnectId
    ? connectorsForWallets(
        [{ groupName: "Available wallets", wallets: [metaMaskWallet, walletConnectWallet, injectedWallet] }],
        { appName: "ArynX", projectId: walletConnectId },
      )
    : [injected()],
  ssr: true,
  transports: {
    [anvil.id]: http(chain.id === anvil.id ? rpcUrl : undefined),
    [baseSepolia.id]: http(chain.id === baseSepolia.id ? rpcUrl : undefined),
  },
});

const theme = darkTheme({
  accentColor: "#83d8d9",
  accentColorForeground: "#102527",
  borderRadius: "medium",
});

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <IndexStream>{walletConnectId ? <RainbowKitProvider theme={theme}>{children}</RainbowKitProvider> : children}</IndexStream>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
