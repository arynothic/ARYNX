import type { Metadata } from "next";
import { Arbitrage } from "@/components/arbitrage";

export const metadata: Metadata = { title: "Arbitrage" };

export default function ArbitragePage() {
  return <section aria-labelledby="arbitrage-heading">
    <div className="page-intro"><h1 id="arbitrage-heading">Arbitrage monitor</h1>
      <p>Monitoring only. No automated execution.</p></div>
    <Arbitrage />
  </section>;
}
