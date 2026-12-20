CREATE TABLE "decisions" (
	"item_id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"caption" text,
	"note" text,
	"schedule_at" timestamp with time zone,
	"tweet_url" text,
	"x_tweet_id" text,
	"error" text,
	"version" integer,
	"request_id" text,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" text PRIMARY KEY NOT NULL,
	"num" integer,
	"batch" text,
	"title" text DEFAULT '' NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"alts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"numbers" text DEFAULT '' NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'still' NOT NULL,
	"aspect" double precision,
	"media" text,
	"thumb" text,
	"version" integer DEFAULT 0 NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"quote" jsonb,
	"created" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"deferred_at" timestamp with time zone,
	"restored_at" timestamp with time zone,
	"thread_id" text
);
--> statement-breakpoint
CREATE TABLE "kv" (
	"k" text PRIMARY KEY NOT NULL,
	"v" jsonb,
	"at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "media" (
	"key" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"content_type" text NOT NULL,
	"size" bigint,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "requests" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"item_id" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text NOT NULL,
	"result" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"run_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"schedule_mode" text,
	"idempotency_key" text,
	"lock_token" text,
	"claimed_at" timestamp with time zone,
	"posted_at" timestamp with time zone,
	"x_tweet_id" text,
	"x_media_ids" jsonb
);
--> statement-breakpoint
CREATE TABLE "threads" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text,
	"batch" text,
	"parts" jsonb NOT NULL,
	"status" text NOT NULL,
	"request_id" text,
	"url" text,
	"version" integer DEFAULT 1 NOT NULL,
	"deferred_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "x_posts" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"part_index" integer DEFAULT 0 NOT NULL,
	"caption_hash" text NOT NULL,
	"status" text NOT NULL,
	"tweet_id" text,
	"url" text,
	"num" integer,
	"dry" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "decisions_request" ON "decisions" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "items_created" ON "items" USING btree ("created");--> statement-breakpoint
CREATE INDEX "requests_status" ON "requests" USING btree ("status","run_at");--> statement-breakpoint
CREATE UNIQUE INDEX "requests_idempotency" ON "requests" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "threads_status" ON "threads" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "x_posts_part" ON "x_posts" USING btree ("request_id","part_index");--> statement-breakpoint
CREATE INDEX "x_posts_caption" ON "x_posts" USING btree ("caption_hash");