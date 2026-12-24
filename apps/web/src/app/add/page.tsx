import type { Metadata } from "next";
import { AddLiquidity } from "@/components/liquidity";

export const metadata: Metadata = { title: "Add liquidity" };

export default async function AddPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; pool?: string; engine?: string }> }) {
  const { from, to, pool, engine } = await searchParams;
  return (
    <section aria-labelledby="add-heading">
      <div className="page-intro"><h1 id="add-heading">Add liquidity</h1></div>
      <AddLiquidity first={typeof from === "string" ? from : undefined} second={typeof to === "string" ? to : undefined}
        pool={typeof pool === "string" ? pool : undefined} engine={engine === "cl" || engine === "v2" ? engine : undefined} />
    </section>
  );
}
