import type { Express, Request, Response } from 'express';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { getDb, schema } from './db.js';
import { requireUser } from './http.js';
import { returnOwedSql, returnPendingSql } from './shopReturns.js';
import { trackingUrl } from './shopShipping.js';
import { reserveMode } from './shopMode.js';

// My orders (KAN-54): GET /api/shop/orders, a signed-in buyer's own orders,
// for the Profile screen. Only what the buyer needs to see: no address or
// email, and the store's internal "needs attention" shows as paid.

export type BuyerStatus = 'paid' | 'shipped' | 'refunded';

export interface MyOrder {
  number: string;
  createdAt: string;
  status: BuyerStatus;
  totalCents: number;
  refundedCents: number;
  items: { name: string; option: string | null; priceCents: number; quantity: number }[];
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  // KAN-63: items came back and their refund hasn't been sent yet.
  returnInProgress: boolean;
}

export interface MyOrdersStore {
  // email: the account's verified email, or null. Guest orders placed with
  // it are linked to the account first.
  ordersFor(userId: string, email: string | null): Promise<MyOrder[]>;
}

type UserOf = (req: Request, res: Response) => Promise<{ id: string; email: string | null } | null>;

export function buyerStatus(status: string): BuyerStatus {
  return status === 'shipped' || status === 'refunded' ? status : 'paid';
}

export function registerMyOrdersRoutes(app: Express, deps: { store: MyOrdersStore; userOf?: UserOf }) {
  const userOf = deps.userOf ?? requireUser;
  app.get('/api/shop/orders', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const user = await userOf(req, res);
      if (!user) return;
      const orders = await deps.store.ordersFor(user.id, user.email);
      // KAN-68: the website hides My orders for buyers with none in reserve mode.
      res.json(reserveMode() ? { orders, mode: 'reserve' } : { orders });
    } catch (err) {
      console.error('[shop] my orders failed:', err instanceof Error ? err.message : err);
      if (!res.headersSent) res.status(503).json({ error: 'orders_unavailable' });
    }
  });
}

// ------------------------------- The database -------------------------------

const { shopOrders, shopOrderItems } = schema;

export const dbMyOrdersStore: MyOrdersStore = {
  async ordersFor(userId, email) {
    const db = getDb();
    // An account's email is only kept once Google or Apple has verified it,
    // so a match here is the same person. Orders from a deleted account are
    // never picked up again, even by a new account with the same email.
    if (email) {
      await db
        .update(shopOrders)
        .set({ userId })
        .where(and(isNull(shopOrders.userId), isNull(shopOrders.accountDeletedAt), sql`lower(${shopOrders.email}) = lower(${email})`));
    }
    const orders = await db
      .select({
        id: shopOrders.id,
        number: shopOrders.number,
        createdAt: shopOrders.createdAt,
        status: shopOrders.status,
        totalCents: shopOrders.totalCents,
        refundedCents: shopOrders.refundedCents,
        carrier: shopOrders.carrier,
        trackingNumber: shopOrders.trackingNumber,
        returnInProgress: sql<boolean>`(${returnOwedSql('shop_orders')} > 0 or ${returnPendingSql('shop_orders')} > 0)`,
      })
      .from(shopOrders)
      .where(eq(shopOrders.userId, userId))
      .orderBy(desc(shopOrders.createdAt), desc(shopOrders.id))
      .limit(100);
    if (!orders.length) return [];
    const items = await db
      .select({ orderId: shopOrderItems.orderId, name: shopOrderItems.name, option: shopOrderItems.option, priceCents: shopOrderItems.priceCents, quantity: shopOrderItems.quantity })
      .from(shopOrderItems)
      .where(inArray(shopOrderItems.orderId, orders.map((o) => o.id)));
    return orders.map(({ id, number, createdAt, status, carrier, trackingNumber, returnInProgress, ...o }) => ({
      number: number ?? '',
      createdAt: (createdAt instanceof Date ? createdAt : new Date(createdAt)).toISOString(),
      status: buyerStatus(status),
      ...o,
      items: items.filter((i) => i.orderId === id).map(({ orderId: _, ...i }) => i),
      carrier,
      trackingNumber,
      trackingUrl: carrier && trackingNumber ? trackingUrl(carrier, trackingNumber) : null,
      returnInProgress: Boolean(returnInProgress),
    }));
  },
};
