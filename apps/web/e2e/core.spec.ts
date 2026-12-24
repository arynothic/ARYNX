import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ArynXFactoryAbi, TestFaucetAbi } from "@arynx/shared/abis";
import { erc20Abi, isAddress } from "viem";
import { changeWalletNetwork, connectTestWallet, sentHash } from "./anvil-fixture";

test("reads indexed analytics, V2 pools and history without a wallet at desktop and mobile widths", async ({ page }) => {
  await page.goto("/analytics");
  await page.evaluate(() => localStorage.setItem("arynx-swap-engine", "v2"));
  await expect(page.getByRole("heading", { name: "Analytics", exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Time series from indexed chain events" })).toBeVisible();
  await expect(page.getByRole("status", { name: "" }).filter({ hasText: /Live|Polling/ }).first()).toBeVisible();
  await page.getByRole("link", { name: "Pools", exact: true }).click();
  const name = page.locator(".pool-name").filter({ hasText: /tWETH.*tUSDC|tUSDC.*tWETH/ }).first();
  await expect(name).toBeVisible();
  await name.click();
  await expect(page.getByRole("region", { name: "Pool price history" }).locator("canvas").first()).toBeVisible();
  await page.getByRole("link", { name: "History", exact: true }).click();
  await expect(page.getByRole("table").getByRole("row").nth(1)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Swap", exact: true }).first().click();
  await expect(page.getByRole("region", { name: "Swap form" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sell token:", exact: false })).toBeInViewport();
  const geometricallyContained = await page.locator(".trade-card").evaluate((card) => {
    const frame = card.getBoundingClientRect();
    return [...card.querySelectorAll(".amount-panel, .token-button, .trade-submit")].every((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.left >= frame.left && bounds.right <= frame.right;
    });
  });
  expect(geometricallyContained).toBe(true);
});

async function doTransaction(page: Page, label: string, selector: string) {
  const button = page.locator(selector).filter({ hasText: label });
  await expect(button).toBeEnabled();
  const before: number = await page.evaluate(() => Reflect.get(window, "arynxtest").hashes.length);
  await button.click();
  await expect.poll(() => sentHash(page, before)).toBeDefined();
  await expect(page.locator(".tx-status")).toContainText("Transaction confirmed");
}

test("claims mixed-decimal tokens, swaps, adds and removes liquidity on Anvil", async ({ page }) => {
  const faucet = process.env.E2E_FAUCET_ADDRESS;
  const factory = process.env.E2E_FACTORY_ADDRESS;
  if (!faucet || !factory || !isAddress(faucet) || !isAddress(factory)) {
    throw new Error("Set E2E_FAUCET_ADDRESS and E2E_FACTORY_ADDRESS for the local deployment.");
  }
  const { actor, client, close } = await connectTestWallet(page);
  try {
    await page.goto("/faucet");
    await expect(page.getByRole("rowheader", { name: "tUSDC", exact: true })).toBeVisible();
    await page.getByText("Connect wallet", { exact: true }).click();
    await page.getByRole("button", { name: "Browser wallet" }).click();
    await expect(page.getByRole("button", { name: /^Disconnect / })).toBeVisible();

    await changeWalletNetwork(page, "0x14a34");
    await expect(page.getByRole("button", { name: "Switch to Anvil" })).toBeVisible();
    await page.getByRole("button", { name: "Switch to Anvil" }).click();
    for (const symbol of ["tWETH", "tUSDC"]) {
      const row = page.getByRole("row").filter({ hasText: symbol });
      await row.getByRole("button", { name: "Claim", exact: true }).click();
      await expect(row.getByRole("status")).toHaveText("Claim confirmed");
    }

    const [eth, usd] = await client.readContract({ address: faucet, abi: TestFaucetAbi, functionName: "assets" });
    const balance = (address: typeof usd) => client.readContract({
      address, abi: erc20Abi, functionName: "balanceOf", args: [actor],
    });
    expect(await balance(usd)).toBe(2_000_000_000n);

    await page.evaluate(() => localStorage.setItem("arynx-swap-engine", "v2"));
    await page.getByRole("link", { name: "Swap", exact: true }).click();
    await page.getByRole("textbox", { name: "Sell amount" }).fill("100");
    await doTransaction(page, "Approve tUSDC", ".trade-submit");
    await doTransaction(page, "Swap", ".trade-submit");
    expect(await balance(usd)).toBe(1_900_000_000n);
    expect(await balance(eth)).toBeGreaterThan(2n * 10n ** 18n);

    await page.getByRole("link", { name: "Add liquidity", exact: true }).click();
    await page.getByRole("textbox", { name: "First deposit amount" }).fill("120");
    await doTransaction(page, "Approve tUSDC", ".trade-submit");
    await doTransaction(page, "Approve tWETH", ".trade-submit");
    await doTransaction(page, "Add liquidity", ".trade-submit");

    const pair = await client.readContract({ address: factory, abi: ArynXFactoryAbi, functionName: "getPair", args: [usd, eth] });
    const shares = await balance(pair);
    expect(shares).toBeGreaterThan(0n);
    await page.getByRole("link", { name: "Positions", exact: true }).click();
    await page.getByText("Remove liquidity", { exact: true }).click();
    await doTransaction(page, "Approve LP shares", ".withdraw-controls .button-primary");
    await doTransaction(page, "Confirm withdrawal", ".withdraw-controls .button-primary");
    expect(await balance(pair)).toBe(shares - shares / 2n);
    const hash = await sentHash(page, 8);
    expect(hash).toBeDefined();
    if (hash) expect((await client.getTransactionReceipt({ hash })).status).toBe("success");
  } finally {
    await close();
  }
});
