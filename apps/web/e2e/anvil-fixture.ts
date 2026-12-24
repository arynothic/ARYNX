import type { Page } from "@playwright/test";
import { createPublicClient, createTestClient, getAddress, http, isHash } from "viem";
import type { Address, Hash } from "viem";

const rpc = process.env.E2E_ANVIL_RPC ?? "http://127.0.0.1:8545";

export async function connectTestWallet(page: Page) {
  const url = new URL(rpc);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("The browser test needs a loopback Anvil RPC.");
  const client = createPublicClient({ transport: http(rpc) });
  if (await client.getChainId() !== 31337) throw new Error("Expected a local chain running with chain ID 31337.");

  const control = createTestClient({ mode: "anvil", transport: http(rpc) });
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  const actor = getAddress(`0x${Buffer.from(bytes).toString("hex")}`);
  await control.impersonateAccount({ address: actor });
  await control.setBalance({ address: actor, value: 3n * 10n ** 18n });

  await page.addInitScript(({ address, url }: { address: Address; url: string }) => {
    let chainId = "0x7a69";
    let connected = false;
    let sequence = 0;
    const hashes: string[] = [];
    const subscriptions = new Map<string, Set<(value: string) => void>>();

    function switchTo(value: string) {
      chainId = value;
      for (const listener of subscriptions.get("chainChanged") ?? []) listener(chainId);
    }

    Object.defineProperty(window, "arynxtest", { value: { hashes, switchTo } });
    Object.defineProperty(window, "ethereum", { value: {
      on(event: string, handler: (value: string) => void) {
        const listeners = subscriptions.get(event) ?? new Set();
        listeners.add(handler);
        subscriptions.set(event, listeners);
      },
      removeListener(event: string, handler: (value: string) => void) {
        subscriptions.get(event)?.delete(handler);
      },
      async request({ method, params = [] }: { method: string; params?: readonly unknown[] }) {
        switch (method) {
          case "eth_chainId": return chainId;
          case "net_version": return String(Number(chainId));
          case "eth_accounts": return connected ? [address] : [];
          case "eth_requestAccounts":
          case "wallet_requestPermissions":
            connected = true;
            return method === "eth_requestAccounts"
              ? [address]
              : [{ parentCapability: "eth_accounts", caveats: [{ type: "restrictReturnedAccounts", value: [address] }] }];
          case "wallet_switchEthereumChain": {
            const options = params[0] as { chainId: string };
            switchTo(options.chainId);
            return null;
          }
          default: {
            const response = await fetch(url, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method, params }),
            });
            const rpcResponse: { error?: { message: string; code: number }; result?: unknown } = await response.json();
            if (rpcResponse.error) throw Object.assign(new Error(rpcResponse.error.message), rpcResponse.error);
            if (method === "eth_sendTransaction" && typeof rpcResponse.result === "string") hashes.push(rpcResponse.result);
            return rpcResponse.result;
          }
        }
      },
    } });
  }, { address: actor, url: rpc });

  return { actor, client, close: () => control.stopImpersonatingAccount({ address: actor }) };
}

export async function sentHash(page: Page, index: number): Promise<Hash | undefined> {
  const hash: unknown = await page.evaluate((i) => Reflect.get(window, "arynxtest")?.hashes[i], index);
  return typeof hash === "string" && isHash(hash) ? hash : undefined;
}

export async function changeWalletNetwork(page: Page, chainId: string) {
  await page.evaluate((target) => {
    const provider = Reflect.get(window, "arynxtest") as { switchTo: (chainId: string) => void };
    provider.switchTo(target);
  }, chainId);
}
