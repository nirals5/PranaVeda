import 'dotenv/config';
import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb, schema } from '../api/_lib/db.js';
import { dbCheckoutStore as store } from '../api/_lib/shopOrders.js';
import type { CheckoutLine, OrderDetails } from '../api/_lib/shopCheckout.js';

// KAN-50 against the real database: stock holds, orders, duplicate events,
// paid-but-gone. Uses its own vitest- product and accounts, removed after.
// Skipped when no database is configured or the tables aren't migrated.

const hasDb = !!(process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL);
const { users, shopProducts, shopVariants, shopCheckouts, shopOrders, shopStripeEvents, shopCarts } = schema;

const SKU = 'VITEST-CHK';
const line = (quantity = 1): CheckoutLine => ({ sku: SKU, productId: 'vitest-chk-bag', name: 'Vitest bag', option: null, priceCents: 5500, quantity, image: null });
const soon = () => new Date(Date.now() + 30 * 60 * 1000);
let n = 0;
const ids = () => {
  n += 1;
  const tag = `${Date.now()}_${n}`;
  return { checkout: `chk_vitest_${tag}`, session: `cs_test_vitest_${tag}`, event: `evt_vitest_${tag}` };
};
const order = (session: string, over: Partial<OrderDetails> = {}): OrderDetails => ({
  stripeSessionId: session,
  stripePaymentIntent: 'pi_vitest',
  email: 'buyer@example.com',
  subtotalCents: 5500,
  shippingCents: 800,
  taxCents: 0,
  totalCents: 6300,
  currency: 'usd',
  shippingName: 'Asha',
  shippingAddress: { line1: '1 Lotus Way', city: 'Austin', state: 'TX', postal_code: '78701', country: 'US' },
  ...over,
});
const variantRow = async () => (await getDb().select().from(shopVariants).where(eq(shopVariants.sku, SKU)))[0];

async function tablesReady() {
  if (!hasDb) return false;
  try {
    await getDb().select({ id: shopCheckouts.id }).from(shopCheckouts).limit(1);
    return true;
  } catch {
    return false;
  }
}
const runnable = await tablesReady();

async function cleanUp() {
  const db = getDb();
  await db.delete(shopOrders).where(like(shopOrders.stripeSessionId, 'cs_test_vitest_%'));
  await db.delete(shopCheckouts).where(like(shopCheckouts.id, 'chk_vitest_%'));
  await db.delete(shopStripeEvents).where(like(shopStripeEvents.id, 'evt_vitest_%'));
  await db.delete(shopVariants).where(eq(shopVariants.sku, SKU));
  await db.delete(shopProducts).where(eq(shopProducts.id, 'vitest-chk-bag'));
}

describe.skipIf(!runnable)('checkout and orders, real database', () => {
  const createdUsers: string[] = [];

  beforeAll(cleanUp);
  afterAll(async () => {
    await cleanUp();
    if (createdUsers.length) await getDb().delete(users).where(inArray(users.id, createdUsers));
  });
  beforeEach(async () => {
    await cleanUp();
    await getDb().insert(shopProducts).values({ id: 'vitest-chk-bag', name: 'Vitest bag', categoryId: 'bags', active: true, sortOrder: 1 });
    await getDb().insert(shopVariants).values({ sku: SKU, productId: 'vitest-chk-bag', priceCents: 5500, sheetStock: 1, stockOnHand: 1, active: true, position: 1 });
  });

  it('holds the last unit for one shopper only', async () => {
    const a = ids();
    const b = ids();
    expect(await store.reserve(a.checkout, [line()], soon(), null)).toBe(true);
    expect(await store.reserve(b.checkout, [line()], soon(), null)).toBe(false);
    expect((await variantRow()).heldQuantity).toBe(1);
    const [forSale] = await store.variantsFor([SKU]);
    expect(forSale).toMatchObject({ sku: SKU, available: 0, active: true, priceCents: 5500 });
  });

  it('holds nothing when one line of the cart can’t be held', async () => {
    await getDb().update(shopVariants).set({ stockOnHand: 3 }).where(eq(shopVariants.sku, SKU));
    const ok = await store.reserve(ids().checkout, [line(2), { ...line(1), sku: 'VITEST-NOPE' }], soon(), null);
    expect(ok).toBe(false);
    expect((await variantRow()).heldQuantity).toBe(0);
  });

  it('releases a hold once, by Stripe’s expiry or by time', async () => {
    const a = ids();
    await store.reserve(a.checkout, [line()], soon(), null);
    await store.release(a.checkout);
    await store.release(a.checkout);
    expect((await variantRow()).heldQuantity).toBe(0);

    const b = ids();
    await store.reserve(b.checkout, [line()], new Date(Date.now() - 1000), null);
    await store.releaseExpired();
    expect((await variantRow()).heldQuantity).toBe(0);
  });

  it('turns a paid checkout into an order, reducing stock once and clearing the account’s cart', async () => {
    const [user] = await getDb().insert(users).values({ displayName: 'vitest buyer' }).returning({ id: users.id });
    createdUsers.push(user.id);
    await getDb().insert(shopCarts).values({ userId: user.id, lines: [{ sku: SKU, productId: 'vitest-chk-bag', priceCents: 5500, quantity: 1 }] });
    const a = ids();
    await store.reserve(a.checkout, [line()], soon(), user.id);
    await store.attachSession(a.checkout, a.session);
    const made = await store.complete(a.event, a.checkout, order(a.session));
    expect(made?.number).toMatch(/^PV-\d{4,}$/);
    const row = await variantRow();
    expect([row.stockOnHand, row.heldQuantity]).toEqual([0, 0]);
    const [saved] = await getDb().select().from(shopOrders).where(eq(shopOrders.stripeSessionId, a.session));
    expect(saved).toMatchObject({ status: 'paid', userId: user.id, totalCents: 6300, email: 'buyer@example.com' });
    expect(await getDb().select().from(shopCarts).where(eq(shopCarts.userId, user.id))).toEqual([]);
    expect(await store.orderForSession(a.session)).toEqual({ number: made!.number, totalCents: 6300, email: 'buyer@example.com' });

    // The same event again makes nothing and takes no more stock.
    expect(await store.complete(a.event, a.checkout, order(a.session))).toBeNull();
    expect((await variantRow()).stockOnHand).toBe(0);
    expect(await getDb().select().from(shopOrders).where(eq(shopOrders.stripeSessionId, a.session))).toHaveLength(1);
  });

  it('keeps the items bought, with their price at the time', async () => {
    const a = ids();
    await store.reserve(a.checkout, [line()], soon(), null);
    const made = await store.complete(a.event, a.checkout, order(a.session));
    const [saved] = await getDb().select({ id: shopOrders.id }).from(shopOrders).where(eq(shopOrders.stripeSessionId, a.session));
    const items = await getDb().select().from(schema.shopOrderItems).where(eq(schema.shopOrderItems.orderId, saved.id));
    expect(items).toEqual([{ orderId: saved.id, sku: SKU, productId: 'vitest-chk-bag', name: 'Vitest bag', option: null, priceCents: 5500, quantity: 1, returnedQuantity: 0 }]);
    expect(made).not.toBeNull();
  });

  it('still records a paid order whose hold ran out and stock was sold, marked for attention', async () => {
    const late = ids();
    await store.reserve(late.checkout, [line()], soon(), null);
    await store.release(late.checkout); // the hold expired
    const other = ids();
    await store.reserve(other.checkout, [line()], soon(), null);
    await store.complete(other.event, other.checkout, order(other.session)); // someone else bought the last one
    const made = await store.complete(late.event, late.checkout, order(late.session)); // then the late payment arrives
    expect(made).not.toBeNull();
    const [saved] = await getDb().select().from(shopOrders).where(eq(shopOrders.stripeSessionId, late.session));
    expect(saved.status).toBe('needs_attention');
    expect((await variantRow()).stockOnHand).toBe(0);
  });

  it('numbers orders in order', async () => {
    await getDb().update(shopVariants).set({ stockOnHand: 5 }).where(eq(shopVariants.sku, SKU));
    const a = ids();
    const b = ids();
    await store.reserve(a.checkout, [line()], soon(), null);
    await store.reserve(b.checkout, [line()], soon(), null);
    const first = await store.complete(a.event, a.checkout, order(a.session));
    const second = await store.complete(b.event, b.checkout, order(b.session));
    expect(Number(second!.number.slice(3))).toBeGreaterThan(Number(first!.number.slice(3)));
  });
});
