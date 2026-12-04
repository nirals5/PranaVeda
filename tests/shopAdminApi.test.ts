import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARRIERS, isAdmin, registerAdminRoutes, trackingUrl, type AdminStore, type OrderDetail, type OrderSummary, type ReturnLine } from '../api/_lib/shopAdmin.js';

// KAN-52: the admin orders page's API. Sign-in and the database are faked;
// tests/shopAdmin.integration.test.ts uses the real database.

const summary = (number: string, status: OrderSummary['status'], createdAt: string, email = 'buyer@example.com'): OrderSummary => ({
  number,
  status,
  createdAt,
  email,
  shippingName: 'Test Buyer',
  totalCents: 6300,
  itemCount: 1,
  returnOwedCents: 0,
  returnPendingCents: 0,
});

class FakeStore implements AdminStore {
  orders = [summary('PV-1001', 'paid', '2026-12-01T10:00:00Z'), summary('PV-1002', 'shipped', '2026-12-01T11:00:00Z'), summary('PV-1003', 'refunded', '2026-12-01T12:00:00Z')];
  shipped: { number: string; carrier: string; tracking: string; actor: string }[] = [];
  lastQuery: unknown;
  async listOrders(query: { status?: string; q?: string }) {
    this.lastQuery = query;
    return this.orders.filter((o) => !query.status || o.status === query.status);
  }
  async getOrder(number: string): Promise<OrderDetail | null> {
    const o = this.orders.find((x) => x.number === number);
    return o
      ? { ...o, refundedCents: 0, subtotalCents: 5500, shippingCents: 800, taxCents: 0, shippingAddress: { line1: '1 Test Street', city: 'Testville', state: 'TX', postal_code: '78701', country: 'US' }, carrier: null, trackingNumber: null, items: [], history: [] }
      : null;
  }
  async markShipped(number: string, carrier: string, tracking: string, actor: string) {
    const o = this.orders.find((x) => x.number === number);
    if (!o) return 'not_found' as const;
    if (o.status === 'shipped') return 'already_shipped' as const;
    if (o.status === 'refunded') return 'refunded' as const;
    o.status = 'shipped';
    this.shipped.push({ number, carrier, tracking, actor });
    return 'ok' as const;
  }
  returns: { number: string; items: ReturnLine[]; actor: string }[] = [];
  ordered = 2;
  async receiveReturn(number: string, items: ReturnLine[], actor: string) {
    if (!this.orders.some((o) => o.number === number)) return 'not_found' as const;
    const already = this.returns.flatMap((r) => r.items).reduce((n, i) => n + i.quantity, 0);
    if (already + items.reduce((n, i) => n + i.quantity, 0) > this.ordered) return 'too_many' as const;
    this.returns.push({ number, items, actor });
    return 'ok' as const;
  }
  async lowStock(threshold: number) {
    return [{ sku: 'PV-1', productName: 'Leo bag', option: null, available: threshold, stockOnHand: threshold }];
  }
}

// "Authorization: someone@example.com" signs in as that email; none is a guest.
const fakeUser = async (req: Request, res: Response) => {
  const email = req.headers.authorization;
  if (!email) {
    res.status(401).json({ error: 'not_signed_in' });
    return null;
  }
  return { id: `user-${email}`, email };
};

const appWith = (store = new FakeStore()) => {
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app, { store, userOf: fakeUser as never });
  return { app, store };
};
const ADMIN = 'Owner@Example.com';

beforeEach(() => vi.stubEnv('SHOP_ADMIN_EMAILS', 'owner@example.com, partner@example.com'));
afterEach(() => vi.unstubAllEnvs());

describe('who is an admin', () => {
  it('is anyone named in SHOP_ADMIN_EMAILS, ignoring case and spaces', () => {
    expect(isAdmin('OWNER@example.com')).toBe(true);
    expect(isAdmin('partner@example.com')).toBe(true);
    expect(isAdmin('someone@example.com')).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });

  it('is nobody when the setting is empty', () => {
    vi.stubEnv('SHOP_ADMIN_EMAILS', '');
    expect(isAdmin('owner@example.com')).toBe(false);
  });
});

describe('tracking links', () => {
  it('links the big carriers and leaves others as text', () => {
    expect(trackingUrl('USPS', '9400 1000 0000')).toBe('https://tools.usps.com/go/TrackConfirmAction?tLabels=940010000000');
    expect(trackingUrl('UPS', '1Z999')).toBe('https://www.ups.com/track?tracknum=1Z999');
    expect(trackingUrl('FedEx', '1234')).toBe('https://www.fedex.com/fedextrack/?trknbr=1234');
    expect(trackingUrl('Other', 'ABC')).toBeNull();
    expect(CARRIERS).toContain('USPS');
  });
});

describe('/api/shop/admin', () => {
  const paths = ['/api/shop/admin/orders', '/api/shop/admin/orders/PV-1001', '/api/shop/admin/low-stock', '/api/shop/admin/me'];

  it('turns away guests and signed-in people who aren’t admins', async () => {
    const { app } = appWith();
    for (const path of paths) {
      expect((await request(app).get(path)).status, path).toBe(401);
      expect((await request(app).get(path).set('Authorization', 'someone@example.com')).status, path).toBe(403);
    }
    expect((await request(app).post('/api/shop/admin/orders/PV-1001/ship').set('Authorization', 'someone@example.com').send({ carrier: 'USPS', tracking: '9400' })).status).toBe(403);
  });

  // KAN-58: the app asks this to decide whether to show the Shop orders link.
  it('tells an admin they are one, without caching the answer', async () => {
    const { app } = appWith();
    const res = await request(app).get('/api/shop/admin/me').set('Authorization', ADMIN);
    expect([res.status, res.body]).toEqual([200, { admin: true }]);
    expect(res.headers['cache-control']).toMatch(/no-store/);
  });

  it('lists orders newest first, filtered by status and search', async () => {
    const { app, store } = appWith();
    const all = await request(app).get('/api/shop/admin/orders').set('Authorization', ADMIN);
    expect(all.status).toBe(200);
    expect(all.body.orders.map((o: OrderSummary) => o.number)).toEqual(['PV-1003', 'PV-1002', 'PV-1001']);
    expect(all.headers['cache-control']).toMatch(/no-store/);
    const paid = await request(app).get('/api/shop/admin/orders?status=paid&q=buyer').set('Authorization', ADMIN);
    expect(paid.body.orders.map((o: OrderSummary) => o.number)).toEqual(['PV-1001']);
    expect(store.lastQuery).toEqual({ status: 'paid', q: 'buyer' });
  });

  it('lists returns still to refund (KAN-63)', async () => {
    const { app, store } = appWith();
    await request(app).get('/api/shop/admin/orders?status=to_refund').set('Authorization', ADMIN);
    expect(store.lastQuery).toEqual({ status: 'to_refund', q: undefined });
  });

  it('ignores a status it doesn’t know', async () => {
    const { app, store } = appWith();
    await request(app).get('/api/shop/admin/orders?status=bogus').set('Authorization', ADMIN);
    expect(store.lastQuery).toEqual({ status: undefined, q: undefined });
  });

  it('shows one order, or 404', async () => {
    const { app } = appWith();
    expect((await request(app).get('/api/shop/admin/orders/PV-1001').set('Authorization', ADMIN)).body.order.number).toBe('PV-1001');
    expect((await request(app).get('/api/shop/admin/orders/PV-9999').set('Authorization', ADMIN)).status).toBe(404);
  });

  it('marks an order shipped with a carrier and tracking number, recording who did it', async () => {
    const { app, store } = appWith();
    const res = await request(app).post('/api/shop/admin/orders/PV-1001/ship').set('Authorization', ADMIN).send({ carrier: 'USPS', tracking: ' 9400 1000 ' });
    expect(res.status).toBe(200);
    expect(store.shipped).toEqual([{ number: 'PV-1001', carrier: 'USPS', tracking: '9400 1000', actor: 'owner@example.com' }]);
  });

  it('needs a carrier and a tracking number', async () => {
    const { app, store } = appWith();
    for (const body of [{}, { carrier: 'USPS' }, { tracking: '9400' }, { carrier: 'Pigeon', tracking: '9400' }, { carrier: 'USPS', tracking: 'x'.repeat(65) }]) {
      expect((await request(app).post('/api/shop/admin/orders/PV-1001/ship').set('Authorization', ADMIN).send(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(store.shipped).toEqual([]);
  });

  it('won’t ship an order twice, or one that was refunded', async () => {
    const { app } = appWith();
    const twice = await request(app).post('/api/shop/admin/orders/PV-1002/ship').set('Authorization', ADMIN).send({ carrier: 'UPS', tracking: '1Z9' });
    expect([twice.status, twice.body.error]).toEqual([409, 'already_shipped']);
    const refunded = await request(app).post('/api/shop/admin/orders/PV-1003/ship').set('Authorization', ADMIN).send({ carrier: 'UPS', tracking: '1Z9' });
    expect([refunded.status, refunded.body.error]).toEqual([409, 'refunded']);
    expect((await request(app).post('/api/shop/admin/orders/PV-9999/ship').set('Authorization', ADMIN).send({ carrier: 'UPS', tracking: '1Z9' })).status).toBe(404);
  });

  it('refuses shipping sent from another website', async () => {
    const { app } = appWith();
    const res = await request(app)
      .post('/api/shop/admin/orders/PV-1001/ship')
      .set('Authorization', ADMIN)
      .set('Host', 'pranaveda.app')
      .set('Origin', 'https://evil.example')
      .send({ carrier: 'USPS', tracking: '9400' });
    expect(res.status).toBe(403);
  });

  // KAN-53: Return received.
  const returnOf = (app: express.Express, body: unknown, number = 'PV-1002') =>
    request(app).post(`/api/shop/admin/orders/${number}/return`).set('Authorization', ADMIN).send(body as object);

  it('records a return, saying which items go back into stock, and who received it', async () => {
    const { app, store } = appWith();
    const res = await returnOf(app, { items: [{ sku: 'PV-1', quantity: 1, resellable: true }] });
    expect(res.status).toBe(200);
    expect(res.body.order.number).toBe('PV-1002');
    expect(store.returns).toEqual([{ number: 'PV-1002', items: [{ sku: 'PV-1', quantity: 1, resellable: true }], actor: 'owner@example.com' }]);
  });

  it('needs at least one item, each with a whole quantity and a stock choice', async () => {
    const { app, store } = appWith();
    for (const body of [
      {},
      { items: [] },
      { items: [{ sku: 'PV-1', quantity: 0, resellable: true }] },
      { items: [{ sku: 'PV-1', quantity: 1.5, resellable: true }] },
      { items: [{ sku: 'PV-1', quantity: 1 }] },
      { items: [{ quantity: 1, resellable: false }] },
      { items: [{ sku: 'PV-1', quantity: 1, resellable: true }, { sku: 'PV-1', quantity: 1, resellable: false }] },
    ]) {
      expect((await returnOf(app, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(store.returns).toEqual([]);
  });

  it('won’t take back more than was ordered', async () => {
    const { app, store } = appWith();
    expect((await returnOf(app, { items: [{ sku: 'PV-1', quantity: 3, resellable: true }] })).body.error).toBe('too_many');
    await returnOf(app, { items: [{ sku: 'PV-1', quantity: 2, resellable: false }] });
    const again = await returnOf(app, { items: [{ sku: 'PV-1', quantity: 1, resellable: true }] });
    expect([again.status, again.body.error]).toEqual([409, 'too_many']);
    expect(store.returns).toHaveLength(1);
    expect((await returnOf(app, { items: [{ sku: 'PV-1', quantity: 1, resellable: true }] }, 'PV-9999')).status).toBe(404);
  });

  it('keeps returns for admins, from this website', async () => {
    const { app, store } = appWith();
    const body = { items: [{ sku: 'PV-1', quantity: 1, resellable: true }] };
    expect((await request(app).post('/api/shop/admin/orders/PV-1002/return').set('Authorization', 'someone@example.com').send(body)).status).toBe(403);
    expect((await request(app).post('/api/shop/admin/orders/PV-1002/return').send(body)).status).toBe(401);
    const cross = await request(app).post('/api/shop/admin/orders/PV-1002/return').set('Authorization', ADMIN).set('Host', 'pranaveda.app').set('Origin', 'https://evil.example').send(body);
    expect(cross.status).toBe(403);
    expect(store.returns).toEqual([]);
  });

  it('lists low stock at or under the threshold', async () => {
    const { app } = appWith();
    const res = await request(app).get('/api/shop/admin/low-stock').set('Authorization', ADMIN);
    expect(res.body.threshold).toBe(3);
    expect(res.body.variants[0]).toMatchObject({ sku: 'PV-1', available: 3 });
  });
});
