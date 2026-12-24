import type { Metadata } from "next";
import { SwapTerminal } from "@/components/swap-terminal";

export const metadata: Metadata = { title: "Swap" };

export default async function SwapPage({
  searchParams,
}: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  return (
    <section aria-labelledby="swap-heading">
      <div className="page-intro"><h1 id="swap-heading">Swap</h1></div>
      <SwapTerminal from={typeof from === "string" ? from : undefined} to={typeof to === "string" ? to : undefined} />
    </section>
  );
}
