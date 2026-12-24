import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "@rainbow-me/rainbowkit/styles.css";
import "./globals.css";
import { Navigation } from "@/components/navigation";
import { Providers } from "@/components/providers";
import { Wallet, WrongNetwork } from "@/components/wallet";
import { chain } from "@/lib/config";

export const metadata: Metadata = {
  title: { default: "ArynX", template: "%s | ArynX" },
  description: "ArynX testnet application",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <a className="skip-link" href="#content">Skip to content</a>
          <header className="site-header">
            <div className="shell header-inner">
              <Link href="/" className="wordmark">Aryn<span>X</span></Link>
              <Navigation />
              <div className="wallet-area flex items-center gap-3">
                <span className="chain-label">{chain.name}</span>
                <Wallet />
              </div>
            </div>
          </header>
          <main id="content" className="shell main-shell">
            <WrongNetwork />
            {children}
          </main>
        </Providers>
      </body>
    </html>
  );
}
