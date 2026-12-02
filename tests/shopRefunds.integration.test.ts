import 'dotenv/config';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '../api/_lib/db.js';
import { dbAdminStore as admin } from '../api/_lib/shopAdmin.js';
import { dbCheckoutStore as checkout } from '../api/_lib/shopOrders.js';
import type { CheckoutLine } from '../api/_lib/shopCheckout.js';

// KAN-53 against the real database: refunds and disputes from Stripe, and
// Return received on the admin page. Uses its own vitest- product and
// orders, removed after. Skipped when no database is configured or the
// tables aren't migrated.

const hasDb = !!(process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL);
const { shopProducts, shopVariants, shopCheckouts, shopOrders, shopStripeEvents } = schema;
const SKU = 'VITEST-REF';
const PRODUCT = 'vitest-ref-bag';
const line: CheckoutLine = { sku: SKU, productId: PRODUCT, name: 'Vitest refund bag', option: null, priceCents: 3000, quantity: 2, image: null };

async function ready() {
  if (!hasDb) return false;
  try {
    await getDb().select({ r: shopOrders.refundedCents }).from(shopOrders).limit(1);
    return true;
  } catch {
    return false;
  }
}
const runnable = await ready();

async function cleanUp() {
  const db = getDb();
  await db.delete(shopOrders).where(like(shopOrders.stripeSessionId, 'cs_test_ref_%'));
  await db.delete(shopCheckouts).where(like(shopCheckouts.id, 'chk_ref_%'));
  await db.delete(shopStripeEvents).where(like(shopStripeEvents.id, 'evt_ref_%'));
  await db.delete(shopVariants).where(eq(shopVariants.sku, SKU));
  await db.delete(shopProducts).where(eq(shopProducts.id, PRODUCT));
}

let n = 0;
const tag = () => `${Date.now()}_${++n}`;
async function placeOrder() {
  const t = tag();
  await checkout.reserve(`chk_ref_${t}`, [line], new Date(Date.now() + 30 * 60 * 1000), null);
  const made = await checkout.complete(`evt_ref_${t}`, `chk_ref_${t}`, {
    stripeSessionId: `cs_test_ref_${t}`,
    stripePaymentIntent: `pi_ref_${t}`,
    email: 'reftest-buyer@example.com',
    subtotalCents: 6000,
    shippingCents: 0,
    taxCents: 0,
    totalCents: 6000,
    currency: 'usd',
    shippingName: 'Vitest Refund Buyer',
    shippingAddress: { line1: '1 Test Street', city: 'Testville', state: 'TX', postal_code: '78701', country: 'US' },
  });
  return { number: made!.number, pi: `pi_ref_${t}` };
}
const stock = async () => (await getDb().select({ s: shopVariants.stockOnHand }).from(shopVariants).where(eq(shopVariants.sku, SKU)))[0].s;

describe.skipIf(!runnable)('refunds, disputes and returns, real database', () => {
  beforeAll(async () => {
    await cleanUp();
    await getDb().insert(shopProducts).values({ id: PRODUCT, name: 'Vitest refund bag', categoryId: 'bags', active: true, sortOrder: 1 });
    await getDb().insert(shopVariants).values({ sku: SKU, productId: PRODUCT, priceCents: 3000, sheetStock: 20, stockOnHand: 20, active: true, position: 1 });
  });
  afterAll(cleanUp);

  it('a full refund marks the order refunded, once', async () => {
    const { number, pi } = await placeOrder();
    const event = `evt_ref_${tag()}`;
    expect(await checkout.refund(event, pi, 6000, true)).toMatchObject({ number, email: 'reftest-buyer@example.com', status: 'refunded', refundedCents: 6000, amountCents: 6000 });
    expect(await checkout.refund(event, pi, 6000, true)).toBeNull();
    const order = await admin.getOrder(number);
    expect(order).toMatchObject({ status: 'refunded', refundedCents: 6000 });
    expect(order?.history.map((h) => [h.actor, h.action])).toEqual([
      ['stripe', 'paid'],
      ['stripe', 'refunded'],
    ]);
  });

  it('partial refunds add up and keep the order’s status', async () => {
    const { number, pi } = await placeOrder();
    await admin.markShipped(number, 'USPS', '9400 9', 'owner@example.com');
    expect(await checkout.refund(`evt_ref_${tag()}`, pi, 1000, false)).toMatchObject({ status: 'shipped', refundedCents: 1000, amountCents: 1000 });
    expect(await checkout.refund(`evt_ref_${tag()}`, pi, 2500, false)).toMatchObject({ refundedCents: 2500, amountCents: 1500 });
    // Stripe can deliver an older total late; it never lowers what's recorded.
    expect(await checkout.refund(`evt_ref_${tag()}`, pi, 1000, false)).toMatchObject({ refundedCents: 2500, amountCents: 0 });
    const order = await admin.getOrder(number);
    expect(order).toMatchObject({ status: 'shipped', refundedCents: 2500 });
    expect(order?.history.filter((h) => h.action === 'partly_refunded').map((h) => h.detail)).toEqual([
      { amountCents: 1000, refundedCents: 1000 },
      { amountCents: 1500, refundedCents: 2500 },
    ]);
  });

  it('ignores a refund or dispute for a payment that isn’t a shop order', async () => {
    expect(await checkout.refund(`evt_ref_${tag()}`, 'pi_ref_none', 500, false)).toBeNull();
    expect(await checkout.dispute(`evt_ref_${tag()}`, 'pi_ref_none', { reason: 'fraudulent', amountCents: 500 })).toBeNull();
  });

  it('a dispute marks the order “needs attention”, once', async () => {
    const { number, pi } = await placeOrder();
    const event = `evt_ref_${tag()}`;
    expect(await checkout.dispute(event, pi, { reason: 'fraudulent', amountCents: 6000 })).toEqual({ number });
    expect(await checkout.dispute(event, pi, { reason: 'fraudulent', amountCents: 6000 })).toBeNull();
    const order = await admin.getOrder(number);
    expect(order?.status).toBe('needs_attention');
    expect(order?.history.at(-1)).toMatchObject({ actor: 'stripe', action: 'disputed', detail: { reason: 'fraudulent', amountCents: 6000 } });
  });

  it('a resellable return goes back into stock; a damaged one doesn’t', async () => {
    const { number } = await placeOrder();
    const before = await stock();
    expect(await admin.receiveReturn(number, [{ sku: SKU, quantity: 1, resellable: true }], 'owner@example.com')).toBe('ok');
    expect(await stock()).toBe(before + 1);
    expect(await admin.receiveReturn(number, [{ sku: SKU, quantity: 1, resellable: false }], 'owner@example.com')).toBe('ok');
    expect(await stock()).toBe(before + 1);
    const order = await admin.getOrder(number);
    expect(order?.items[0].returnedQuantity).toBe(2);
    expect(order?.history.filter((h) => h.action === 'returned').map((h) => [h.actor, h.detail])).toEqual([
      ['owner@example.com', { items: [{ sku: SKU, quantity: 1, resellable: true }] }],
      ['owner@example.com', { items: [{ sku: SKU, quantity: 1, resellable: false }] }],
    ]);
  });

  it('can’t return more than was ordered, and then changes nothing', async () => {
    const { number } = await placeOrder();
    const before = await stock();
    expect(await admin.receiveReturn(number, [{ sku: SKU, quantity: 3, resellable: true }], 'owner@example.com')).toBe('too_many');
    expect(await admin.receiveReturn(number, [{ sku: 'VITEST-NOT-IN-ORDER', quantity: 1, resellable: true }], 'owner@example.com')).toBe('too_many');
    expect(await stock()).toBe(before);
    const order = await admin.getOrder(number);
    expect(order?.items[0].returnedQuantity).toBe(0);
    expect(order?.history.some((h) => h.action === 'returned')).toBe(false);
    expect(await admin.receiveReturn('PV-99999999', [{ sku: SKU, quantity: 1, resellable: true }], 'owner@example.com')).toBe('not_found');
  });
});
