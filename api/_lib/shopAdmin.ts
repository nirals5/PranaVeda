import type { Express, Request, Response } from 'express';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { getDb, schema } from './db.js';
import { isSameOrigin, requireUser } from './http.js';
import { LOW_STOCK } from './shop.js';
import { returnOwedSql, returnPendingSql } from './shopReturns.js';
import { CARRIERS, trackingUrl } from './shopShipping.js';

export { CARRIERS, trackingUrl };

// The admin orders page (KAN-52): /api/shop/admin/*. Admins are named by
// email in SHOP_ADMIN_EMAILS (comma-separated); there's no admin role in the
// database. Everyone else gets 401 (signed out) or 403 (signed in).

export const ORDER_STATUSES = ['paid', 'needs_attention', 'shipped', 'refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
// KAN-63: a filter, not a status: orders with returned items still to
// refund, or a refund for them waiting for approval.
export const TO_REFUND = 'to_refund';


export interface OrderSummary {
  number: string;
  status: OrderStatus;
  createdAt: string;
  email: string;
  shippingName: string | null;
  totalCents: number;
  itemCount: number;
  returnOwedCents: number; // returned items not yet refunded (KAN-63, shopReturns.ts)
  returnPendingCents: number; // refunds for returned items waiting for approval
}

export interface OrderDetail extends OrderSummary {
  refundedCents: number; // refunds made in Stripe (KAN-53)
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  shippingAddress: Record<string, unknown> | null;
  carrier: string | null;
  trackingNumber: string | null;
  items: { sku: string; name: string; option: string | null; priceCents: number; quantity: number; returnedQuantity: number }[];
  history: { at: string; actor: string; action: string; detail: unknown }[];
}

export interface LowStockRow {
  sku: string;
  productName: string;
  option: string | null;
  available: number; // on hand minus held by open checkouts
  stockOnHand: number;
}

export type ShipResult = 'ok' | 'not_found' | 'already_shipped' | 'refunded';

// Return received (KAN-53): how many of an item came back, and whether they
// go back into stock (resellable) or not (damaged).
export interface ReturnLine {
  sku: string;
  quantity: number;
  resellable: boolean;
}
export type ReturnResult = 'ok' | 'not_found' | 'too_many';

export interface AdminStore {
  listOrders(query: { status?: string; q?: string }): Promise<OrderSummary[]>;
  getOrder(number: string): Promise<OrderDetail | null>;
  markShipped(number: string, carrier: string, tracking: string, actor: string): Promise<ShipResult>;
  receiveReturn(number: string, items: ReturnLine[], actor: string): Promise<ReturnResult>;
  lowStock(threshold: number): Promise<LowStockRow[]>;
}

type UserOf = (req: Request, res: Response) => Promise<{ id: string; email: string | null } | null>;

export function isAdmin(email: string | null | undefined): boolean {
  if (!email) return false;
  const admins = (process.env.SHOP_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(email.trim().toLowerCase());
}

const ORDER_NUMBER = /^PV-\d{1,10}$/;
const TRACKING = /^[A-Za-z0-9][A-Za-z0-9 -]{0,63}$/;

// The returned items, or null when the body isn't a list of distinct SKUs
// each with a whole quantity and a stock choice.
export function returnRequest(body: unknown): ReturnLine[] | null {
  const items = (body as { items?: unknown } | undefined)?.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) return null;
  const out: ReturnLine[] = [];
  for (const raw of items) {
    const { sku, quantity, resellable } = (raw ?? {}) as Record<string, unknown>;
    if (typeof sku !== 'string' || !sku || sku.length > 64 || out.some((l) => l.sku === sku)) return null;
    if (!Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 1000) return null;
    if (typeof resellable !== 'boolean') return null;
    out.push({ sku, quantity: quantity as number, resellable });
  }
  return out;
}

// The signed-in admin, or null after answering 401 / 403. Also used by the
// reservations admin (KAN-68, shopReserve.ts).
export function adminGuard(userOf: UserOf = requireUser) {
  return async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = await userOf(req, res);
    if (!user) return null;
    if (!isAdmin(user.email)) {
      res.status(403).json({ error: 'not_admin' });
      return null;
    }
    return user;
  };
}

export function registerAdminRoutes(app: Express, deps: { store: AdminStore; userOf?: UserOf }) {
  const { store } = deps;
  const admin = adminGuard(deps.userOf);
  const failed = (res: Response, err: unknown) => {
    console.error('[shop admin] failed:', err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(503).json({ error: 'admin_unavailable' });
  };

  // KAN-58: lets the app show the Shop orders link to admins only. The
  // admin list itself never leaves the server.
  app.get('/api/shop/admin/me', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      res.json({ admin: true });
    } catch (err) {
      failed(res, err);
    }
  });

  app.get('/api/shop/admin/orders', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const status = ([...ORDER_STATUSES, TO_REFUND] as readonly string[]).includes(String(req.query.status)) ? String(req.query.status) : undefined;
      const q = typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.trim().slice(0, 100) : undefined;
      const orders = await store.listOrders({ status, q });
      orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      res.json({ orders });
    } catch (err) {
      failed(res, err);
    }
  });

  app.get('/api/shop/admin/orders/:number', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const order = ORDER_NUMBER.test(req.params.number) ? await store.getOrder(req.params.number) : null;
      if (!order) return res.status(404).json({ error: 'not_found' });
      res.json({ order });
    } catch (err) {
      failed(res, err);
    }
  });

  app.post('/api/shop/admin/orders/:number/ship', async (req, res) => {
    try {
      if (!isSameOrigin(req)) return res.status(403).json({ error: 'cross_origin' });
      const user = await admin(req, res);
      if (!user) return;
      const carrier = req.body?.carrier;
      const tracking = typeof req.body?.tracking === 'string' ? req.body.tracking.trim() : '';
      if (!(CARRIERS as readonly string[]).includes(carrier) || !TRACKING.test(tracking)) {
        return res.status(400).json({ error: 'carrier_and_tracking_required' });
      }
      if (!ORDER_NUMBER.test(req.params.number)) return res.status(404).json({ error: 'not_found' });
      const result = await store.markShipped(req.params.number, carrier, tracking, (user.email ?? '').toLowerCase());
      if (result === 'not_found') return res.status(404).json({ error: 'not_found' });
      if (result !== 'ok') return res.status(409).json({ error: result });
      res.json({ order: await store.getOrder(req.params.number) });
    } catch (err) {
      failed(res, err);
    }
  });

  app.post('/api/shop/admin/orders/:number/return', async (req, res) => {
    try {
      if (!isSameOrigin(req)) return res.status(403).json({ error: 'cross_origin' });
      const user = await admin(req, res);
      if (!user) return;
      const items = returnRequest(req.body);
      if (!items) return res.status(400).json({ error: 'items_required' });
      if (!ORDER_NUMBER.test(req.params.number)) return res.status(404).json({ error: 'not_found' });
      const result = await store.receiveReturn(req.params.number, items, (user.email ?? '').toLowerCase());
      if (result === 'not_found') return res.status(404).json({ error: 'not_found' });
      if (result !== 'ok') return res.status(409).json({ error: result });
      res.json({ order: await store.getOrder(req.params.number) });
    } catch (err) {
      failed(res, err);
    }
  });

  app.get('/api/shop/admin/low-stock', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      res.json({ threshold: LOW_STOCK, variants: await store.lowStock(LOW_STOCK) });
    } catch (err) {
      failed(res, err);
    }
  });
}

// ------------------------------- The database -------------------------------

const { shopOrders, shopOrderItems, shopOrderEvents, shopVariants, shopProducts } = schema;
const iso = (d: Date | string) => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

export const dbAdminStore: AdminStore = {
  async listOrders({ status, q }) {
    const filters = [];
    const owed = returnOwedSql('shop_orders');
    const pending = returnPendingSql('shop_orders');
    if (status === TO_REFUND) filters.push(sql`(${owed} > 0 or ${pending} > 0)`);
    else if (status) filters.push(eq(shopOrders.status, status));
    if (q) filters.push(or(ilike(shopOrders.number, `%${q}%`), ilike(shopOrders.email, `%${q}%`), ilike(shopOrders.shippingName, `%${q}%`)));
    const rows = await getDb()
      .select({
        number: shopOrders.number,
        status: shopOrders.status,
        createdAt: shopOrders.createdAt,
        email: shopOrders.email,
        shippingName: shopOrders.shippingName,
        totalCents: shopOrders.totalCents,
        itemCount: sql<number>`coalesce((select sum(${shopOrderItems.quantity}) from ${shopOrderItems} where ${shopOrderItems.orderId} = ${shopOrders.id}), 0)::int`,
        returnOwedCents: sql<number>`${owed}::int`,
        returnPendingCents: sql<number>`${pending}::int`,
      })
      .from(shopOrders)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(shopOrders.createdAt))
      .limit(200);
    return rows.map((r) => ({
      ...r,
      number: r.number ?? '',
      status: r.status as OrderStatus,
      createdAt: iso(r.createdAt),
      returnOwedCents: Number(r.returnOwedCents),
      returnPendingCents: Number(r.returnPendingCents),
    }));
  },

  async getOrder(number) {
    const db = getDb();
    const [o] = await db.select().from(shopOrders).where(eq(shopOrders.number, number));
    if (!o) return null;
    const [items, history, owed] = await Promise.all([
      db
        .select({
          sku: shopOrderItems.sku,
          name: shopOrderItems.name,
          option: shopOrderItems.option,
          priceCents: shopOrderItems.priceCents,
          quantity: shopOrderItems.quantity,
          returnedQuantity: shopOrderItems.returnedQuantity,
        })
        .from(shopOrderItems)
        .where(eq(shopOrderItems.orderId, o.id)),
      db
        .select({ at: shopOrderEvents.at, actor: shopOrderEvents.actor, action: shopOrderEvents.action, detail: shopOrderEvents.detail })
        .from(shopOrderEvents)
        .where(eq(shopOrderEvents.orderId, o.id))
        .orderBy(asc(shopOrderEvents.at), asc(shopOrderEvents.id)),
      db.execute(sql`select ${returnOwedSql('o')}::int as owed, ${returnPendingSql('o')}::int as pending from ${shopOrders} o where o.id = ${o.id}`),
    ]);
    const money = ((owed as { rows?: Record<string, unknown>[] }).rows ?? [])[0] ?? {};
    return {
      number: o.number ?? '',
      status: o.status as OrderStatus,
      createdAt: iso(o.createdAt),
      email: o.email,
      shippingName: o.shippingName,
      totalCents: o.totalCents,
      itemCount: items.reduce((n, i) => n + i.quantity, 0),
      refundedCents: o.refundedCents,
      subtotalCents: o.subtotalCents,
      shippingCents: o.shippingCents,
      taxCents: o.taxCents,
      shippingAddress: (o.shippingAddress as Record<string, unknown> | null) ?? null,
      carrier: o.carrier,
      trackingNumber: o.trackingNumber,
      items,
      history: history.map((h) => ({ ...h, at: iso(h.at) })),
      returnOwedCents: Number(money.owed ?? 0),
      returnPendingCents: Number(money.pending ?? 0),
    };
  },

  async markShipped(number, carrier, tracking, actor) {
    // Only a paid order (or one marked for attention) can be shipped, and the
    // change and its history entry are one statement.
    const shipped = await getDb().execute(sql`
      with u as (
        update ${shopOrders}
        set status = 'shipped', carrier = ${carrier}, tracking_number = ${tracking}, shipped_at = now()
        where number = ${number} and status in ('paid', 'needs_attention')
        returning id
      )
      insert into ${shopOrderEvents} (order_id, actor, action, detail)
      select id, ${actor}, 'shipped', ${JSON.stringify({ carrier, tracking })}::jsonb from u
      returning order_id`);
    if ((shipped.rows ?? []).length) return 'ok';
    const [o] = await getDb().select({ status: shopOrders.status }).from(shopOrders).where(eq(shopOrders.number, number));
    if (!o) return 'not_found';
    return o.status === 'refunded' ? 'refunded' : 'already_shipped';
  },

  async receiveReturn(number, items, actor) {
    const db = getDb();
    const [o] = await db.select({ id: shopOrders.id }).from(shopOrders).where(eq(shopOrders.number, number));
    if (!o) return 'not_found';
    // Every line must be an item of this order with that many still out, or
    // nothing changes: when fewer item rows were updated than lines sent, no
    // stock or history is written and the final 1 / 0 undoes the statement.
    try {
      await db.execute(sql`
        with r as (
          select * from jsonb_to_recordset(${JSON.stringify(items)}::jsonb) as r(sku text, quantity int, resellable boolean)
        ), u as (
          update ${shopOrderItems} i set returned_quantity = i.returned_quantity + r.quantity
          from r
          where i.order_id = ${o.id} and i.sku = r.sku and i.returned_quantity + r.quantity <= i.quantity
          returning i.sku
        ), ok as (
          select (select count(*) from u) = (select count(*) from r) as all_in
        ), s as (
          update ${shopVariants} v set stock_on_hand = v.stock_on_hand + r.quantity
          from r, ok
          where v.sku = r.sku and r.resellable and ok.all_in
          returning v.sku
        ), e as (
          insert into ${shopOrderEvents} (order_id, actor, action, detail)
          select ${o.id}, ${actor}, 'returned', ${JSON.stringify({ items })}::jsonb from ok where ok.all_in
          returning order_id
        )
        select 1 / (select count(*) from e)::int as done`);
      return 'ok';
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e?.code ?? e?.cause?.code) === '22012') return 'too_many';
      throw err;
    }
  },

  async lowStock(threshold) {
    const rows = await getDb()
      .select({
        sku: shopVariants.sku,
        productName: shopProducts.name,
        option: shopVariants.option,
        stockOnHand: shopVariants.stockOnHand,
        heldQuantity: shopVariants.heldQuantity,
      })
      .from(shopVariants)
      .innerJoin(shopProducts, eq(shopProducts.id, shopVariants.productId))
      .where(
        and(eq(shopVariants.active, true), eq(shopProducts.active, true), sql`${shopVariants.stockOnHand} - ${shopVariants.heldQuantity} <= ${threshold}`)
      )
      .orderBy(asc(sql`${shopVariants.stockOnHand} - ${shopVariants.heldQuantity}`), asc(shopProducts.name));
    return rows.map((r) => ({ sku: r.sku, productName: r.productName, option: r.option, stockOnHand: r.stockOnHand, available: r.stockOnHand - r.heldQuantity }));
  },
};
