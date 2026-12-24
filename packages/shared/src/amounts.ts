import { formatUnits } from "viem";

const integerFormatter = new Intl.NumberFormat("en-US");

export function displayAmount(amount: bigint, decimals: number, maxFractionDigits = 6): string {
  const negative = amount < 0n;
  const formatted = formatUnits(negative ? -amount : amount, decimals);
  const [whole = "0", fraction = ""] = formatted.split(".");
  const truncated = fraction.slice(0, maxFractionDigits).replace(/0+$/, "");
  if (amount !== 0n && whole === "0" && !truncated && maxFractionDigits > 0) {
    const smallestDisplayed = `0.${"0".repeat(maxFractionDigits - 1)}1`;
    return negative ? `>-${smallestDisplayed}` : `<${smallestDisplayed}`;
  }
  const groupedWhole = `${negative ? "-" : ""}${integerFormatter.format(BigInt(whole))}`;
  return truncated ? `${groupedWhole}.${truncated}` : groupedWhole;
}

export function parseTokenAmount(value: string, decimals: number): bigint | undefined {
  const match = /^(\d*)(?:\.(\d*))?$/.exec(value.trim());
  if (!match || (!match[1] && !match[2]) || (match[2]?.length ?? 0) > decimals) return;
  const amount = BigInt((match[1] || "0") + (match[2] ?? "").padEnd(decimals, "0"));
  if (amount < 1n << 256n) return amount;
}
