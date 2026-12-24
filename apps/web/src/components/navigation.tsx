"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const routes = [
  ["/swap", "Swap"], ["/pools", "Pools"], ["/add", "Add liquidity"],
  ["/positions", "Positions"], ["/analytics", "Analytics"], ["/arbitrage", "Arbitrage"], ["/calculator", "Calculator"], ["/history", "History"], ["/faucet", "Faucet"],
] as const;

export function Navigation() {
  const path = usePathname();

  return (
    <nav aria-label="Main" className="site-nav">
      {routes.map(([href, label]) => {
        const active = path === href || path.startsWith(`${href}/`);
        return <Link key={href} href={href} className="nav-link" aria-current={active ? "page" : undefined}>{label}</Link>;
      })}
    </nav>
  );
}
