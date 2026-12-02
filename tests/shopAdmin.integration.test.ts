import 'dotenv/config';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '../api/_lib/db.js';
import { dbAdminStore as admin } from '../api/_lib/shopAdmin.js';
import { dbCheckoutStore as checkout } from '../api/_lib/shopOrders.js';
import type { CheckoutLine } from '../api/_lib/shopCheckout.js';

// KAN-52 against the real database: the admin orders page's list, search,
// detail, Mark shipped and low stock. Uses its own vitest- product and
// orders, removed after. Skipped when no database is configured or the
// tables aren't migrated.

const hasDb = !!(process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL);
const { shopProducts, shopVariants, shopCheckouts, shopOrders, shopStripeEvents } = schema;
const SKU = 'VITEST-ADM';
const line: CheckoutLine = { sku: SKU, productId: 'vitest-adm-bag', name: 'Vitest admin bag', option: null, priceCents: 5500, quantity: 2, image: null };

async function ready() {
  if (!hasDb) return false;
  try {
    await getDb().select({ id: schema.shopOrderEvents.id }).from(schema.shopOrderEvents).limit(1);
    return true;
  } catch {
    return false;
  }
}
const runnable = await ready();

async function cleanUp() {
  const db = getDb();
  await db.delete(shopOrders).where(like(shopOrders.stripeSessionId, 'cs_test_adm_%'));
  await db.delete(shopCheckouts).where(like(shopCheckouts.id, 'chk_adm_%'));
  await db.delete(shopStripeEvents).where(like(shopStripeEvents.id, 'evt_adm_%'));
  await db.delete(shopVariants).where(eq(shopVariants.sku, SKU));
  await db.delete(shopProducts).where(eq(shopProducts.id, 'vitest-adm-bag'));
}

let n = 0;
async function placeOrder(email: string) {
  n += 1;
  const tag = `${Date.now()}_${n}`;
  await checkout.reserve(`chk_adm_${tag}`, [line], new Date(Date.now() + 30 * 60 * 1000), null);
  const made = await checkout.complete(`evt_adm_${tag}`, `chk_adm_${tag}`, {
    stripeSessionId: `cs_test_adm_${tag}`,
    stripePaymentIntent: null,
    email,
    subtotalCents: 11000,
    shippingCents: 0,
    taxCents: 0,
    totalCents: 11000,
    currency: 'usd',
    shippingName: 'Vitest Admin Buyer',
    shippingAddress: { line1: '1 Test Street', city: 'Testville', state: 'TX', postal_code: '78701', country: 'US' },
  });
  return made!.number;
}

describe.skipIf(!runnable)('admin orders, real database', () => {
  let first: string;
  let second: string;

  beforeAll(async () => {
    await cleanUp();
    await getDb().insert(shopProducts).values({ id: 'vitest-adm-bag', name: 'Vitest admin bag', categoryId: 'bags', active: true, sortOrder: 1 });
    await getDb().insert(shopVariants).values({ sku: SKU, productId: 'vitest-adm-bag', priceCents: 5500, sheetStock: 7, stockOnHand: 7, active: true, position: 1 });
    first = await placeOrder('vitest-first@example.com');
    second = await placeOrder('vitest-second@example.com');
  });
  afterAll(cleanUp);

  it('lists orders newest first and finds them by number or email', async () => {
    const mine = (await admin.listOrders({ q: 'vitest-' })).map((o) => o.number);
    expect(mine).toEqual([second, first]);
    expect((await admin.listOrders({ q: first })).map((o) => o.number)).toEqual([first]);
    const [row] = await admin.listOrders({ q: 'vitest-first@' });
    expect(row).toMatchObject({ number: first, status: 'paid', totalCents: 11000, itemCount: 2, shippingName: 'Vitest Admin Buyer' });
  });

  it('shows an order with its items, address and history', async () => {
    const order = await admin.getOrder(first);
    expect(order?.items).toEqual([{ sku: SKU, name: 'Vitest admin bag', option: null, priceCents: 5500, quantity: 2, returnedQuantity: 0 }]);
    expect(order?.shippingAddress).toMatchObject({ city: 'Testville' });
    expect(order?.history.map((h) => [h.actor, h.action])).toEqual([['stripe', 'paid']]);
  });

  it('marks an order shipped once, recording who and what', async () => {
    expect(await admin.markShipped(first, 'USPS', '9400 1', 'owner@example.com')).toBe('ok');
    const order = await admin.getOrder(first);
    expect(order).toMatchObject({ status: 'shipped', carrier: 'USPS', trackingNumber: '9400 1' });
    expect(order?.history.map((h) => [h.actor, h.action])).toEqual([
      ['stripe', 'paid'],
      ['owner@example.com', 'shipped'],
    ]);
    expect(await admin.markShipped(first, 'UPS', '1Z', 'owner@example.com')).toBe('already_shipped');
    expect((await admin.listOrders({ status: 'shipped', q: 'vitest-' })).map((o) => o.number)).toEqual([first]);
  });

  it('won’t ship a refunded order, and says when there’s no such order', async () => {
    await getDb().update(shopOrders).set({ status: 'refunded' }).where(eq(shopOrders.number, second));
    expect(await admin.markShipped(second, 'USPS', '9400', 'owner@example.com')).toBe('refunded');
    expect(await admin.markShipped('PV-99999999', 'USPS', '9400', 'owner@example.com')).toBe('not_found');
  });

  it('lists variants at or under the low-stock line', async () => {
    // 7 in stock, 2 orders of 2 → 3 left.
    expect((await admin.lowStock(3)).find((v) => v.sku === SKU)).toEqual({ sku: SKU, productName: 'Vitest admin bag', option: null, stockOnHand: 3, available: 3 });
    expect((await admin.lowStock(2)).some((v) => v.sku === SKU)).toBe(false);
  });
});
