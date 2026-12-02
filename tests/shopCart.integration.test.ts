import 'dotenv/config';
import express from 'express';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '../api/_lib/db.js';
import { registerCartRoutes } from '../api/_lib/shopCart.js';
import { signAccessToken } from '../api/_lib/tokens.js';
import { SECRET_A, useSecrets } from './helpers.js';

// KAN-49: /api/shop/cart against the real database and real sign-in. Skipped
// when no database is configured; every account created here is deleted
// afterwards (its cart goes with it).

const hasDb = !!(process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL);
const { users } = schema;

const app = express();
app.use(express.json());
registerCartRoutes(app);

const line = (sku: string, quantity = 1) => ({ sku, productId: 'leo-bag', priceCents: 5500, quantity });

describe.skipIf(!hasDb)('shop cart, real database', () => {
  const created: string[] = [];

  const newUser = async () => {
    const [user] = await getDb().insert(users).values({ displayName: 'vitest cart' }).returning({ id: users.id });
    created.push(user.id);
    return `Bearer ${await signAccessToken({ userId: user.id, sessionId: 'test', scope: [] }, 'app')}`;
  };

  beforeAll(() => useSecrets(SECRET_A));
  afterAll(async () => {
    if (created.length) await getDb().delete(users).where(inArray(users.id, created));
  });

  it('keeps each account’s cart, and only its own', async () => {
    const a = await newUser();
    const b = await newUser();
    expect((await request(app).get('/api/shop/cart').set('Authorization', a)).body).toEqual({ lines: [] });
    await request(app).put('/api/shop/cart').set('Authorization', a).send({ lines: [line('PV-1', 2)] }).expect(200);
    await request(app).put('/api/shop/cart').set('Authorization', a).send({ lines: [line('PV-1', 3), line('PV-3')] }).expect(200);
    expect((await request(app).get('/api/shop/cart').set('Authorization', a)).body.lines).toEqual([line('PV-1', 3), line('PV-3')]);
    expect((await request(app).get('/api/shop/cart').set('Authorization', b)).body.lines).toEqual([]);
  });

  it('is refused without signing in', async () => {
    expect((await request(app).get('/api/shop/cart')).status).toBe(401);
  });
});
