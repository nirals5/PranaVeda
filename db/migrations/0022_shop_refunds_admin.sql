CREATE TABLE "shop_refunds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"reason" text NOT NULL,
	"note" text NOT NULL,
	"requested_by" text NOT NULL,
	"approved_by" text,
	"status" text NOT NULL,
	"decided_at" timestamp with time zone,
	"stripe_refund_id" text,
	"confirmed" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shop_refunds" ADD CONSTRAINT "shop_refunds_order_id_shop_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."shop_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shop_refunds_order_idx" ON "shop_refunds" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "shop_refunds_status_idx" ON "shop_refunds" USING btree ("status");