import type { Metadata } from "next";
import { Analytics } from "@/components/analytics";

export const metadata: Metadata = { title: "Analytics" };

export default function AnalyticsPage() {
  return <section aria-labelledby="analytics-heading">
    <div className="page-intro"><h1 id="analytics-heading">Analytics</h1></div>
    <Analytics />
  </section>;
}
