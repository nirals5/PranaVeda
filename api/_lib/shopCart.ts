import type { Express, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { getDb, schema } from './db.js';
import { isSameOrigin, requireUser } from './http.js';
import { MAX_LINES, cartLineFrom, joinLines, type CartLine } from './cartLines.js';

export { MAX_LINES };

// A signed-in user's cart (KAN-49), so it follows them between devices:
// GET and PUT /api/shop/cart. A guest's cart never leaves their device.

export interface CartStore {
  get(userId: string): Promise<CartLine[]>;
  put(userId: string, lines: CartLine[]): Promise<void>;
}

type UserOf = (req: Request, res: Response) => Promise<{ id: string } | null>;

// The lines from a request body, or null if anything is wrong with them.
export function parseCartLines(body: unknown): CartLine[] | null {
  if (!Array.isArray(body) || body.length > MAX_LINES) return null;
  const lines = body.map((v) => cartLineFrom(v, false));
  if (lines.some((l) => !l)) return null;
  return joinLines(lines as CartLine[]);
}

export const dbCartStore: CartStore = {
  async get(userId) {
    const { shopCarts } = schema;
    const [row] = await getDb().select({ lines: shopCarts.lines }).from(shopCarts).where(sql`${shopCarts.userId} = ${userId}`);
    return (row?.lines as CartLine[] | undefined) ?? [];
  },
  async put(userId, lines) {
    const { shopCarts } = schema;
    await getDb()
      .insert(shopCarts)
      .values({ userId, lines })
      .onConflictDoUpdate({ target: shopCarts.userId, set: { lines, updatedAt: sql`now()` } });
  },
};

export function registerCartRoutes(app: Express, store: CartStore = dbCartStore, userOf: UserOf = requireUser) {
  const failed = (res: Response, err: unknown) => {
    console.error('[shop] cart failed:', err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(503).json({ error: 'cart_unavailable' });
  };

  app.get('/api/shop/cart', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const user = await userOf(req, res);
      if (!user) return;
      res.json({ lines: await store.get(user.id) });
    } catch (err) {
      failed(res, err);
    }
  });

  app.put('/api/shop/cart', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isSameOrigin(req)) return res.status(403).json({ error: 'cross_origin' });
    try {
      const user = await userOf(req, res);
      if (!user) return;
      const lines = parseCartLines(req.body?.lines);
      if (!lines) return res.status(400).json({ error: 'invalid_cart' });
      await store.put(user.id, lines);
      res.json({ lines });
    } catch (err) {
      failed(res, err);
    }
  });
}
