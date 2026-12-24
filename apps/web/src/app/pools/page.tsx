import type { Metadata } from "next";
import { PoolList } from "@/components/pools";

export const metadata: Metadata = { title: "Pools" };

export default function PoolsPage() {
  return (
    <section aria-labelledby="pools-heading">
      <div className="page-intro"><h1 id="pools-heading">Pools</h1></div>
      <PoolList />
    </section>
  );
}
