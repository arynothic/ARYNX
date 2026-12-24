import type { Metadata } from "next";
import { Faucet } from "@/components/faucet";

export const metadata: Metadata = { title: "Faucet" };

export default function FaucetPage() {
  return (
    <section aria-labelledby="faucet-heading">
      <div className="page-intro">
        <h1 id="faucet-heading">Testnet faucet</h1>
        <p>Claim test tokens for your wallet. Each asset is available once per hour.</p>
      </div>
      <div className="asset-panel">
        <Faucet />
      </div>
    </section>
  );
}
