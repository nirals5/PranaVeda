import 'dotenv/config';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb, schema } from '../api/_lib/db.js';
import { dbReserveStore as store, type ReserveRequest } from '../api/_lib/shopReserve.js';
import { nextStock } from '../db/shop/parse.js';

// KAN-68 against the real database: a reservation takes the stock in one
// step, the last unit goes to one shopper only, Cancel gives it back once.
// Uses its own vitest- product and reservations, removed after. Skipped when
// no database is configured or the table isn't migrated.

const hasDb = !!(process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL);
const { shopProducts, shopVariants, shopReservations } = schema;

const SKU = 'VITEST-RSV';
const PRODUCT = 'vitest-rsv-bag';
const ask = (over: Partial<ReserveRequest> = {}): ReserveRequest => ({ sku: SKU, quantity: 1, name: 'Vitest Shopper', email: 'vitest-rsv@example.com', note: null, ...over });
const variantRow = async () => (await getDb().select().from(shopVariants).where(eq(shopVariants.sku, SKU)))[0];

async function tableReady() {
  if (!hasDb) return false;
  try {
    await getDb().select({ id: shopReservations.id }).from(shopReservations).limit(1);
    return true;
  } catch {
    return false;
  }
}
const runnable = await tableReady();

async function cleanUp() {
  const db = getDb();
  await db.delete(shopReservations).where(like(shopReservations.sku, 'VITEST-%'));
  await db.delete(shopVariants).where(eq(shopVariants.sku, SKU));
  await db.delete(shopProducts).where(eq(shopProducts.id, PRODUCT));
}

describe.skipIf(!runnable)('Christmas reservations, real database', () => {
  beforeAll(cleanUp);
  afterAll(cleanUp);
  beforeEach(async () => {
    await cleanUp();
    await getDb().insert(shopProducts).values({ id: PRODUCT, name: 'Vitest bag', categoryId: 'bags', active: true, sortOrder: 1 });
    await getDb().insert(shopVariants).values({ sku: SKU, productId: PRODUCT, option: 'Blue', priceCents: 5500, sheetStock: 3, stockOnHand: 3, active: true, position: 1 });
  });

  it('takes the stock and saves the reservation at the shop’s price', async () => {
    const made = await store.reserve(ask({ quantity: 2, note: 'Gift wrap' }));
    expect(made).toMatchObject({ sku: SKU, productName: 'Vitest bag', option: 'Blue', priceCents: 5500, quantity: 2, name: 'Vitest Shopper', email: 'vitest-rsv@example.com', note: 'Gift wrap', status: 'open' });
    expect(typeof made === 'object' && made.number).toMatch(/^R-\d{4,}$/);
    expect((await variantRow()).stockOnHand).toBe(1);
  });

  it('gives the last unit to one shopper only', async () => {
    await getDb().update(shopVariants).set({ stockOnHand: 1 }).where(eq(shopVariants.sku, SKU));
    const results = await Promise.all([store.reserve(ask()), store.reserve(ask({ email: 'other@example.com' }))]);
    expect(results.filter((r) => typeof r === 'object')).toHaveLength(1);
    expect(results).toContain('sold_out');
    expect((await variantRow()).stockOnHand).toBe(0);
  });

  it('counts open checkouts’ holds, and refuses more than is left', async () => {
    await getDb().update(shopVariants).set({ heldQuantity: 2 }).where(eq(shopVariants.sku, SKU));
    expect(await store.reserve(ask({ quantity: 2 }))).toBe('sold_out');
    expect(typeof (await store.reserve(ask({ quantity: 1 })))).toBe('object');
    expect((await variantRow()).stockOnHand).toBe(2);
  });

  it('refuses an unknown or inactive item', async () => {
    expect(await store.reserve(ask({ sku: 'VITEST-NOPE' }))).toBe('unknown');
    await getDb().update(shopProducts).set({ active: false }).where(eq(shopProducts.id, PRODUCT));
    expect(await store.reserve(ask())).toBe('unknown');
    expect((await variantRow()).stockOnHand).toBe(3);
  });

  it('puts the stock back on Cancel, once; Done keeps it off', async () => {
    const a = await store.reserve(ask({ quantity: 2 }));
    const b = await store.reserve(ask());
    if (typeof a !== 'object' || typeof b !== 'object') throw new Error('not reserved');
    expect((await variantRow()).stockOnHand).toBe(0);

    expect(await store.setStatus(a.number, 'cancelled', 'owner@example.com')).toMatchObject({ number: a.number, status: 'cancelled', handledBy: 'owner@example.com' });
    expect(await store.setStatus(a.number, 'cancelled', 'owner@example.com')).toBe('not_open');
    expect((await variantRow()).stockOnHand).toBe(2);

    expect(await store.setStatus(b.number, 'done', 'owner@example.com')).toMatchObject({ status: 'done' });
    expect(await store.setStatus(b.number, 'cancelled', 'owner@example.com')).toBe('not_open');
    expect((await variantRow()).stockOnHand).toBe(2);

    expect(await store.setStatus('R-999999999', 'done', 'owner@example.com')).toBe('not_found');
  });

  it('lists reservations, and deletes done and cancelled ones after 30 days', async () => {
    const old = await store.reserve(ask());
    const recent = await store.reserve(ask());
    const open = await store.reserve(ask());
    if (typeof old !== 'object' || typeof recent !== 'object' || typeof open !== 'object') throw new Error('not reserved');
    await store.setStatus(old.number, 'done', 'owner@example.com');
    await store.setStatus(recent.number, 'cancelled', 'owner@example.com');
    const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    await getDb().update(shopReservations).set({ updatedAt: longAgo }).where(eq(shopReservations.number, old.number));
    await getDb().update(shopReservations).set({ updatedAt: longAgo, createdAt: longAgo }).where(eq(shopReservations.number, open.number));

    await store.cleanup();
    const left = (await store.list()).filter((r) => r.sku === SKU).map((r) => r.number);
    expect(left).toContain(recent.number);
    expect(left).toContain(open.number); // still open: never deleted, however old
    expect(left).not.toContain(old.number);
  });

  it('stays taken off when the Shop Library is imported again unchanged', async () => {
    await store.reserve(ask({ quantity: 2 }));
    const row = await variantRow();
    expect(nextStock({ sheetStock: row.sheetStock, stockOnHand: row.stockOnHand }, 3)).toBe(1);
  });
});
