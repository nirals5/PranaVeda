import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MAX_LINES, parseCartLines, registerCartRoutes, type CartStore } from '../api/_lib/shopCart.js';

// KAN-49: /api/shop/cart keeps a signed-in user's cart. The database and
// sign-in are faked; tests/shopCart.integration.test.ts uses the real ones.

class MemoryStore implements CartStore {
  carts = new Map<string, unknown[]>();
  async get(userId: string) {
    return (this.carts.get(userId) ?? []) as never;
  }
  async put(userId: string, lines: unknown[]) {
    this.carts.set(userId, lines);
  }
}

// "Authorization: user-a" signs in as user-a; no header is a guest.
const fakeUser = async (req: Request, res: Response) => {
  const id = req.headers.authorization;
  if (!id) {
    res.status(401).json({ error: 'not_signed_in' });
    return null;
  }
  return { id };
};

const appWith = (store = new MemoryStore()) => {
  const app = express();
  app.use(express.json());
  registerCartRoutes(app, store, fakeUser as never);
  return { app, store };
};

const line = (sku: string, quantity = 1) => ({ sku, productId: 'leo-bag', priceCents: 5500, quantity });

describe('cart lines from a request', () => {
  it('accepts a list of lines', () => {
    expect(parseCartLines([line('PV-1', 2)])).toEqual([line('PV-1', 2)]);
  });

  it('refuses anything else', () => {
    const bad = [
      undefined,
      {},
      [{ sku: '', productId: 'x', priceCents: 1, quantity: 1 }],
      [line('PV-1', 0)],
      [line('PV-1', 11)],
      [line('PV-1', 1.5)],
      [{ ...line('PV-1'), priceCents: -1 }],
      [{ ...line('PV-1'), sku: 'x'.repeat(65) }],
      Array.from({ length: MAX_LINES + 1 }, (_, i) => line(`PV-${i}`)),
    ];
    for (const body of bad) expect(parseCartLines(body), JSON.stringify(body)?.slice(0, 80)).toBeNull();
  });

  it('joins duplicate lines, capped at 10', () => {
    expect(parseCartLines([line('PV-1', 6), line('PV-1', 7)])).toEqual([line('PV-1', 10)]);
  });
});

describe('/api/shop/cart', () => {
  it('is for signed-in users only', async () => {
    const { app } = appWith();
    expect((await request(app).get('/api/shop/cart')).status).toBe(401);
    expect((await request(app).put('/api/shop/cart').send({ lines: [] })).status).toBe(401);
  });

  it('saves and returns the signed-in user’s cart, and only theirs', async () => {
    const { app } = appWith();
    const put = await request(app).put('/api/shop/cart').set('Authorization', 'user-a').send({ lines: [line('PV-1', 2)] });
    expect(put.status).toBe(200);
    expect((await request(app).get('/api/shop/cart').set('Authorization', 'user-a')).body).toEqual({ lines: [line('PV-1', 2)] });
    expect((await request(app).get('/api/shop/cart').set('Authorization', 'user-b')).body).toEqual({ lines: [] });
  });

  it('refuses a bad cart and keeps the old one', async () => {
    const { app } = appWith();
    await request(app).put('/api/shop/cart').set('Authorization', 'user-a').send({ lines: [line('PV-1')] });
    const bad = await request(app).put('/api/shop/cart').set('Authorization', 'user-a').send({ lines: [line('PV-1', 99)] });
    expect(bad.status).toBe(400);
    expect((await request(app).get('/api/shop/cart').set('Authorization', 'user-a')).body.lines).toEqual([line('PV-1')]);
  });

  it('refuses a cart sent from another website', async () => {
    const { app } = appWith();
    const res = await request(app)
      .put('/api/shop/cart')
      .set('Authorization', 'user-a')
      .set('Host', 'pranaveda.app')
      .set('Origin', 'https://evil.example')
      .send({ lines: [line('PV-1')] });
    expect(res.status).toBe(403);
  });

  it('is never cached', async () => {
    const { app } = appWith();
    const res = await request(app).get('/api/shop/cart').set('Authorization', 'user-a');
    expect(res.headers['cache-control']).toMatch(/no-store/);
  });
});
