ALTER TABLE "shop_order_items" ADD COLUMN "returned_quantity" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "refunded_cents" integer DEFAULT 0 NOT NULL;