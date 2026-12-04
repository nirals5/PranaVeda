import 'dotenv/config';
import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '../api/_lib/db.js';
import { dbAdminStore as admin } from '../api/_lib/shopAdmin.js';
import { dbMyOrdersStore as mine } from '../api/_lib/shopMyOrders.js';
import { dbCheckoutStore as checkout } from '../api/_lib/shopOrders.js';
import type { CheckoutLine } from '../api/_lib/shopCheckout.js';
import { deleteUser } from '../api/_lib/users.js';

// KAN-54 against the real database: a buyer's own orders, guest orders
// linked by verified email, and what deleting an account does to orders.
// Uses its own vitest- product, accounts and orders, removed after. Skipped
// when no database is configured or the tables aren't migrated.

const hasDb = !!(process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL);
const { users, shopProducts, shopVariants, shopCheckouts, shopOrders, shopStripeEvents } = schema;
const SKU = 'VITEST-MY';
const PRODUCT = 'vitest-my-bag';
const line: CheckoutLine = { sku: SKU, productId: PRODUCT, name: 'Vitest my bag', option: 'Blue', priceCents: 2500, quantity: 2, image: null };

async function ready() {
  if (!hasDb) return false;
  try {
    await getDb().select({ x: shopOrders.accountDeletedAt }).from(shopOrders).limit(1);
    return true;
  } catch {
    return false;
  }
}
const runnable = await ready();

const accounts: string[] = [];
async function cleanUp() {
  const db = getDb();
  await db.delete(shopOrders).where(like(shopOrders.stripeSessionId, 'cs_test_my_%'));
  await db.delete(shopCheckouts).where(like(shopCheckouts.id, 'chk_my_%'));
  await db.delete(shopStripeEvents).where(like(shopStripeEvents.id, 'evt_my_%'));
  await db.delete(shopVariants).where(eq(shopVariants.sku, SKU));
  await db.delete(shopProducts).where(eq(shopProducts.id, PRODUCT));
  if (accounts.length) await db.delete(users).where(inArray(users.id, accounts));
}

async function account(email: string | null) {
  const [u] = await getDb().insert(users).values({ email, displayName: 'vitest my orders' }).returning({ id: users.id });
  accounts.push(u.id);
  return u.id;
}

let n = 0;
async function placeOrder(email: string, userId: string | null) {
  const t = `${Date.now()}_${++n}`;
  await checkout.reserve(`chk_my_${t}`, [line], new Date(Date.now() + 30 * 60 * 1000), userId);
  const made = await checkout.complete(`evt_my_${t}`, `chk_my_${t}`, {
    stripeSessionId: `cs_test_my_${t}`,
    stripePaymentIntent: `pi_my_${t}`,
    email,
    subtotalCents: 5000,
    shippingCents: 800,
    taxCents: 0,
    totalCents: 5800,
    currency: 'usd',
    shippingName: 'Mytest Buyer',
    shippingAddress: { line1: '1 Test Street', city: 'Testville', state: 'TX', postal_code: '78701', country: 'US' },
  });
  return made!.number;
}
const numbers = async (userId: string, email: string | null) => (await mine.ordersFor(userId, email)).map((o) => o.number);

describe.skipIf(!runnable)('my orders, real database', () => {
  beforeAll(async () => {
    await cleanUp();
    await getDb().insert(shopProducts).values({ id: PRODUCT, name: 'Vitest my bag', categoryId: 'bags', active: true, sortOrder: 1 });
    await getDb().insert(shopVariants).values({ sku: SKU, productId: PRODUCT, priceCents: 2500, sheetStock: 50, stockOnHand: 50, active: true, position: 1 });
  });
  afterAll(cleanUp);

  it('shows a buyer only their own orders, newest first, with what the page needs', async () => {
    const a = await account('mytest-a@example.com');
    const b = await account('mytest-b@example.com');
    const first = await placeOrder('mytest-a@example.com', a);
    const second = await placeOrder('mytest-a@example.com', a);
    const theirs = await placeOrder('mytest-b@example.com', b);
    expect(await numbers(a, 'mytest-a@example.com')).toEqual([second, first]);
    expect(await numbers(b, 'mytest-b@example.com')).toEqual([theirs]);

    await admin.markShipped(first, 'USPS', '9400 7', 'owner@example.com');
    const [, shipped] = await mine.ordersFor(a, 'mytest-a@example.com');
    expect(shipped).toMatchObject({
      number: first,
      status: 'shipped',
      totalCents: 5800,
      refundedCents: 0,
      items: [{ name: 'Vitest my bag', option: 'Blue', priceCents: 2500, quantity: 2 }],
      carrier: 'USPS',
      trackingNumber: '9400 7',
    });
    expect(shipped.trackingUrl).toContain('usps.com');
    expect(shipped).not.toHaveProperty('email');
    expect(shipped).not.toHaveProperty('shippingAddress');
  });

  it('links guest orders when the account’s verified email matches, ignoring case', async () => {
    const guestOrder = await placeOrder('MyTest-Guest@Example.com', null);
    const someoneElse = await placeOrder('mytest-other@example.com', null);
    const unverified = await account(null); // no verified email on the account
    expect(await numbers(unverified, null)).toEqual([]);
    const verified = await account('mytest-guest@example.com');
    expect(await numbers(verified, 'mytest-guest@example.com')).toEqual([guestOrder]);
    // Linked for good: it's this account's now, not another's with the same email.
    const [row] = await getDb().select({ userId: shopOrders.userId }).from(shopOrders).where(eq(shopOrders.number, guestOrder));
    expect(row.userId).toBe(verified);
    expect((await mine.ordersFor(verified, 'mytest-guest@example.com')).some((o) => o.number === someoneElse)).toBe(false);
  });

  it('keeps orders when the account is deleted, without the link, and shows them to no one', async () => {
    const gone = await account('mytest-gone@example.com');
    const kept = await placeOrder('mytest-gone@example.com', gone);
    expect(await deleteUser(gone)).toBe(true);
    const [row] = await getDb().select({ userId: shopOrders.userId, deletedAt: shopOrders.accountDeletedAt, email: shopOrders.email }).from(shopOrders).where(eq(shopOrders.number, kept));
    expect(row.userId).toBeNull();
    expect(row.deletedAt).not.toBeNull();
    expect(row.email).toBe('mytest-gone@example.com');
    // A new account with the same email doesn't pick them up.
    const again = await account('mytest-gone@example.com');
    expect(await numbers(again, 'mytest-gone@example.com')).toEqual([]);
  });

  it('says a return was received until its refund is sent (KAN-63)', async () => {
    const a = await account('mytest-return@example.com');
    const number = await placeOrder('mytest-return@example.com', a);
    const find = async () => (await mine.ordersFor(a, 'mytest-return@example.com')).find((o) => o.number === number)!;
    expect((await find()).returnInProgress).toBe(false);
    await admin.receiveReturn(number, [{ sku: SKU, quantity: 1, resellable: true }], 'owner@example.com');
    expect((await find()).returnInProgress).toBe(true);
    const [o] = await getDb().select({ pi: shopOrders.stripePaymentIntent }).from(shopOrders).where(eq(shopOrders.number, number));
    await checkout.refund(`evt_my_${Date.now()}`, o.pi!, 5800, true);
    expect((await find()).returnInProgress).toBe(false);
  });
});
