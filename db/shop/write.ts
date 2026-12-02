import { notInArray, sql } from 'drizzle-orm';
import type { NeonHttpDatabase } from 'drizzle-orm/neon-http';
import * as schema from '../schema.js';
import { chunks, replaceAll, type ImportRecord } from '../food/write.js';
import type { ShopLibrary } from './parse.js';

const { shopCategories, shopImports, shopProductImages, shopProducts, shopVariants } = schema;

type Db = NeonHttpDatabase<typeof schema>;

// Makes the shop's product tables match the sheet, in one transaction (Neon
// runs a batch as one). Only product tables are touched; orders (KAN-50) never
// are. Products and variants missing from the sheet are made inactive, not
// deleted, so an order can always point at what was bought.
//
// Stock follows nextStock in parse.ts: stock_on_hand is reset to the sheet's
// number only when that number changed since the last import, so units sold
// in between aren't put back.
export async function writeShopLibrary(db: Db, lib: ShopLibrary, record: ImportRecord) {
  const counts = {
    categories: lib.categories.length,
    products: lib.products.length,
    variants: lib.variants.length,
    images: lib.images.length,
  };

  const statements = [
    ...chunks(lib.categories).map((rows) =>
      db.insert(shopCategories).values(rows).onConflictDoUpdate({ target: shopCategories.id, set: replaceAll(shopCategories, ['id']) })
    ),
    db.delete(shopCategories).where(notInArray(shopCategories.id, lib.categories.map((c) => c.id))),

    ...chunks(lib.products.map((p) => ({ ...p, updatedAt: sql`now()` }))).map((rows) =>
      db.insert(shopProducts).values(rows).onConflictDoUpdate({ target: shopProducts.id, set: replaceAll(shopProducts, ['id']) })
    ),
    db
      .update(shopProducts)
      .set({ active: false, updatedAt: sql`now()` })
      .where(notInArray(shopProducts.id, lib.products.map((p) => p.id))),

    ...chunks(lib.variants.map((v) => ({ ...v, stockOnHand: v.sheetStock, updatedAt: sql`now()` }))).map((rows) =>
      db
        .insert(shopVariants)
        .values(rows)
        .onConflictDoUpdate({
          target: shopVariants.sku,
          set: {
            // held_quantity belongs to open checkouts (KAN-50), never the sheet.
            ...replaceAll(shopVariants, ['sku', 'stockOnHand', 'heldQuantity']),
            stockOnHand: sql`case when ${shopVariants.sheetStock} is distinct from excluded.sheet_stock then excluded.stock_on_hand else ${shopVariants.stockOnHand} end`,
          },
        })
    ),
    db
      .update(shopVariants)
      .set({ active: false, updatedAt: sql`now()` })
      .where(notInArray(shopVariants.sku, lib.variants.map((v) => v.sku))),

    db.delete(shopProductImages),
    ...chunks(lib.images).map((rows) => db.insert(shopProductImages).values(rows)),

    db.insert(shopImports).values({ ...record, counts }).returning({ id: shopImports.id }),
  ] as const;

  const results = await db.batch(statements as unknown as Parameters<Db['batch']>[0]);
  const [{ id }] = results[results.length - 1] as { id: number }[];
  return { importId: id, counts };
}
