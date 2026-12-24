import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "@rainbow-me/rainbowkit/styles.css";
import "./globals.css";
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
              <div className="flex items-center gap-6">
                <Link href="/" className="wordmark">Aryn<span>X</span></Link>
                <nav aria-label="Main"><Link href="/faucet" className="nav-link">Faucet</Link></nav>
              </div>
              <div className="flex items-center gap-3">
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
