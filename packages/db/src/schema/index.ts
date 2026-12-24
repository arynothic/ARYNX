import { bigint, boolean, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

const chain = () => integer("chain_id").notNull();
const block = (name = "block_number") => bigint(name, { mode: "bigint" }).notNull();
const raw = (name: string) => numeric(name, { precision: 78, scale: 0 });
const usd = (name: string) => numeric(name, { scale: 0, precision: 100 });
const time = (name = "timestamp") => bigint(name, { mode: "bigint" }).notNull();

export const engine = pgEnum("pool_engine", ["v2", "cl"]);
export const liquidityEvent = pgEnum("liquidity_event_type", ["mint", "burn", "collect"]);
export const streamEvent = pgEnum("chain_event", ["pair", "sync", "swap", "mint", "burn", "transfer", "cl_pool", "cl_init", "cl_swap", "cl_mint", "cl_burn", "cl_collect", "nft_mint", "nft_transfer", "nft_increase", "nft_decrease", "nft_collect"]);
export const candleInterval = pgEnum("candle_interval", ["1m", "5m", "15m", "1h", "4h", "1d"]);
export const snapshotInterval = pgEnum("snapshot_interval", ["1h", "1d"]);

export const syncCursors = pgTable("sync_cursors", {
  chainId: chain(),
  contractAddress: text("contract_address").notNull(),
  stream: text("stream").notNull(),
  lastBlock: block("last_block"),
  lastBlockHash: text("last_block_hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [primaryKey({ columns: [table.chainId, table.contractAddress, table.stream] })]);

export const blocks = pgTable("blocks", {
  chainId: chain(),
  blockNumber: block(),
  hash: text("block_hash").notNull(),
  parentHash: text("parent_hash").notNull(),
  timestamp: time(),
}, (table) => [primaryKey({ columns: [table.chainId, table.blockNumber] })]);

export const chainEvents = pgTable("chain_events", {
  chainId: chain(),
  txHash: text("tx_hash").notNull(),
  logIndex: integer("log_index").notNull(),
  blockNumber: block(),
  timestamp: time(),
  address: text("address").notNull(),
  kind: streamEvent("kind").notNull(),
  payload: jsonb("payload").$type<unknown>().notNull(),
}, (table) => [
  primaryKey({ columns: [table.chainId, table.txHash, table.logIndex] }),
  index("chain_events_block_order").on(table.chainId, table.blockNumber, table.logIndex),
]);

export const tokens = pgTable("tokens", {
  chainId: chain(),
  address: text("address").notNull(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  decimals: integer("decimals").notNull(),
  isUsdAnchor: boolean("is_usd_anchor").notNull().default(false),
  logoUri: text("logo_uri"),
  priceUsd: usd("price_usd"),
  priceUpdatedAt: bigint("price_updated_at", { mode: "bigint" }),
}, (table) => [primaryKey({ columns: [table.chainId, table.address] })]);

export const pools = pgTable("pools", {
  chainId: chain(),
  address: text("address").notNull(),
  engine: engine("engine").notNull(),
  token0: text("token0").notNull(),
  token1: text("token1").notNull(),
  feeBps: integer("fee_bps").notNull(),
  tickSpacing: integer("tick_spacing"),
  createdBlock: block("created_block"),
  createdTx: text("created_tx").notNull(),
  reserve0: raw("reserve0").notNull().default("0"),
  reserve1: raw("reserve1").notNull().default("0"),
  sqrtPriceX96: raw("sqrt_price_x96"),
  currentTick: integer("current_tick"),
  activeLiquidity: raw("active_liquidity"),
  totalSupply: raw("total_supply").notNull().default("0"),
  tvlUsd: usd("tvl_usd"),
  volume24hUsd: usd("volume_24h_usd"),
  fees24hUsd: usd("fees_24h_usd"),
  apr24h: usd("apr_24h"),
}, (table) => [primaryKey({ columns: [table.chainId, table.address] })]);

export const swaps = pgTable("swaps", {
  chainId: chain(),
  txHash: text("tx_hash").notNull(),
  logIndex: integer("log_index").notNull(),
  poolAddress: text("pool_address").notNull(),
  engine: engine("engine").notNull(),
  blockNumber: block(),
  timestamp: time(),
  sender: text("sender").notNull(),
  recipient: text("recipient").notNull(),
  txSender: text("tx_sender").notNull(),
  amount0In: raw("amount0_in").notNull(),
  amount1In: raw("amount1_in").notNull(),
  amount0Out: raw("amount0_out").notNull(),
  amount1Out: raw("amount1_out").notNull(),
  amount0Signed: raw("amount0_signed").notNull(),
  amount1Signed: raw("amount1_signed").notNull(),
  feeAmount0: raw("fee_amount0").notNull(),
  feeAmount1: raw("fee_amount1").notNull(),
  priceAfter: usd("price_after"),
  volumeUsd: usd("volume_usd"),
  feeUsd: usd("fee_usd"),
}, (table) => [
  primaryKey({ columns: [table.chainId, table.txHash, table.logIndex] }),
  index("swaps_pool_recent").on(table.chainId, table.poolAddress, table.timestamp.desc()),
  index("swaps_sender_recent").on(table.chainId, table.txSender, table.timestamp.desc()),
]);

export const liquidityEvents = pgTable("liquidity_events", {
  chainId: chain(),
  txHash: text("tx_hash").notNull(),
  logIndex: integer("log_index").notNull(),
  poolAddress: text("pool_address").notNull(),
  engine: engine("engine").notNull(),
  eventType: liquidityEvent("event_type").notNull(),
  owner: text("owner").notNull(),
  tokenId: raw("token_id"),
  tickLower: integer("tick_lower"),
  tickUpper: integer("tick_upper"),
  liquidityDelta: raw("liquidity_delta"),
  amount0: raw("amount0").notNull(),
  amount1: raw("amount1").notNull(),
  valueUsd: usd("value_usd"),
  blockNumber: block(),
  timestamp: time(),
  sender: text("sender").notNull(),
}, (table) => [
  primaryKey({ columns: [table.chainId, table.txHash, table.logIndex] }),
  index("liquidity_pool_recent").on(table.chainId, table.poolAddress, table.timestamp.desc()),
  index("liquidity_owner_recent").on(table.chainId, table.owner, table.timestamp.desc()),
]);

export const lpPositions = pgTable("lp_positions", {
  chainId: chain(),
  id: text("id").notNull(),
  poolAddress: text("pool_address").notNull(),
  engine: engine("engine").notNull(),
  owner: text("owner").notNull(),
  tokenId: raw("token_id"),
  tickLower: integer("tick_lower"),
  tickUpper: integer("tick_upper"),
  liquidity: raw("liquidity").notNull(),
  deposited0: raw("deposited0"),
  deposited1: raw("deposited1"),
  entryPrice: usd("entry_price"),
  entryUsd: usd("entry_usd"),
  earnedFee0: raw("earned_fee0").notNull().default("0"),
  earnedFee1: raw("earned_fee1").notNull().default("0"),
  unclaimedFee0: raw("unclaimed_fee0"),
  unclaimedFee1: raw("unclaimed_fee1"),
  collectedFee0: raw("collected_fee0"),
  collectedFee1: raw("collected_fee1"),
}, (table) => [
  primaryKey({ columns: [table.chainId, table.id] }),
  index("positions_owner").on(table.chainId, table.owner),
]);

export const poolCandles = pgTable("pool_candles", {
  chainId: chain(),
  poolAddress: text("pool_address").notNull(),
  interval: candleInterval("interval").notNull(),
  bucketStart: time("bucket_start"),
  open: usd("open").notNull(),
  high: usd("high").notNull(),
  low: usd("low").notNull(),
  close: usd("close").notNull(),
  volumeUsd: usd("volume_usd"),
  feesUsd: usd("fees_usd"),
  txCount: integer("tx_count").notNull(),
}, (table) => [primaryKey({ columns: [table.chainId, table.poolAddress, table.interval, table.bucketStart] })]);

export const poolSnapshots = pgTable("pool_snapshots", {
  chainId: chain(),
  poolAddress: text("pool_address").notNull(),
  interval: snapshotInterval("interval").notNull(),
  bucketStart: time("bucket_start"),
  reserve0: raw("reserve0").notNull(),
  reserve1: raw("reserve1").notNull(),
  tvlUsd: usd("tvl_usd"),
  volumeUsd: usd("volume_usd"),
  feesUsd: usd("fees_usd"),
  txCount: integer("tx_count").notNull(),
}, (table) => [primaryKey({ columns: [table.chainId, table.poolAddress, table.interval, table.bucketStart] })]);

export const protocolSnapshots = pgTable("protocol_snapshots", {
  chainId: chain(),
  interval: snapshotInterval("interval").notNull(),
  bucketStart: time("bucket_start"),
  tvlUsd: usd("tvl_usd"),
  volumeUsd: usd("volume_usd"),
  feesUsd: usd("fees_usd"),
  txCount: integer("tx_count").notNull(),
  activePools: integer("active_pools").notNull(),
}, (table) => [primaryKey({ columns: [table.chainId, table.interval, table.bucketStart] })]);

export const arbitrageOpportunities = pgTable("arbitrage_opportunities", {
  id: text("id").primaryKey(),
  chainId: chain(),
  detectedAt: time("detected_at"),
  blockNumber: block(),
  strategy: text("strategy").notNull(),
  route: jsonb("route_json").$type<unknown>().notNull(),
  optimalAmountIn: raw("optimal_amount_in").notNull(),
  inputToken: text("input_token").notNull(),
  grossProfitUsd: usd("gross_profit_usd"),
  swapFeesUsd: usd("swap_fees_usd"),
  estimatedGasUsd: usd("estimated_gas_usd"),
  netProfitUsd: usd("net_profit_usd"),
  spreadBps: integer("spread_bps"),
  isProfitable: boolean("is_profitable").notNull(),
  status: text("status").notNull(),
}, (table) => [index("arbitrage_profitable_recent").on(table.chainId, table.isProfitable, table.detectedAt.desc())]);

export const poolTicks = pgTable("pool_ticks", {
  chainId: chain(),
  poolAddress: text("pool_address").notNull(),
  tick: integer("tick").notNull(),
  grossLiquidity: raw("gross_liquidity").notNull(),
  netLiquidity: raw("net_liquidity").notNull(),
}, (table) => [primaryKey({ columns: [table.chainId, table.poolAddress, table.tick] })]);
