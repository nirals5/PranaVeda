import 'dotenv/config';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '../api/_lib/db.js';
import { dbAdminStore as admin } from '../api/_lib/shopAdmin.js';
import { dbCheckoutStore as checkout } from '../api/_lib/shopOrders.js';
import type { CheckoutLine } from '../api/_lib/shopCheckout.js';
import { REFUND_LIMITS, dbRefundStore as refunds } from '../api/_lib/shopRefunds.js';

// KAN-59 against the real database: what the database itself enforces for
// refunds made from the admin page (the daily cap across admins, approvals),
// that Stripe's webhook doesn't record an admin refund twice, and the weekly
// summary. Uses its own vitest- product and orders, removed after. Skipped
// when no database is configured or the tables aren't migrated.

const hasDb = !!(process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL);
const { shopProducts, shopVariants, shopCheckouts, shopOrders, shopStripeEvents, shopRefunds } = schema;
const SKU = 'VITEST-RFA';
const PRODUCT = 'vitest-rfa-bag';
const line: CheckoutLine = { sku: SKU, productId: PRODUCT, name: 'Vitest refund-admin bag', option: null, priceCents: 6000, quantity: 2, image: null };

async function ready() {
  if (!hasDb) return false;
  try {
    await getDb().select({ id: shopRefunds.id }).from(shopRefunds).limit(1);
    return true;
  } catch {
    return false;
  }
}
const runnable = await ready();

async function cleanUp() {
  const db = getDb();
  await db.delete(shopOrders).where(like(shopOrders.stripeSessionId, 'cs_test_rfa_%')); // refunds go with their orders
  await db.delete(shopCheckouts).where(like(shopCheckouts.id, 'chk_rfa_%'));
  await db.delete(shopStripeEvents).where(like(shopStripeEvents.id, 'evt_rfa_%'));
  await db.delete(shopVariants).where(eq(shopVariants.sku, SKU));
  await db.delete(shopProducts).where(eq(shopProducts.id, PRODUCT));
}

let n = 0;
const tag = () => `${Date.now()}_${++n}`;
async function placeOrder(shippingCents = 0) {
  const t = tag();
  await checkout.reserve(`chk_rfa_${t}`, [line], new Date(Date.now() + 30 * 60 * 1000), null);
  const made = await checkout.complete(`evt_rfa_${t}`, `chk_rfa_${t}`, {
    stripeSessionId: `cs_test_rfa_${t}`,
    stripePaymentIntent: `pi_rfa_${t}`,
    email: 'rfatest-buyer@example.com',
    subtotalCents: 12000,
    shippingCents,
    taxCents: 0,
    totalCents: 12000 + shippingCents,
    currency: 'usd',
    shippingName: 'Rfatest Buyer',
    shippingAddress: { line1: '1 Test Street', city: 'Testville', state: 'TX', postal_code: '78701', country: 'US' },
  });
  return { number: made!.number, pi: `pi_rfa_${t}` };
}
const uuid = () => crypto.randomUUID();
// Limits with room in the daily cap, for tests that aren't about it.
const roomy = () => ({ ...REFUND_LIMITS, dailyCents: 1e9 });
const newRefund = (number: string, amountCents: number, by = 'hetan@example.com', reason = 'damaged') => ({ id: uuid(), number, amountCents, reason, note: 'vitest', requestedBy: by });

describe.skipIf(!runnable)('refunds from the admin page, real database', () => {
  beforeAll(async () => {
    await cleanUp();
    await getDb().insert(shopProducts).values({ id: PRODUCT, name: 'Vitest refund-admin bag', categoryId: 'bags', active: true, sortOrder: 1 });
    await getDb().insert(shopVariants).values({ sku: SKU, productId: PRODUCT, priceCents: 6000, sheetStock: 50, stockOnHand: 50, active: true, position: 1 });
  });
  afterAll(cleanUp);

  it('counts what’s already refunded or on its way, and finds a refund again by its id', async () => {
    const { number, pi } = await placeOrder();
    await checkout.refund(`evt_rfa_${tag()}`, pi, 3000, false); // made in Stripe's dashboard
    const r = newRefund(number, 2000);
    expect(await refunds.start(r, 'direct', roomy())).toBe('ok');
    expect(await refunds.context(number)).toMatchObject({ number, paymentIntent: pi, totalCents: 12000, refundedCents: 3000, outstandingCents: 2000, hasReturn: false });
    expect(await refunds.find(r.id)).toMatchObject({ id: r.id, number, amountCents: 2000, status: 'sending', requestedBy: 'hetan@example.com' });
    expect(await refunds.start(r, 'direct', roomy())).toBe('conflict');
    await refunds.markSent(r.id, 're_vitest_1');
    expect((await refunds.context(number))?.outstandingCents).toBe(2000); // until Stripe confirms it
    // One Stripe refuses no longer counts.
    const refused = newRefund(number, 1000);
    await refunds.start(refused, 'direct', roomy());
    await refunds.markFailed(refused.id, 'Charge already refunded');
    expect((await refunds.context(number))?.outstandingCents).toBe(2000);
    expect(await refunds.find(refused.id)).toMatchObject({ status: 'failed' });
  });

  it('records an admin refund once, with who and why, when Stripe’s webhook follows (case 11)', async () => {
    const { number, pi } = await placeOrder();
    const r = newRefund(number, 2500, 'niral@example.com', 'goodwill');
    await refunds.start(r, 'direct', roomy());
    await refunds.markSent(r.id, 're_vitest_2');
    // Stripe's charge.refunded: the charge's running refunded total.
    expect(await checkout.refund(`evt_rfa_${tag()}`, pi, 2500, false)).toMatchObject({ refundedCents: 2500 });
    const order = await admin.getOrder(number);
    expect(order?.refundedCents).toBe(2500);
    const refundEntries = order!.history.filter((h) => /refund/.test(h.action));
    expect(refundEntries.map((h) => [h.actor, h.action, (h.detail as { amountCents: number }).amountCents])).toEqual([['niral@example.com', 'refund_sent', 2500]]);
    expect(refundEntries[0].detail).toMatchObject({ reason: 'goodwill', note: 'vitest' });
    expect((await refunds.context(number))?.outstandingCents).toBe(0); // confirmed now
    // A later refund made in the dashboard is still recorded as Stripe's.
    await checkout.refund(`evt_rfa_${tag()}`, pi, 4000, false);
    expect((await admin.getOrder(number))!.history.filter((h) => h.actor === 'stripe' && h.action === 'partly_refunded')).toHaveLength(1);
  });

  it('holds every admin to one $300 daily cap, approvals included', async () => {
    // Refunds already made from the admin page today count too: the cap here
    // is $300 on top of them, so the test doesn't depend on what came before.
    const limits = { ...REFUND_LIMITS, dailyCents: (await refunds.todayCents(new Date())) + 30000 };
    const a = await placeOrder();
    const b = await placeOrder();
    const c = await placeOrder();
    expect(await refunds.start(newRefund(a.number, 7500, 'hetan@example.com'), 'direct', limits)).toBe('ok');
    expect(await refunds.start(newRefund(b.number, 7500, 'niral@example.com'), 'direct', limits)).toBe('ok');
    const req = newRefund(c.number, 12000, 'hetan@example.com');
    expect(await refunds.start(req, 'request', limits)).toBe('ok'); // requests count once approved
    expect((await refunds.approve(req.id, 'niral@example.com', limits, new Date())).result).toBe('ok'); // 270 of 300
    expect(await refunds.start(newRefund(a.number, 3001, 'niral@example.com'), 'direct', limits)).toBe('over_daily');
    expect(await refunds.start(newRefund(a.number, 3000, 'niral@example.com'), 'direct', limits)).toBe('ok');
  });

  it('approves only a pending, unexpired request, by someone else, within the caps', async () => {
    const limits = roomy();
    const { number } = await placeOrder();
    const req = newRefund(number, 9000, 'hetan@example.com');
    await refunds.start(req, 'request', limits);
    expect((await refunds.approve(req.id, 'hetan@example.com', limits, new Date())).result).toBe('own_request');
    const eightDaysOn = new Date(Date.now() + 8 * 86_400_000);
    expect((await refunds.approve(req.id, 'niral@example.com', limits, eightDaysOn)).result).toBe('expired');
    const ok = await refunds.approve(req.id, 'niral@example.com', roomy(), new Date());
    expect(ok).toMatchObject({ result: 'ok', row: { id: req.id, status: 'sending', approvedBy: 'niral@example.com', paymentIntent: expect.stringMatching(/^pi_rfa_/) } });
    expect((await refunds.approve(req.id, 'niral@example.com', limits, new Date())).result).toBe('not_pending');
    expect((await refunds.approve(uuid(), 'niral@example.com', limits, new Date())).result).toBe('not_found');
    // Over what's left by approval time: someone refunded in the dashboard meanwhile.
    const second = await placeOrder();
    const big = newRefund(second.number, 9000, 'hetan@example.com');
    await refunds.start(big, 'request', limits);
    await checkout.refund(`evt_rfa_${tag()}`, second.pi, 5000, false);
    expect((await refunds.approve(big.id, 'niral@example.com', roomy(), new Date())).result).toBe('over_remaining');
  });

  it('lists pending requests and the week’s refunds, flagging those with no return (case 13)', async () => {
    const returned = await placeOrder();
    await admin.receiveReturn(returned.number, [{ sku: SKU, quantity: 1, resellable: true }], 'hetan@example.com');
    const withReturn = newRefund(returned.number, 3000, 'hetan@example.com', 'returned');
    await refunds.start(withReturn, 'direct', roomy());
    await refunds.markSent(withReturn.id, 're_vitest_3');
    const other = await placeOrder();
    await checkout.refund(`evt_rfa_${tag()}`, other.pi, 1500, false); // a dashboard refund, no return
    const pending = newRefund(other.number, 8000, 'niral@example.com', 'goodwill');
    await refunds.start(pending, 'request', roomy());

    const { pending: open, week } = await refunds.overview(new Date());
    expect(open.filter((r) => r.number === other.number).map((r) => [r.id, r.number, r.amountCents, r.requestedBy])).toEqual([[pending.id, other.number, 8000, 'niral@example.com']]);
    const mine = week.filter((w) => w.number === returned.number || w.number === other.number);
    expect(mine.map((w) => [w.number, w.amountCents, w.by, w.hasReturn]).sort()).toEqual(
      [
        [returned.number, 3000, 'hetan@example.com', true],
        [other.number, 1500, 'stripe', false],
      ].sort()
    );
  });

  it('works out what’s owed for returned items, and holds “returned” refunds to it (KAN-63)', async () => {
    const limits = roomy();
    const { number, pi } = await placeOrder();
    const listed = async () => (await admin.listOrders({ status: 'to_refund' })).some((o) => o.number === number);
    expect(await refunds.start(newRefund(number, 1000, 'hetan@example.com', 'returned'), 'direct', limits)).toBe('over_returned'); // nothing back yet
    expect(await listed()).toBe(false);

    await admin.receiveReturn(number, [{ sku: SKU, quantity: 1, resellable: true }], 'hetan@example.com');
    expect((await refunds.context(number))?.returnCapCents).toBe(6000);
    expect(await admin.getOrder(number)).toMatchObject({ returnOwedCents: 6000, returnPendingCents: 0 });
    expect(await listed()).toBe(true);
    expect(await refunds.start(newRefund(number, 6001, 'hetan@example.com', 'returned'), 'request', limits)).toBe('over_returned');

    // A request covers it, but the order stays listed until it's approved.
    const req = newRefund(number, 6000, 'hetan@example.com', 'returned');
    expect(await refunds.start(req, 'request', limits)).toBe('ok');
    expect(await admin.getOrder(number)).toMatchObject({ returnOwedCents: 0, returnPendingCents: 6000 });
    expect(await listed()).toBe(true);
    expect(await refunds.start(newRefund(number, 100, 'niral@example.com', 'returned'), 'direct', limits)).toBe('over_returned');
    expect((await refunds.approve(req.id, 'niral@example.com', limits, new Date())).result).toBe('ok');
    await refunds.markSent(req.id, 're_vitest_4');
    expect(await admin.getOrder(number)).toMatchObject({ returnOwedCents: 0, returnPendingCents: 0 });
    expect(await listed()).toBe(false);

    // The other item comes back; refunded in Stripe's dashboard instead, it leaves the list.
    await admin.receiveReturn(number, [{ sku: SKU, quantity: 1, resellable: false }], 'hetan@example.com');
    expect((await admin.getOrder(number))?.returnOwedCents).toBe(6000);
    expect(await listed()).toBe(true);
    await checkout.refund(`evt_rfa_${tag()}`, pi, 12000, true);
    expect((await admin.getOrder(number))?.returnOwedCents).toBe(0);
    expect(await listed()).toBe(false);
  });

  it('lets shipping be refunded with the items only once everything has come back (KAN-63)', async () => {
    const limits = roomy();
    const { number } = await placeOrder(800);
    await admin.receiveReturn(number, [{ sku: SKU, quantity: 1, resellable: true }], 'hetan@example.com');
    expect((await refunds.context(number))?.returnCapCents).toBe(6000);
    expect(await refunds.start(newRefund(number, 6800, 'hetan@example.com', 'returned'), 'request', limits)).toBe('over_returned'); // no shipping yet
    await admin.receiveReturn(number, [{ sku: SKU, quantity: 1, resellable: true }], 'hetan@example.com');
    expect((await refunds.context(number))?.returnCapCents).toBe(12800);
    expect((await admin.getOrder(number))?.returnOwedCents).toBe(12000); // the items; shipping is the admin's choice
    expect(await refunds.start(newRefund(number, 12800, 'hetan@example.com', 'returned'), 'request', limits)).toBe('ok');
  });
});
