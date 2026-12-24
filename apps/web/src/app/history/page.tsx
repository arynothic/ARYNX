import type { Metadata } from "next";
import { History } from "@/components/history";

export const metadata: Metadata = { title: "History" };

export default function HistoryPage() {
  return (
    <section aria-labelledby="history-heading">
      <div className="page-intro"><h1 id="history-heading">History</h1><p>Recent activity from the configured chain.</p></div>
      <History />
    </section>
  );
}
