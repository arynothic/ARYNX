ALTER TYPE "public"."chain_event" ADD VALUE 'cl_pool';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'cl_init';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'cl_swap';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'cl_mint';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'cl_burn';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'cl_collect';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'nft_mint';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'nft_transfer';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'nft_increase';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'nft_decrease';--> statement-breakpoint
ALTER TYPE "public"."chain_event" ADD VALUE 'nft_collect';--> statement-breakpoint
CREATE TABLE "pool_ticks" (
	"chain_id" integer NOT NULL,
	"pool_address" text NOT NULL,
	"tick" integer NOT NULL,
	"gross_liquidity" numeric(78, 0) NOT NULL,
	"net_liquidity" numeric(78, 0) NOT NULL,
	CONSTRAINT "pool_ticks_chain_id_pool_address_tick_pk" PRIMARY KEY("chain_id","pool_address","tick")
);
