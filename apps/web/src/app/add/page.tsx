import type { Metadata } from "next";
import { AddLiquidity } from "@/components/liquidity";

export const metadata: Metadata = { title: "Add liquidity" };

export default async function AddPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  return (
    <section aria-labelledby="add-heading">
      <div className="page-intro"><h1 id="add-heading">Add liquidity</h1></div>
      <AddLiquidity first={typeof from === "string" ? from : undefined} second={typeof to === "string" ? to : undefined} />
    </section>
  );
}
