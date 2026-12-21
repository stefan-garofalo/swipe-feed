CREATE TABLE "rejection_reasons" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"settlement_note" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "rejection_reasons_item" ON "rejection_reasons" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "rejection_reasons_status" ON "rejection_reasons" USING btree ("status","created_at");