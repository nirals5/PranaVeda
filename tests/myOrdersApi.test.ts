import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { buyerStatus, registerMyOrdersRoutes, type MyOrder, type MyOrdersStore } from '../api/_lib/shopMyOrders.js';

// KAN-54: GET /api/shop/orders, a signed-in buyer's own orders. Sign-in and
// the database are faked; tests/myOrders.integration.test.ts uses the real one.

const order = (number: string): MyOrder => ({
  number,
  createdAt: '2026-12-01T22:33:06.000Z',
  status: 'shipped',
  totalCents: 6300,
  refundedCents: 0,
  items: [{ name: 'Leo bag', option: null, priceCents: 5500, quantity: 1 }],
  carrier: 'USPS',
  trackingNumber: '9400 1',
  trackingUrl: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=94001',
  returnInProgress: false,
});

class FakeStore implements MyOrdersStore {
  asked: { userId: string; email: string | null }[] = [];
  async ordersFor(userId: string, email: string | null) {
    this.asked.push({ userId, email });
    return userId === 'user-a' ? [order('PV-1001')] : [];
  }
}

// "Authorization: <id>|<email>" signs in; none is a guest.
const fakeUser = async (req: Request, res: Response) => {
  const header = req.headers.authorization;
  if (!header) {
    res.status(401).json({ error: 'not_signed_in' });
    return null;
  }
  const [id, email] = header.split('|');
  return { id, email: email || null };
};

const appWith = () => {
  const store = new FakeStore();
  const app = express();
  registerMyOrdersRoutes(app, { store, userOf: fakeUser as never });
  return { app, store };
};

describe('GET /api/shop/orders', () => {
  it('turns a guest away', async () => {
    const { app, store } = appWith();
    expect((await request(app).get('/api/shop/orders')).status).toBe(401);
    expect(store.asked).toEqual([]);
  });

  it('returns only the signed-in buyer’s orders, never cached', async () => {
    const { app, store } = appWith();
    const a = await request(app).get('/api/shop/orders').set('Authorization', 'user-a|a@example.com');
    expect(a.status).toBe(200);
    expect(a.body.orders.map((o: MyOrder) => o.number)).toEqual(['PV-1001']);
    expect(a.headers['cache-control']).toMatch(/no-store/);
    const b = await request(app).get('/api/shop/orders').set('Authorization', 'user-b|');
    expect(b.body.orders).toEqual([]);
    expect(store.asked).toEqual([
      { userId: 'user-a', email: 'a@example.com' },
      { userId: 'user-b', email: null },
    ]);
  });
});

// KAN-68: in reserve mode the website hides My orders for buyers with none.
describe('GET /api/shop/orders in reserve mode', () => {
  it('says the shop is taking reservations', async () => {
    vi.stubEnv('SHOP_MODE', 'reserve');
    try {
      const { app } = appWith();
      const res = await request(app).get('/api/shop/orders').set('Authorization', 'user-b|');
      expect(res.body).toEqual({ orders: [], mode: 'reserve' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('adds nothing with the switch off', async () => {
    const { app } = appWith();
    expect((await request(app).get('/api/shop/orders').set('Authorization', 'user-b|')).body).toEqual({ orders: [] });
  });
});

describe('what the buyer sees as the status', () => {
  it('keeps the store’s own “needs attention” to itself', () => {
    expect(buyerStatus('paid')).toBe('paid');
    expect(buyerStatus('needs_attention')).toBe('paid');
    expect(buyerStatus('shipped')).toBe('shipped');
    expect(buyerStatus('refunded')).toBe('refunded');
  });
});
