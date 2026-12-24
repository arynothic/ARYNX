import type { Metadata } from "next";
import { Positions } from "@/components/positions";

export const metadata: Metadata = { title: "Positions" };

export default function PositionsPage() {
  return (
    <section aria-labelledby="positions-heading">
      <div className="page-intro"><h1 id="positions-heading">Positions</h1></div>
      <Positions />
    </section>
  );
}
