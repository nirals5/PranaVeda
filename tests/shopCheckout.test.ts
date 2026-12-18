import express from 'express';
import request from 'supertest';
import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import {
  SHIPPING,
  checkoutRequest,
  checkoutSessionParams,
  orderFromSession,
  priceLines,
  registerCheckoutRoutes,
  type CheckoutStore,
  type VariantForSale,
} from '../api/_lib/shopCheckout.js';

// KAN-50: paying with Stripe's hosted checkout, and turning a payment into an
// order. Stripe and the database are faked here; tests/shopOrders.integration
// covers the SQL against the dev database.

const variant = (over: Partial<VariantForSale> = {}): VariantForSale => ({
  sku: 'PV-1',
  productId: 'leo-bag',
  name: 'Leo – Block Style Yoga Bag',
  option: null,
  priceCents: 5500,
  available: 10,
  active: true,
  image: 'https://media.pranaveda.app/shop/leo-bag-1.webp',
  ...over,
});
const tee = variant({ sku: 'PV-3', productId: 'om-tee', name: 'Om T-shirt', option: 'M', priceCents: 2500, image: null });

describe('the checkout request', () => {
  it('takes SKUs and quantities only, joining repeats', () => {
    expect(checkoutRequest({ lines: [{ sku: 'PV-1', quantity: 2, priceCents: 1 }, { sku: 'PV-1', quantity: 1 }] })).toEqual([{ sku: 'PV-1', quantity: 3 }]);
  });

  it('refuses anything else', () => {
    for (const body of [undefined, {}, { lines: [] }, { lines: [{ sku: 'PV-1', quantity: 0 }] }, { lines: [{ sku: 'PV-1', quantity: 11 }] }, { lines: [{ sku: '', quantity: 1 }] }]) {
      expect(checkoutRequest(body), JSON.stringify(body)).toBeNull();
    }
    expect(checkoutRequest({ lines: [{ sku: 'PV-1', quantity: 6 }, { sku: 'PV-1', quantity: 6 }] })).toBeNull();
  });
});

describe('pricing the cart', () => {
  it('uses the database price, whatever the browser sent', () => {
    const priced = priceLines([{ sku: 'PV-1', quantity: 2 }], [variant()]);
    expect(priced).toEqual({ ok: true, lines: [{ sku: 'PV-1', productId: 'leo-bag', name: 'Leo – Block Style Yoga Bag', option: null, priceCents: 5500, quantity: 2, image: variant().image }] });
  });

  it('refuses an unknown, inactive or sold-out item, saying which', () => {
    expect(priceLines([{ sku: 'PV-9', quantity: 1 }], [variant()])).toEqual({ ok: false, error: 'unknown', sku: 'PV-9' });
    expect(priceLines([{ sku: 'PV-1', quantity: 1 }], [variant({ active: false })])).toEqual({ ok: false, error: 'unknown', sku: 'PV-1' });
    expect(priceLines([{ sku: 'PV-1', quantity: 3 }], [variant({ available: 2 })])).toEqual({ ok: false, error: 'out_of_stock', sku: 'PV-1' });
  });
});

describe('the Stripe session', () => {
  const params = (lines = [{ ...variant(), quantity: 1 }], over = {}) =>
    checkoutSessionParams(lines, { origin: 'https://pranaveda.app', checkoutId: 'chk_1', expiresAt: new Date('2026-12-02T10:30:00Z'), ...over });

  it('charges our prices in US dollars, one line per item, with its photo', () => {
    const p = params([{ ...variant(), quantity: 2 }, { ...tee, quantity: 1 }]);
    expect(p.mode).toBe('payment');
    expect(p.line_items).toEqual([
      { quantity: 2, price_data: { currency: 'usd', unit_amount: 5500, product_data: { name: 'Leo – Block Style Yoga Bag', images: ['https://media.pranaveda.app/shop/leo-bag-1.webp'], metadata: { sku: 'PV-1' } } } },
      { quantity: 1, price_data: { currency: 'usd', unit_amount: 2500, product_data: { name: 'Om T-shirt (M)', metadata: { sku: 'PV-3' } } } },
    ]);
  });

  it('collects a delivery address where we ship, and offers the shipping prices', () => {
    const p = params();
    expect(p.shipping_address_collection).toEqual({ allowed_countries: SHIPPING.countries });
    expect(p.shipping_options?.map((o) => o.shipping_rate_data?.display_name)).toEqual(SHIPPING.options.map((o) => o.name));
  });

  it('makes Standard shipping free over the threshold', () => {
    const standard = (cents: number) => params([{ ...variant({ priceCents: cents }), quantity: 1 }]).shipping_options?.[0].shipping_rate_data?.fixed_amount?.amount;
    expect(standard(SHIPPING.freeOverCents - 100)).toBe(SHIPPING.options[0].cents);
    expect(standard(SHIPPING.freeOverCents)).toBe(0);
  });

  it('ties the session to our checkout, expires with the stock hold, and returns to the shop', () => {
    const p = params();
    expect(p.client_reference_id).toBe('chk_1');
    expect(p.metadata).toEqual({ checkout: 'chk_1' });
    expect(p.expires_at).toBe(Math.floor(new Date('2026-12-02T10:30:00Z').getTime() / 1000));
    expect(p.success_url).toBe('https://pranaveda.app/shop?shop_order={CHECKOUT_SESSION_ID}');
    expect(p.cancel_url).toBe('https://pranaveda.app/shop?shop=cart');
  });

  it('sends the iPhone app’s buyer back through the app’s return page (KAN-56)', () => {
    const p = params(undefined, { app: true });
    expect(p.success_url).toBe('https://pranaveda.app/api/shop/app-return?session={CHECKOUT_SESSION_ID}');
    expect(p.cancel_url).toBe('https://pranaveda.app/api/shop/app-return?cancel=1');
  });

  it('fills in a signed-in buyer’s email', () => {
    expect(params(undefined, { email: 'a@example.com' }).customer_email).toBe('a@example.com');
    expect(params().customer_email).toBeUndefined();
  });
  it('links to the terms of sale and shipping & returns by the Pay button (KAN-55)', () => {
    // Stripe's types allow '' for "no submit text".
    const submitText = (p: ReturnType<typeof params>) => (p.custom_text?.submit || undefined)?.message ?? '';
    const message = submitText(params());
    expect(message).toContain('[Terms of sale](https://pranaveda.app/terms-of-sale)');
    expect(message).toContain('[Shipping & returns](https://pranaveda.app/shipping-returns)');
    // On the site the buyer came from, so a preview links to its own pages.
    expect(submitText(params(undefined, { origin: 'http://localhost:3000' }))).toContain('http://localhost:3000/terms-of-sale');
  });
});

describe('an order from a paid session', () => {
  const session = {
    id: 'cs_test_1',
    payment_status: 'paid',
    payment_intent: 'pi_1',
    amount_subtotal: 13500,
    amount_total: 14300,
    total_details: { amount_shipping: 800, amount_tax: 0, amount_discount: 0 },
    currency: 'usd',
    customer_details: { email: 'buyer@example.com', name: 'Asha Buyer' },
    collected_information: {
      shipping_details: { name: 'Asha Buyer', address: { line1: '1 Lotus Way', line2: null, city: 'Austin', state: 'TX', postal_code: '78701', country: 'US' } },
    },
    shipping_cost: { shipping_rate: 'shr_1' },
  } as unknown as Stripe.Checkout.Session;

  it('records the totals, the buyer and the delivery address from Stripe', () => {
    expect(orderFromSession(session)).toEqual({
      stripeSessionId: 'cs_test_1',
      stripePaymentIntent: 'pi_1',
      email: 'buyer@example.com',
      subtotalCents: 13500,
      shippingCents: 800,
      taxCents: 0,
      totalCents: 14300,
      currency: 'usd',
      shippingName: 'Asha Buyer',
      shippingAddress: { line1: '1 Lotus Way', line2: null, city: 'Austin', state: 'TX', postal_code: '78701', country: 'US' },
    });
  });
});

// ---- Routes, with Stripe and the database faked ----

const SECRET = 'whsec_test_secret';

class FakeStore implements CheckoutStore {
  variants = [variant(), tee];
  reserved: string[] = [];
  attached: [string, string][] = [];
  released: string[] = [];
  completed: string[] = [];
  orders = new Map<string, { number: string; totalCents: number; email: string }>();
  failReserve = false;
  nextStatus: 'paid' | 'needs_attention' = 'paid';
  async releaseExpired() {}
  async variantsFor(skus: string[]) {
    return this.variants.filter((v) => skus.includes(v.sku));
  }
  async reserve(checkoutId: string) {
    if (this.failReserve) return false;
    this.reserved.push(checkoutId);
    return true;
  }
  async attachSession(checkoutId: string, sessionId: string) {
    this.attached.push([checkoutId, sessionId]);
  }
  async release(checkoutId: string) {
    this.released.push(checkoutId);
  }
  async complete(eventId: string, checkoutId: string, order: ReturnType<typeof orderFromSession>) {
    if (this.completed.includes(eventId)) return null;
    this.completed.push(eventId);
    const number = `PV-${1000 + this.completed.length}`;
    this.orders.set(order.stripeSessionId, { number, totalCents: order.totalCents, email: order.email });
    return { number, checkoutId, status: this.nextStatus, items: [{ name: 'Leo bag', option: null, priceCents: 5500, quantity: 1 }] };
  }
  async orderForSession(sessionId: string) {
    return this.orders.get(sessionId) ?? null;
  }
  // KAN-53: one paid order, pi_1, as the database would keep it.
  refundEvents: string[] = [];
  paid = { number: 'PV-1001', email: 'buyer@example.com', status: 'paid', refundedCents: 0, paymentIntent: 'pi_1' };
  disputes: { eventId: string; paymentIntent: string; detail: unknown }[] = [];
  async refund(eventId: string, paymentIntent: string, refundedCents: number, full: boolean) {
    if (this.refundEvents.includes(eventId) || paymentIntent !== this.paid.paymentIntent) return null;
    this.refundEvents.push(eventId);
    const before = this.paid.refundedCents;
    this.paid.refundedCents = Math.max(before, refundedCents);
    if (full) this.paid.status = 'refunded';
    return { number: this.paid.number, email: this.paid.email, status: this.paid.status, refundedCents: this.paid.refundedCents, amountCents: this.paid.refundedCents - before, full };
  }
  async dispute(eventId: string, paymentIntent: string, detail: { reason: string; amountCents: number }) {
    if (paymentIntent !== this.paid.paymentIntent || this.disputes.some((d) => d.eventId === eventId)) return null;
    this.disputes.push({ eventId, paymentIntent, detail });
    this.paid.status = 'needs_attention';
    return { number: this.paid.number };
  }
}

const notifierFake = () => ({
  refunded: vi.fn(async (_o: object) => {}),
  storeAlert: vi.fn(async (_subject: string, _detail: string) => {}),
  orderPlaced: vi.fn(async (_o: object) => {}),
});

const stripeFake = () => ({
  createSession: vi.fn(async (_params: Stripe.Checkout.SessionCreateParams) => ({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' as string | null })),
});

const appWith = (store = new FakeStore(), stripe = stripeFake(), userOf = async () => null as { id: string; email: string | null } | null, notify = notifierFake()) => {
  const app = express();
  registerCheckoutRoutes(app, { store, stripe, webhookSecret: SECRET, userOf, notify });
  return { app, store, stripe, notify };
};

const signed = (event: object) => {
  const payload = JSON.stringify(event);
  return { payload, header: Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }) };
};
const sessionEvent = (type: string, id = 'evt_1', over: object = {}) => ({
  id,
  type,
  data: {
    object: {
      id: 'cs_test_1',
      object: 'checkout.session',
      payment_status: 'paid',
      metadata: { checkout: 'chk_1' },
      amount_subtotal: 5500,
      amount_total: 6300,
      total_details: { amount_shipping: 800, amount_tax: 0 },
      currency: 'usd',
      customer_details: { email: 'buyer@example.com', name: 'Asha' },
      collected_information: { shipping_details: { name: 'Asha', address: { line1: '1 Lotus Way', city: 'Austin', state: 'TX', postal_code: '78701', country: 'US' } } },
      ...over,
    },
  },
});
const post = (app: express.Express, event: object, header?: string) => {
  const s = signed(event);
  return request(app).post('/api/shop/stripe-webhook').set('Content-Type', 'application/json').set('Stripe-Signature', header ?? s.header).send(s.payload);
};

describe('POST /api/shop/checkout', () => {
  it('holds the stock, opens a Stripe session at our prices, and returns its address', async () => {
    const { app, store, stripe } = appWith();
    const res = await request(app).post('/api/shop/checkout').send({ lines: [{ sku: 'PV-1', quantity: 2, priceCents: 1 }] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    expect(store.reserved).toHaveLength(1);
    expect(store.attached).toEqual([[store.reserved[0], 'cs_test_1']]);
    const params = stripe.createSession.mock.calls[0][0] as Stripe.Checkout.SessionCreateParams;
    expect(params.line_items?.[0]).toMatchObject({ quantity: 2, price_data: { unit_amount: 5500 } });
  });

  it('refuses an item that can’t be bought, and opens nothing', async () => {
    const { app, stripe } = appWith();
    const res = await request(app).post('/api/shop/checkout').send({ lines: [{ sku: 'PV-9', quantity: 1 }] });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'unknown', sku: 'PV-9' });
    expect(stripe.createSession).not.toHaveBeenCalled();
  });

  it('refuses when someone else holds the last one', async () => {
    const store = new FakeStore();
    store.failReserve = true;
    const { app, stripe } = appWith(store);
    const res = await request(app).post('/api/shop/checkout').send({ lines: [{ sku: 'PV-1', quantity: 1 }] });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('out_of_stock');
    expect(stripe.createSession).not.toHaveBeenCalled();
  });

  // KAN-68: no payments while the shop takes Christmas reservations.
  it('refuses checkout in reserve mode, opening nothing', async () => {
    vi.stubEnv('SHOP_MODE', 'reserve');
    try {
      const { app, store, stripe } = appWith();
      const res = await request(app).post('/api/shop/checkout').send({ lines: [{ sku: 'PV-1', quantity: 1 }] });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('reserve_only');
      expect(store.reserved).toHaveLength(0);
      expect(stripe.createSession).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses more than 10 of an item', async () => {
    const { app } = appWith();
    expect((await request(app).post('/api/shop/checkout').send({ lines: [{ sku: 'PV-1', quantity: 11 }] })).status).toBe(400);
  });

  it('releases the hold if Stripe fails', async () => {
    const stripe = { createSession: vi.fn(async (_params: Stripe.Checkout.SessionCreateParams): Promise<{ id: string; url: string | null }> => Promise.reject(new Error('stripe down'))) };
    const { app, store } = appWith(new FakeStore(), stripe);
    const res = await request(app).post('/api/shop/checkout').send({ lines: [{ sku: 'PV-1', quantity: 1 }] });
    expect(res.status).toBe(503);
    expect(store.released).toEqual(store.reserved);
  });

  it('fills in a signed-in buyer’s email', async () => {
    const { app, stripe } = appWith(new FakeStore(), stripeFake(), async () => ({ id: 'user-a', email: 'a@example.com' }));
    await request(app).post('/api/shop/checkout').send({ lines: [{ sku: 'PV-1', quantity: 1 }] });
    expect((stripe.createSession.mock.calls[0][0] as Stripe.Checkout.SessionCreateParams).customer_email).toBe('a@example.com');
  });

  it('refuses a checkout started from another website', async () => {
    const { app } = appWith();
    const res = await request(app).post('/api/shop/checkout').set('Host', 'pranaveda.app').set('Origin', 'https://evil.example').send({ lines: [{ sku: 'PV-1', quantity: 1 }] });
    expect(res.status).toBe(403);
  });
});

describe('checkout from the iPhone app (KAN-56)', () => {
  it('returns the session id with its address, and comes back through the app’s return page', async () => {
    const { app, stripe } = appWith();
    const res = await request(app).post('/api/shop/checkout').send({ client: 'ios', lines: [{ sku: 'PV-1', quantity: 1 }] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_1', id: 'cs_test_1' });
    const params = stripe.createSession.mock.calls[0][0] as Stripe.Checkout.SessionCreateParams;
    expect(params.success_url).toMatch(/\/api\/shop\/app-return\?session=\{CHECKOUT_SESSION_ID\}$/);
  });

  it('treats the Android app the same way (KAN-57)', async () => {
    const { app, stripe } = appWith();
    const res = await request(app).post('/api/shop/checkout').send({ client: 'android', lines: [{ sku: 'PV-1', quantity: 1 }] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_1', id: 'cs_test_1' });
    const params = stripe.createSession.mock.calls[0][0] as Stripe.Checkout.SessionCreateParams;
    expect(params.success_url).toMatch(/\/api\/shop\/app-return\?session=\{CHECKOUT_SESSION_ID\}$/);
    expect(params.cancel_url).toMatch(/\/api\/shop\/app-return\?cancel=1$/);
  });

  it('leaves the website’s checkout as it was', async () => {
    const { app, stripe } = appWith();
    const res = await request(app).post('/api/shop/checkout').send({ client: 'web', lines: [{ sku: 'PV-1', quantity: 1 }] });
    expect(res.body).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    expect((stripe.createSession.mock.calls[0][0] as Stripe.Checkout.SessionCreateParams).success_url).toMatch(/\/shop\?shop_order=/);
  });
});

describe('GET /api/shop/app-return', () => {
  it('hands a paid checkout back to the app, with a link in case Safari asks first', async () => {
    const { app } = appWith();
    const res = await request(app).get('/api/shop/app-return?session=cs_test_a1B2');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.text).toContain('pranaveda://shop/order?session=cs_test_a1B2');
    expect(res.text).toMatch(/<a [^>]*href="pranaveda:\/\/shop\/order\?session=cs_test_a1B2"/);
  });

  it('goes back to the cart after cancelling, or for anything that isn’t a Stripe session', async () => {
    const { app } = appWith();
    for (const q of ['cancel=1', 'session=nope', 'session=cs_test_1%22%3E%3Cscript%3E', '']) {
      const res = await request(app).get(`/api/shop/app-return?${q}`);
      expect(res.status, q).toBe(200);
      expect(res.text, q).toContain('pranaveda://shop/cart');
      expect(res.text, q).not.toContain('<script>alert');
      expect(res.text, q).not.toContain('shop/order');
    }
  });
});

describe('POST /api/shop/stripe-webhook', () => {
  it('rejects a missing or wrong signature and changes nothing', async () => {
    const { app, store } = appWith();
    const event = sessionEvent('checkout.session.completed');
    expect((await post(app, event, 'bad')).status).toBe(400);
    expect((await request(app).post('/api/shop/stripe-webhook').set('Content-Type', 'application/json').send(JSON.stringify(event))).status).toBe(400);
    expect(store.completed).toEqual([]);
  });

  it('turns a paid session into an order', async () => {
    const { app, store } = appWith();
    expect((await post(app, sessionEvent('checkout.session.completed'))).status).toBe(200);
    expect(store.completed).toEqual(['evt_1']);
    expect(store.orders.get('cs_test_1')).toEqual({ number: 'PV-1001', totalCents: 6300, email: 'buyer@example.com' });
  });

  it('answers 200 to the same event twice, making one order', async () => {
    const { app, store } = appWith();
    await post(app, sessionEvent('checkout.session.completed'));
    expect((await post(app, sessionEvent('checkout.session.completed'))).status).toBe(200);
    expect(store.orders.size).toBe(1);
  });

  it('waits for an unpaid session instead of making an order', async () => {
    const { app, store } = appWith();
    await post(app, sessionEvent('checkout.session.completed', 'evt_2', { payment_status: 'unpaid' }));
    expect(store.completed).toEqual([]);
  });

  it('releases the hold when a session expires', async () => {
    const { app, store } = appWith();
    expect((await post(app, sessionEvent('checkout.session.expired', 'evt_3', { payment_status: 'unpaid' }))).status).toBe(200);
    expect(store.released).toEqual(['chk_1']);
  });

  it('ignores events it doesn’t handle', async () => {
    const { app } = appWith();
    expect((await post(app, { id: 'evt_4', type: 'customer.created', data: { object: {} } })).status).toBe(200);
  });
});

// KAN-53: refunds are made in Stripe's dashboard; PranaVeda follows along.
// Stripe sends the charge's running refunded total, so two partial refunds
// arrive as two events with the total so far.
const chargeRefunded = (id: string, amountRefunded: number, over: object = {}) => ({
  id,
  type: 'charge.refunded',
  data: { object: { id: 'ch_1', object: 'charge', amount: 6300, amount_refunded: amountRefunded, refunded: amountRefunded >= 6300, payment_intent: 'pi_1', ...over } },
});
const disputeCreated = (id = 'evt_d1', over: object = {}) => ({
  id,
  type: 'charge.dispute.created',
  data: { object: { id: 'dp_1', object: 'dispute', amount: 6300, reason: 'fraudulent', charge: 'ch_1', payment_intent: 'pi_1', ...over } },
});

describe('refunds and disputes from Stripe', () => {
  it('a full refund marks the order refunded and emails the buyer once', async () => {
    const { app, store, notify } = appWith();
    expect((await post(app, chargeRefunded('evt_r1', 6300))).status).toBe(200);
    expect(store.paid).toMatchObject({ status: 'refunded', refundedCents: 6300 });
    expect(notify.refunded).toHaveBeenCalledTimes(1);
    expect(notify.refunded.mock.calls[0][0]).toMatchObject({ number: 'PV-1001', email: 'buyer@example.com', amountCents: 6300, full: true });
  });

  it('a partial refund records the amount and keeps the order’s status', async () => {
    const { app, store, notify } = appWith();
    await post(app, chargeRefunded('evt_r1', 2000));
    expect(store.paid).toMatchObject({ status: 'paid', refundedCents: 2000 });
    expect(notify.refunded.mock.calls[0][0]).toMatchObject({ amountCents: 2000, refundedCents: 2000, full: false });
  });

  it('two partial refunds add up, and the same event twice counts once', async () => {
    const { app, store, notify } = appWith();
    await post(app, chargeRefunded('evt_r1', 2000));
    await post(app, chargeRefunded('evt_r2', 3500));
    expect((await post(app, chargeRefunded('evt_r2', 3500))).status).toBe(200);
    expect(store.paid.refundedCents).toBe(3500);
    expect(notify.refunded).toHaveBeenCalledTimes(2);
    expect(notify.refunded.mock.calls[1][0]).toMatchObject({ amountCents: 1500, refundedCents: 3500 });
  });

  it('ignores a refund for a payment that isn’t a shop order', async () => {
    const { app, notify } = appWith();
    expect((await post(app, chargeRefunded('evt_r1', 500, { payment_intent: 'pi_other' }))).status).toBe(200);
    expect(notify.refunded).not.toHaveBeenCalled();
  });

  it('a dispute marks the order “needs attention” and alerts the store', async () => {
    const { app, store, notify } = appWith();
    expect((await post(app, disputeCreated())).status).toBe(200);
    expect(store.paid.status).toBe('needs_attention');
    expect(store.disputes[0]).toMatchObject({ paymentIntent: 'pi_1', detail: { reason: 'fraudulent', amountCents: 6300 } });
    expect(notify.storeAlert).toHaveBeenCalledTimes(1);
    expect(notify.storeAlert.mock.calls[0].join(' ')).toMatch(/PV-1001/);
    await post(app, disputeCreated());
    expect(notify.storeAlert).toHaveBeenCalledTimes(1);
  });

  it('checks the signature on these events too', async () => {
    const { app, store, notify } = appWith();
    for (const event of [chargeRefunded('evt_r1', 6300), disputeCreated()]) {
      expect((await post(app, event, 't=1,v1=bad')).status).toBe(400);
      expect((await request(app).post('/api/shop/stripe-webhook').set('Content-Type', 'application/json').send(JSON.stringify(event))).status).toBe(400);
    }
    expect(store.paid).toMatchObject({ status: 'paid', refundedCents: 0 });
    expect(notify.refunded).not.toHaveBeenCalled();
    expect(notify.storeAlert).not.toHaveBeenCalled();
  });

  it('still answers 200 when the email can’t be sent, so Stripe doesn’t resend a refund already recorded', async () => {
    const notify = notifierFake();
    notify.refunded.mockRejectedValueOnce(new Error('mail down'));
    const { app, store } = appWith(new FakeStore(), stripeFake(), undefined, notify);
    expect((await post(app, chargeRefunded('evt_r1', 6300))).status).toBe(200);
    expect(store.paid.status).toBe('refunded');
  });
});

// KAN-51: the store hears about every new order.
describe('new order alerts', () => {
  it('alerts the store once per order, with the order’s details (cases 1 and 3)', async () => {
    const { app, notify } = appWith();
    await post(app, sessionEvent('checkout.session.completed'));
    await post(app, sessionEvent('checkout.session.completed')); // Stripe sending it again
    expect(notify.orderPlaced).toHaveBeenCalledTimes(1);
    expect(notify.orderPlaced.mock.calls[0][0]).toMatchObject({
      number: 'PV-1001',
      status: 'paid',
      email: 'buyer@example.com',
      shippingName: 'Asha',
      shippingAddress: { line1: '1 Lotus Way', city: 'Austin' },
      items: [{ name: 'Leo bag', quantity: 1, priceCents: 5500 }],
      subtotalCents: 5500,
      shippingCents: 800,
      totalCents: 6300,
    });
  });

  it('says when a paid order needs attention (case 2)', async () => {
    const store = new FakeStore();
    store.nextStatus = 'needs_attention';
    const { app, notify } = appWith(store);
    await post(app, sessionEvent('checkout.session.completed'));
    expect(notify.orderPlaced.mock.calls[0][0]).toMatchObject({ status: 'needs_attention' });
  });

  it('still records the order and answers 200 when the alert can’t be sent (case 4)', async () => {
    const notify = notifierFake();
    notify.orderPlaced.mockRejectedValueOnce(new Error('Cloudflare is down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, store } = appWith(new FakeStore(), stripeFake(), undefined, notify);
    expect((await post(app, sessionEvent('checkout.session.completed'))).status).toBe(200);
    expect(store.orders.get('cs_test_1')?.number).toBe('PV-1001');
    vi.restoreAllMocks();
  });
});

describe('GET /api/shop/order', () => {
  it('shows the order number only for a real, paid order', async () => {
    const { app } = appWith();
    expect((await request(app).get('/api/shop/order?session=cs_test_1')).status).toBe(404);
    await post(app, sessionEvent('checkout.session.completed'));
    const res = await request(app).get('/api/shop/order?session=cs_test_1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ number: 'PV-1001', totalCents: 6300 });
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect((await request(app).get('/api/shop/order?session=nope')).status).toBe(404);
  });
});

describe('secrets', () => {
  it('never puts the Stripe key in website code', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => (statSync(`${dir}/${f}`).isDirectory() ? walk(`${dir}/${f}`) : [`${dir}/${f}`]));
    const offenders = walk('src').filter((f) => /STRIPE_|sk_test_|sk_live_/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
