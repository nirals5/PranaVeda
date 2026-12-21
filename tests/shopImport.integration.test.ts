import 'dotenv/config';
import { eq, like, not } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '../api/_lib/db.js';
import { loadShopRows, publicShop } from '../api/_lib/shop.js';
import type { ShopLibrary } from '../db/shop/parse.js';
import { writeShopLibrary } from '../db/shop/write.js';

// KAN-39 against the real database: stock kept between imports, products
// dropped from the sheet made inactive, and /api/shop's reads.
//
// An import replaces the whole product list, so this runs only when the shop
// tables hold nothing but this test's own rows (ids starting "vitest-").
// Skipped with no database, or once a real Shop Library has been imported.

const hasDb = !!(process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL);
const { shopCategories, shopImports, shopProductImages, shopProducts, shopVariants } = schema;
const RECORD = { fileName: 'vitest-shop.xlsx', fileSha256: 'vitest', warnings: [] };

async function onlyTestRows(): Promise<boolean> {
  if (!hasDb) return false;
  try {
    const others = await getDb().select({ id: shopProducts.id }).from(shopProducts).where(not(like(shopProducts.id, 'vitest-%'))).limit(1);
    return others.length === 0;
  } catch {
    return false; // tables not migrated
  }
}

const library = (over: Partial<ShopLibrary> = {}): ShopLibrary => ({
  categories: [{ id: 'vitest-bags', name: 'Bags', sortOrder: 1 }],
  products: [
    { id: 'vitest-leo', name: 'Leo bag', categoryId: 'vitest-bags', description: null, active: true, sortOrder: 1 },
    { id: 'vitest-om', name: 'Om bag', categoryId: 'vitest-bags', description: null, active: true, sortOrder: 2 },
  ],
  variants: [
    { sku: 'VITEST-LEO', productId: 'vitest-leo', option: null, priceCents: 5200, compareAtCents: null, sheetStock: 10, costCents: 2200, supplierSku: 'SK', weightGrams: null, active: true, position: 1 },
    { sku: 'VITEST-OM', productId: 'vitest-om', option: null, priceCents: 5500, compareAtCents: null, sheetStock: 5, costCents: null, supplierSku: null, weightGrams: null, active: true, position: 2 },
  ],
  images: [{ productId: 'vitest-leo', url: 'https://media.pranaveda.app/shop/vitest-leo.webp', altText: 'Leo', position: 1, option: null }],
  ...over,
});

const stockOf = async (sku: string) =>
  (await getDb().select({ n: shopVariants.stockOnHand }).from(shopVariants).where(eq(shopVariants.sku, sku)))[0]?.n;

async function cleanUp() {
  const db = getDb();
  await db.delete(shopProductImages).where(like(shopProductImages.productId, 'vitest-%'));
  await db.delete(shopVariants).where(like(shopVariants.sku, 'VITEST-%'));
  await db.delete(shopProducts).where(like(shopProducts.id, 'vitest-%'));
  await db.delete(shopCategories).where(like(shopCategories.id, 'vitest-%'));
  await db.delete(shopImports).where(eq(shopImports.fileName, RECORD.fileName));
}

const runnable = await onlyTestRows();

describe.skipIf(!runnable)('Shop Library import, real database', () => {
  beforeAll(cleanUp);
  afterAll(cleanUp);

  it('keeps sales made between imports, and takes a changed sheet number', async () => {
    await writeShopLibrary(getDb(), library(), RECORD);
    expect(await stockOf('VITEST-LEO')).toBe(10);

    // Three sell (KAN-50 will do this at checkout).
    await getDb().update(shopVariants).set({ stockOnHand: 7 }).where(eq(shopVariants.sku, 'VITEST-LEO'));

    await writeShopLibrary(getDb(), library(), RECORD);
    expect(await stockOf('VITEST-LEO')).toBe(7);

    const delivered = library();
    delivered.variants[0] = { ...delivered.variants[0], sheetStock: 20 };
    await writeShopLibrary(getDb(), delivered, RECORD);
    expect(await stockOf('VITEST-LEO')).toBe(20);
  });

  it('makes a product dropped from the sheet inactive instead of deleting it', async () => {
    const lib = library();
    await writeShopLibrary(getDb(), { ...lib, products: lib.products.slice(0, 1), variants: lib.variants.slice(0, 1) }, RECORD);
    const [om] = await getDb().select({ active: shopProducts.active }).from(shopProducts).where(eq(shopProducts.id, 'vitest-om'));
    expect(om.active).toBe(false);
    const [omVariant] = await getDb().select({ active: shopVariants.active }).from(shopVariants).where(eq(shopVariants.sku, 'VITEST-OM'));
    expect(omVariant.active).toBe(false);
  });

  it('serves only active products, without cost, through the shop read', async () => {
    await writeShopLibrary(getDb(), library(), RECORD);
    const shop = publicShop(await loadShopRows());
    expect(shop.products.map((p) => p.id)).toEqual(['vitest-leo', 'vitest-om']);
    expect(shop.products[0].images).toEqual([{ url: 'https://media.pranaveda.app/shop/vitest-leo.webp', alt: 'Leo' }]);
    expect(JSON.stringify(shop)).not.toContain('2200');
  });

  it('records each import', async () => {
    const { importId, counts } = await writeShopLibrary(getDb(), library(), RECORD);
    expect(importId).toBeGreaterThan(0);
    expect(counts).toEqual({ categories: 1, products: 2, variants: 2, images: 1 });
  });
});
