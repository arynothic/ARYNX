import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { CLPositionManagerAbi } from "@arynx/shared/abis";
import { isAddress } from "viem";
import { connectTestWallet, sentHash } from "./anvil-fixture";

test("shows real CL tick liquidity and arbitrage observations, and computes a calculator scenario", async ({ page }) => {
  const pool = process.env.E2E_CL_POOL_ADDRESS;
  if (!pool || !isAddress(pool)) throw new Error("Set E2E_CL_POOL_ADDRESS to a seeded concentrated pool.");
  await page.goto(`/pools/${pool}`);
  await expect(page.getByRole("region", { name: "Tick liquidity distribution" }).locator("[aria-current=true]")).toBeVisible();
  await expect(page.getByRole("region", { name: "Pool price history" }).locator("canvas").first()).toBeVisible();
  await page.getByRole("link", { name: "Arbitrage", exact: true }).click();
  await expect(page.getByText("Monitoring only. No automated execution.")).toBeVisible();
  await page.getByLabel("Strategy").selectOption("v2_vs_cl");
  await expect(page.locator(".position-card").first()).toContainText("V2 vs. CL");
  await page.getByText("Route breakdown").first().click();
  await expect(page.getByRole("columnheader", { name: "Input reserve" }).first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Calculator", exact: true }).click();
  await page.getByRole("button", { name: "Concentrated range" }).click();
  await page.getByRole("button", { name: "2×", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Target price" })).toHaveValue("2");
  await expect(page.getByRole("img", { name: "Simulated portfolio value across price changes" })).toBeVisible();
  await expect(page.getByText("Fee-adjusted value")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

async function confirm(page: Page, scope: string, label: string) {
  const section = page.locator(scope);
  const button = section.getByRole("button", { name: label, exact: true });
  await expect(button).toBeEnabled();
  const count: number = await page.evaluate(() => Reflect.get(window, "arynxtest").hashes.length);
  await button.click();
  await expect.poll(() => sentHash(page, count)).toBeDefined();
  await expect(section.locator(".tx-status").first()).toContainText("Transaction confirmed");
}

test("swaps through CL, mints an NFT, then removes and collects its liquidity on Anvil", async ({ page }) => {
  const manager = process.env.E2E_CL_MANAGER_ADDRESS;
  const pool = process.env.E2E_CL_POOL_ADDRESS;
  if (!manager || !pool || !isAddress(manager) || !isAddress(pool)) throw new Error("Set the E2E CL manager and pool addresses.");
  const { actor, client, close } = await connectTestWallet(page);
  try {
    await page.goto("/faucet");
    await page.getByText("Connect wallet", { exact: true }).click();
    await page.getByRole("button", { name: "Browser wallet" }).click();
    await expect(page.getByRole("button", { name: /^Disconnect / })).toBeVisible();
    for (const symbol of ["tWETH", "tUSDC"]) {
      const row = page.getByRole("row").filter({ hasText: symbol });
      await row.getByRole("button", { name: "Claim", exact: true }).click();
      await expect(row.getByRole("status")).toHaveText("Claim confirmed");
    }

    await page.evaluate(() => localStorage.setItem("arynx-swap-engine", "cl"));
    await page.getByRole("link", { name: "Swap", exact: true }).click();
    await page.getByRole("textbox", { name: "Sell amount" }).fill("100");
    await confirm(page, ".trade-card", "Approve tUSDC");
    await confirm(page, ".trade-card", "Swap");
    await expect(page.getByRole("complementary", { name: "Trade execution" })).toContainText("CL ·");

    await page.getByRole("link", { name: "Add liquidity", exact: true }).click();
    await page.getByRole("button", { name: "Concentrated range" }).click();
    await page.getByRole("textbox", { name: "tWETH maximum" }).fill("0.1");
    await page.getByRole("textbox", { name: "tUSDC maximum" }).fill("320");
    const id = await client.readContract({ address: manager, abi: CLPositionManagerAbi, functionName: "nextTokenId" });
    await confirm(page, ".trade-card", "Approve tWETH");
    await confirm(page, ".trade-card", "Approve tUSDC");
    await confirm(page, ".trade-card", "Mint position");
    const position = () => client.readContract({ address: manager, abi: CLPositionManagerAbi, functionName: "position", args: [id] });
    const [, before] = await position();
    expect(before.liquidity).toBeGreaterThan(0n);
    expect(await client.readContract({ address: manager, abi: CLPositionManagerAbi, functionName: "ownerOf", args: [id] })).toBe(actor);

    await page.getByRole("link", { name: "Positions", exact: true }).click();
    const card = page.locator(".position-card").filter({ has: page.getByRole("heading", { name: new RegExp(`#${id}$`) }) });
    await expect(card).toBeVisible();
    await card.getByText("Remove liquidity", { exact: true }).click();
    await confirm(page, ".position-card", "Decrease liquidity");
    const [, after] = await position();
    expect(after.liquidity).toBe(before.liquidity - before.liquidity / 2n);
    await confirm(page, ".position-card", "Collect fees and principal");
    const [, collected] = await position();
    expect(collected.tokensOwed0 + collected.tokensOwed1).toBe(0n);
  } finally {
    await close();
  }
});
