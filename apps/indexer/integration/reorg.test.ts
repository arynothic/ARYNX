import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { connectDatabase } from "@arynx/db";
import type { Database } from "@arynx/db";
import { chainEvents, liquidityEvents, lpPositions, poolCandles, pools, poolSnapshots, poolTicks, protocolSnapshots,
  swaps, syncCursors, tokens } from "@arynx/db/schema";
import { ArynXFactoryAbi, ArynXPairAbi, ArynXRouterAbi, CLFactoryAbi, CLPoolAbi, CLPositionManagerAbi, MockWETH9Abi, TestERC20Abi } from "@arynx/shared/abis";
import { MAX_SQRT_RATIO, MIN_SQRT_RATIO, priceToSqrtX96 } from "@arynx/shared/math/cl";
import { asc, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sql/migrator";
import { createTestClient, createWalletClient, http, isAddress, isHex, maxUint256, zeroAddress } from "viem";
import type { Address, Hash } from "viem";
import { createApi } from "../src/api/app";
import { readConfig, rpcClient } from "../src/config";
import { fetchBatch, sleep } from "../src/worker/events";
import { commitBatch, Indexer } from "../src/worker/indexer";

function stable(value: unknown) {
  return JSON.stringify(value, (_, field: unknown) => typeof field === "bigint" ? field.toString() : field);
}

function requiredAddress(value: Address | null | undefined): Address {
  assert(value && isAddress(value));
  return value;
}

async function audit(db: Database) {
  const rows = await Promise.all([
    db.select().from(tokens).orderBy(asc(tokens.address)), db.select().from(pools).orderBy(asc(pools.address)),
    db.select().from(swaps).orderBy(asc(swaps.blockNumber), asc(swaps.logIndex)),
    db.select().from(liquidityEvents).orderBy(asc(liquidityEvents.blockNumber), asc(liquidityEvents.logIndex)),
    db.select().from(poolCandles).orderBy(asc(poolCandles.poolAddress), asc(poolCandles.interval), asc(poolCandles.bucketStart)),
    db.select().from(lpPositions).orderBy(asc(lpPositions.id)),
    db.select().from(poolSnapshots).orderBy(asc(poolSnapshots.poolAddress), asc(poolSnapshots.interval), asc(poolSnapshots.bucketStart)),
    db.select().from(poolTicks).orderBy(asc(poolTicks.poolAddress), asc(poolTicks.tick)),
    db.select().from(protocolSnapshots).orderBy(asc(protocolSnapshots.interval), asc(protocolSnapshots.bucketStart)),
  ]);
  return stable(rows);
}

async function bytecode(name: string) {
  const artifact: unknown = await Bun.file(new URL(`../../../packages/contracts/out/${name}.sol/${name}.json`, import.meta.url)).json();
  if (typeof artifact !== "object" || artifact === null || !("bytecode" in artifact) ||
      typeof artifact.bytecode !== "object" || artifact.bytecode === null || !("object" in artifact.bytecode) ||
      !isHex(artifact.bytecode.object)) throw new Error(`Compile the Foundry artifact for ${name} first.`);
  return artifact.bytecode.object;
}

test("duplicate batches and a real Anvil reorg recover the exact fresh replay state", { timeout: 90_000 }, async () => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  assert(adminUrl, "Set TEST_DATABASE_URL to the local PostgreSQL fixture.");
  const dbNames = [`arynx_it_${process.pid}_rollback`, `arynx_it_${process.pid}_fresh`];
  const candidates: string[] = [];
  const cleanup: (() => Promise<unknown>)[] = [];
  const admin = connectDatabase(adminUrl);
  const port = process.env.TEST_ANVIL_PORT || "18546";
  const rpc = `http://127.0.0.1:${port}`;
  const anvil = Bun.spawn(["anvil", "--host", "127.0.0.1", "--port", port, "--chain-id", "31337", "--silent"], {
    stdout: "ignore", stderr: "inherit",
  });
  const client = rpcClient(rpc);
  const control = createTestClient({ mode: "anvil", transport: http(rpc) });
  try {
    let online = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      if (anvil.exitCode !== null) throw new Error("The isolated test Anvil instance exited.");
      try {
        online = await client.getChainId() === 31337;
        if (online) break;
      } catch {
        await sleep(100);
      }
    }
    assert(online, "Isolated Anvil did not start");
    const accounts = await createWalletClient({ transport: http(rpc) }).getAddresses();
    const account = requiredAddress(accounts[0]);
    const wallet = createWalletClient({ account, transport: http(rpc) });
    async function receipt(hash: Promise<Hash>) {
      const mined = await client.waitForTransactionReceipt({ hash: await hash, pollingInterval: 20 });
      assert.equal(mined.status, "success");
      return mined;
    }
    const factory = await receipt(wallet.deployContract({
      chain: null, abi: ArynXFactoryAbi, bytecode: await bytecode("ArynXFactory"), args: [account],
    }));
    const weth = await receipt(wallet.deployContract({ chain: null, abi: MockWETH9Abi, bytecode: await bytecode("MockWETH9") }));
    assert(factory.contractAddress && weth.contractAddress);
    const deployedRouter = await receipt(wallet.deployContract({
      chain: null, abi: ArynXRouterAbi, bytecode: await bytecode("ArynXRouter"),
      args: [factory.contractAddress, weth.contractAddress],
    }));
    const router = requiredAddress(deployedRouter.contractAddress);
    async function testToken(symbol: string, decimals: number, amount: bigint) {
      const token = await receipt(wallet.deployContract({
        chain: null, abi: TestERC20Abi, bytecode: await bytecode("TestERC20"), args: [symbol, symbol, decimals, account, account, amount],
      }));
      const address = requiredAddress(token.contractAddress);
      await receipt(wallet.writeContract({
        chain: null, address, abi: TestERC20Abi, functionName: "approve", args: [router, maxUint256],
      }));
      return address;
    }
    const usd = await testToken("tUSDC", 6, 2_000_000_000_000n);
    const eth = await testToken("tWETH", 18, 500n * 10n ** 18n);
    const deadline = (await client.getBlock()).timestamp + 3_600n;
    await receipt(wallet.writeContract({
      chain: null, address: router, abi: ArynXRouterAbi, functionName: "addLiquidity",
      args: [usd, eth, 1_000_000_000_000n, 250n * 10n ** 18n, 0n, 0n, account, deadline],
    }));
    const pair = await client.readContract({
      address: factory.contractAddress, abi: ArynXFactoryAbi, functionName: "getPair", args: [usd, eth],
    });
    assert.notEqual(pair, zeroAddress);
    const clFactory = await receipt(wallet.deployContract({
      chain: null, abi: CLFactoryAbi, bytecode: await bytecode("CLFactory"),
    }));
    const clFactoryAddress = requiredAddress(clFactory.contractAddress);
    const deployedManager = await receipt(wallet.deployContract({
      chain: null, abi: CLPositionManagerAbi, bytecode: await bytecode("CLPositionManager"), args: [clFactoryAddress],
    }));
    const manager = requiredAddress(deployedManager.contractAddress);
    const usdFirst = usd.toLowerCase() < eth.toLowerCase();
    const sqrt = usdFirst ? priceToSqrtX96(10n ** 18n / 4000n, 6, 18) : priceToSqrtX96(4000n * 10n ** 18n, 18, 6);
    await receipt(wallet.writeContract({
      chain: null, address: clFactoryAddress, abi: CLFactoryAbi, functionName: "createAndInitializePool",
      args: [usd, eth, 3_000, sqrt],
    }));
    const clPool = await client.readContract({
      address: clFactoryAddress, abi: CLFactoryAbi, functionName: "getPool", args: [usd, eth, 3_000],
    });
    assert.notEqual(clPool, zeroAddress);
    const [, tick] = await client.readContract({ address: clPool, abi: CLPoolAbi, functionName: "slot0" });
    const center = Math.floor(tick / 60) * 60;
    for (const asset of [usd, eth]) {
      for (const spender of [manager, clPool]) {
        await receipt(wallet.writeContract({
          chain: null, address: asset, abi: TestERC20Abi, functionName: "approve", args: [spender, maxUint256],
        }));
      }
    }
    const [max0, max1] = usdFirst ? [200_000_000_000n, 50n * 10n ** 18n] : [50n * 10n ** 18n, 200_000_000_000n];
    await receipt(wallet.writeContract({
      chain: null, address: manager, abi: CLPositionManagerAbi, functionName: "mintPosition",
      args: [clPool, center - 1_200, center + 1_200, { max0, max1, min0: 0n, min1: 0n }, account, deadline],
    }));
    const snapshot = await control.snapshot();

    async function openTestDatabase(name: string) {
      await admin.db.execute(sql`create database ${sql.identifier(name)}`);
      candidates.push(name);
      const url = new URL(adminUrl!);
      url.pathname = name;
      const database = connectDatabase(url.toString());
      cleanup.push(database.close);
      await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url)) });
      return { db: database.db, url: url.toString() };
    }
    const rollbackName = dbNames[0];
    const freshName = dbNames[1];
    assert(rollbackName && freshName);
    const { db, url } = await openTestDatabase(rollbackName);
    const config = readConfig({
      CHAIN_ID: "31337", RPC_URL: rpc, DATABASE_URL: url, FACTORY_ADDRESS: factory.contractAddress,
      FACTORY_DEPLOY_BLOCK: factory.blockNumber.toString(), USD_ANCHOR_ADDRESS: usd,
      CL_FACTORY_ADDRESS: clFactoryAddress, CL_POSITION_MANAGER_ADDRESS: manager, CL_DEPLOY_BLOCK: clFactory.blockNumber.toString(),
    });
    const indexer = new Indexer(db, client, config);
    await indexer.verifyDeployment();
    await indexer.step();

    const makeSwap = (amount: bigint, to: Address) => receipt(wallet.writeContract({
      chain: null, address: router, abi: ArynXRouterAbi, functionName: "swapExactTokensForTokens",
      args: [amount, 1n, [usd, eth], to, deadline],
    }));
    const discarded = await makeSwap(1_000_000_000n, account);
    const [before] = await db.select().from(syncCursors);
    assert(before);
    const batch = await fetchBatch(client, config, [pair], discarded.blockNumber, discarded.blockNumber);
    const tip = batch.headers[0];
    assert(tip);
    assert(await commitBatch(db, config, batch.headers, [...batch.events, ...batch.events], tip, before));
    assert.equal((await db.select().from(swaps)).length, 1);
    const deduplicated = await audit(db);
    assert.equal(await commitBatch(db, config, batch.headers, batch.events, tip, before), false);
    assert.equal(await audit(db), deduplicated);

    const makeCLSwap = (amount: bigint) => receipt(wallet.writeContract({
      chain: null, address: clPool, abi: CLPoolAbi, functionName: "swap",
      args: [usdFirst, amount, usdFirst ? MIN_SQRT_RATIO + 1n : MAX_SQRT_RATIO - 1n, 1n, account, deadline],
    }));
    const discardedCL = await makeCLSwap(1_000_000_000n);
    const newOwner = requiredAddress(accounts[1]);
    await receipt(wallet.writeContract({
      chain: null, address: manager, abi: CLPositionManagerAbi, functionName: "transferFrom",
      args: [account, newOwner, 1n],
    }));
    assert.equal((await indexer.step())?.type, "batch");
    const beforeReorg = await db.select().from(lpPositions);
    assert.equal(beforeReorg.find((row) => row.engine === "cl")?.owner, newOwner.toLowerCase());

    await control.revert({ id: snapshot });
    const accepted = await makeSwap(2_000_000_000n, account);
    assert.notEqual(accepted.transactionHash, discarded.transactionHash);
    const acceptedCL = await makeCLSwap(2_000_000_000n);
    assert.notEqual(acceptedCL.transactionHash, discardedCL.transactionHash);
    assert.equal((await indexer.step())?.type, "reorg");
    assert.equal((await db.select().from(swaps)).length, 0);
    assert.equal((await indexer.step())?.type, "batch");

    const swap = (await db.select().from(swaps)).find((row) => row.engine === "v2");
    assert(swap);
    assert.equal(swap.txHash, accepted.transactionHash);
    assert(!(await db.select().from(chainEvents)).some((event) => event.txHash === discarded.transactionHash));
    const poolRows = await db.select().from(pools);
    const row = poolRows.find((pool) => pool.engine === "v2");
    const [reserve0, reserve1] = await client.readContract({ address: pair, abi: ArynXPairAbi, functionName: "getReserves" });
    assert.equal(row?.reserve0, reserve0.toString());
    assert.equal(row?.reserve1, reserve1.toString());
    const clRow = poolRows.find((pool) => pool.engine === "cl");
    const [activePrice, activeTick] = await client.readContract({ address: clPool, abi: CLPoolAbi, functionName: "slot0" });
    assert.equal(clRow?.sqrtPriceX96, activePrice.toString());
    assert.equal(clRow?.currentTick, activeTick);
    const projectedTicks = await db.select().from(poolTicks);
    assert.equal(projectedTicks.length, 2);
    assert.equal(projectedTicks.reduce((total, tickRow) => total + BigInt(tickRow.netLiquidity), 0n), 0n);
    assert.equal((await indexer.status()).lagBlocks, 0n);

    const fresh = await openTestDatabase(freshName);
    const rebuilt = new Indexer(fresh.db, client, { ...config, DATABASE_URL: fresh.url });
    await rebuilt.step();
    assert.equal(await audit(db), await audit(fresh.db));

    const { app } = createApi(db, config, indexer);
    assert.equal((await app.request("/api/health")).status, 200);
    assert.equal((await app.request("/api/transactions?limit=-1")).status, 400);
    const history = await (await app.request("/api/transactions?type=swap")).text();
    assert(history.includes(accepted.transactionHash));
    assert(!history.includes(discarded.transactionHash));
    assert(history.includes(acceptedCL.transactionHash));
    assert(!history.includes(discardedCL.transactionHash));
    const positions = await (await app.request(`/api/positions/${account}`)).text();
    assert(positions.includes('"tokenId":"1"'));
    const ticks = await app.request(`/api/pools/${clPool}/ticks`);
    assert.equal(ticks.status, 200);
  } finally {
    anvil.kill();
    await anvil.exited;
    for (const close of cleanup) await close();
    for (const name of candidates) await admin.db.execute(sql`drop database ${sql.identifier(name)}`);
    await admin.close();
  }
});
