import { notFound } from "next/navigation";
import { getAddress, isAddress } from "viem";
import { PoolDetail } from "@/components/pools";

export default async function PoolPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address)) notFound();
  return <PoolDetail address={getAddress(address)} />;
}
