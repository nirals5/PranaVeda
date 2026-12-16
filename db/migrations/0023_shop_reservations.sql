CREATE TABLE "shop_reservations" (
	"id" serial PRIMARY KEY NOT NULL,
	"number" text GENERATED ALWAYS AS ('R-' || (id + 1000)) STORED,
	"sku" text NOT NULL,
	"product_name" text NOT NULL,
	"option" text,
	"price_cents" integer NOT NULL,
	"quantity" integer NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_by" text
);
--> statement-breakpoint
CREATE INDEX "shop_reservations_status_idx" ON "shop_reservations" USING btree ("status","updated_at");