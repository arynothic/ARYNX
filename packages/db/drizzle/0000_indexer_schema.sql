CREATE TYPE "public"."candle_interval" AS ENUM('1m', '5m', '15m', '1h', '4h', '1d');--> statement-breakpoint
CREATE TYPE "public"."pool_engine" AS ENUM('v2', 'cl');--> statement-breakpoint
CREATE TYPE "public"."liquidity_event_type" AS ENUM('mint', 'burn', 'collect');--> statement-breakpoint
CREATE TYPE "public"."snapshot_interval" AS ENUM('1h', '1d');--> statement-breakpoint
CREATE TYPE "public"."chain_event" AS ENUM('pair', 'sync', 'swap', 'mint', 'burn', 'transfer');--> statement-breakpoint
CREATE TABLE "arbitrage_opportunities" (
	"id" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"detected_at" bigint NOT NULL,
	"block_number" bigint NOT NULL,
	"strategy" text NOT NULL,
	"route_json" jsonb NOT NULL,
	"optimal_amount_in" numeric(78, 0) NOT NULL,
	"input_token" text NOT NULL,
	"gross_profit_usd" numeric(100, 0),
	"swap_fees_usd" numeric(100, 0),
	"estimated_gas_usd" numeric(100, 0),
	"net_profit_usd" numeric(100, 0),
	"spread_bps" integer,
	"is_profitable" boolean NOT NULL,
	"status" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blocks" (
	"chain_id" integer NOT NULL,
	"block_number" bigint NOT NULL,
	"block_hash" text NOT NULL,
	"parent_hash" text NOT NULL,
	"timestamp" bigint NOT NULL,
	CONSTRAINT "blocks_chain_id_block_number_pk" PRIMARY KEY("chain_id","block_number")
);
--> statement-breakpoint
CREATE TABLE "chain_events" (
	"chain_id" integer NOT NULL,
	"tx_hash" text NOT NULL,
	"log_index" integer NOT NULL,
	"block_number" bigint NOT NULL,
	"timestamp" bigint NOT NULL,
	"address" text NOT NULL,
	"kind" "chain_event" NOT NULL,
	"payload" jsonb NOT NULL,
	CONSTRAINT "chain_events_chain_id_tx_hash_log_index_pk" PRIMARY KEY("chain_id","tx_hash","log_index")
);
--> statement-breakpoint
CREATE TABLE "liquidity_events" (
	"chain_id" integer NOT NULL,
	"tx_hash" text NOT NULL,
	"log_index" integer NOT NULL,
	"pool_address" text NOT NULL,
	"engine" "pool_engine" NOT NULL,
	"event_type" "liquidity_event_type" NOT NULL,
	"owner" text NOT NULL,
	"token_id" numeric(78, 0),
	"tick_lower" integer,
	"tick_upper" integer,
	"liquidity_delta" numeric(78, 0),
	"amount0" numeric(78, 0) NOT NULL,
	"amount1" numeric(78, 0) NOT NULL,
	"value_usd" numeric(100, 0),
	"block_number" bigint NOT NULL,
	"timestamp" bigint NOT NULL,
	"sender" text NOT NULL,
	CONSTRAINT "liquidity_events_chain_id_tx_hash_log_index_pk" PRIMARY KEY("chain_id","tx_hash","log_index")
);
--> statement-breakpoint
CREATE TABLE "lp_positions" (
	"chain_id" integer NOT NULL,
	"id" text NOT NULL,
	"pool_address" text NOT NULL,
	"engine" "pool_engine" NOT NULL,
	"owner" text NOT NULL,
	"token_id" numeric(78, 0),
	"tick_lower" integer,
	"tick_upper" integer,
	"liquidity" numeric(78, 0) NOT NULL,
	"deposited0" numeric(78, 0),
	"deposited1" numeric(78, 0),
	"entry_price" numeric(100, 0),
	"entry_usd" numeric(100, 0),
	"unclaimed_fee0" numeric(78, 0),
	"unclaimed_fee1" numeric(78, 0),
	"collected_fee0" numeric(78, 0),
	"collected_fee1" numeric(78, 0),
	CONSTRAINT "lp_positions_chain_id_id_pk" PRIMARY KEY("chain_id","id")
);
--> statement-breakpoint
CREATE TABLE "pool_candles" (
	"chain_id" integer NOT NULL,
	"pool_address" text NOT NULL,
	"interval" "candle_interval" NOT NULL,
	"bucket_start" bigint NOT NULL,
	"open" numeric(100, 0) NOT NULL,
	"high" numeric(100, 0) NOT NULL,
	"low" numeric(100, 0) NOT NULL,
	"close" numeric(100, 0) NOT NULL,
	"volume_usd" numeric(100, 0),
	"fees_usd" numeric(100, 0),
	"tx_count" integer NOT NULL,
	CONSTRAINT "pool_candles_chain_id_pool_address_interval_bucket_start_pk" PRIMARY KEY("chain_id","pool_address","interval","bucket_start")
);
--> statement-breakpoint
CREATE TABLE "pool_snapshots" (
	"chain_id" integer NOT NULL,
	"pool_address" text NOT NULL,
	"interval" "snapshot_interval" NOT NULL,
	"bucket_start" bigint NOT NULL,
	"reserve0" numeric(78, 0) NOT NULL,
	"reserve1" numeric(78, 0) NOT NULL,
	"tvl_usd" numeric(100, 0),
	"volume_usd" numeric(100, 0),
	"fees_usd" numeric(100, 0),
	"tx_count" integer NOT NULL,
	CONSTRAINT "pool_snapshots_chain_id_pool_address_interval_bucket_start_pk" PRIMARY KEY("chain_id","pool_address","interval","bucket_start")
);
--> statement-breakpoint
CREATE TABLE "pools" (
	"chain_id" integer NOT NULL,
	"address" text NOT NULL,
	"engine" "pool_engine" NOT NULL,
	"token0" text NOT NULL,
	"token1" text NOT NULL,
	"fee_bps" integer NOT NULL,
	"tick_spacing" integer,
	"created_block" bigint NOT NULL,
	"created_tx" text NOT NULL,
	"reserve0" numeric(78, 0) DEFAULT '0' NOT NULL,
	"reserve1" numeric(78, 0) DEFAULT '0' NOT NULL,
	"sqrt_price_x96" numeric(78, 0),
	"current_tick" integer,
	"active_liquidity" numeric(78, 0),
	"total_supply" numeric(78, 0) DEFAULT '0' NOT NULL,
	"tvl_usd" numeric(100, 0),
	"volume_24h_usd" numeric(100, 0),
	"fees_24h_usd" numeric(100, 0),
	"apr_24h" numeric(100, 0),
	CONSTRAINT "pools_chain_id_address_pk" PRIMARY KEY("chain_id","address")
);
--> statement-breakpoint
CREATE TABLE "protocol_snapshots" (
	"chain_id" integer NOT NULL,
	"interval" "snapshot_interval" NOT NULL,
	"bucket_start" bigint NOT NULL,
	"tvl_usd" numeric(100, 0),
	"volume_usd" numeric(100, 0),
	"fees_usd" numeric(100, 0),
	"tx_count" integer NOT NULL,
	"active_pools" integer NOT NULL,
	CONSTRAINT "protocol_snapshots_chain_id_interval_bucket_start_pk" PRIMARY KEY("chain_id","interval","bucket_start")
);
--> statement-breakpoint
CREATE TABLE "swaps" (
	"chain_id" integer NOT NULL,
	"tx_hash" text NOT NULL,
	"log_index" integer NOT NULL,
	"pool_address" text NOT NULL,
	"engine" "pool_engine" NOT NULL,
	"block_number" bigint NOT NULL,
	"timestamp" bigint NOT NULL,
	"sender" text NOT NULL,
	"recipient" text NOT NULL,
	"tx_sender" text NOT NULL,
	"amount0_in" numeric(78, 0) NOT NULL,
	"amount1_in" numeric(78, 0) NOT NULL,
	"amount0_out" numeric(78, 0) NOT NULL,
	"amount1_out" numeric(78, 0) NOT NULL,
	"amount0_signed" numeric(78, 0) NOT NULL,
	"amount1_signed" numeric(78, 0) NOT NULL,
	"fee_amount0" numeric(78, 0) NOT NULL,
	"fee_amount1" numeric(78, 0) NOT NULL,
	"price_after" numeric(100, 0),
	"volume_usd" numeric(100, 0),
	"fee_usd" numeric(100, 0),
	CONSTRAINT "swaps_chain_id_tx_hash_log_index_pk" PRIMARY KEY("chain_id","tx_hash","log_index")
);
--> statement-breakpoint
CREATE TABLE "sync_cursors" (
	"chain_id" integer NOT NULL,
	"contract_address" text NOT NULL,
	"stream" text NOT NULL,
	"last_block" bigint NOT NULL,
	"last_block_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_cursors_chain_id_contract_address_stream_pk" PRIMARY KEY("chain_id","contract_address","stream")
);
--> statement-breakpoint
CREATE TABLE "tokens" (
	"chain_id" integer NOT NULL,
	"address" text NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"decimals" integer NOT NULL,
	"is_usd_anchor" boolean DEFAULT false NOT NULL,
	"logo_uri" text,
	"price_usd" numeric(100, 0),
	"price_updated_at" bigint,
	CONSTRAINT "tokens_chain_id_address_pk" PRIMARY KEY("chain_id","address")
);
--> statement-breakpoint
CREATE INDEX "arbitrage_profitable_recent" ON "arbitrage_opportunities" USING btree ("chain_id","is_profitable","detected_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "chain_events_block_order" ON "chain_events" USING btree ("chain_id","block_number","log_index");--> statement-breakpoint
CREATE INDEX "liquidity_pool_recent" ON "liquidity_events" USING btree ("chain_id","pool_address","timestamp" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "liquidity_owner_recent" ON "liquidity_events" USING btree ("chain_id","owner","timestamp" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "positions_owner" ON "lp_positions" USING btree ("chain_id","owner");--> statement-breakpoint
CREATE INDEX "swaps_pool_recent" ON "swaps" USING btree ("chain_id","pool_address","timestamp" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "swaps_sender_recent" ON "swaps" USING btree ("chain_id","tx_sender","timestamp" DESC NULLS LAST);