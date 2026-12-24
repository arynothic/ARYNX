import type { Metadata } from "next";
import { Calculator } from "@/components/calculator";

export const metadata: Metadata = { title: "Impermanent loss calculator" };

export default async function CalculatorPage({ searchParams }: { searchParams: Promise<{ position?: string }> }) {
  const { position } = await searchParams;
  return <section aria-labelledby="calculator-heading">
    <div className="page-intro"><h1 id="calculator-heading">Impermanent loss calculator</h1>
      <p>Compare liquidity provision with holding the same starting tokens as the price changes.</p></div>
    <Calculator initialPosition={typeof position === "string" ? position : undefined} />
  </section>;
}
