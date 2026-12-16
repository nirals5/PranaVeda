import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { getDb, schema } from './db.js';
import { isSameOrigin, requireUser } from './http.js';
import { rateLimited } from './rateLimit.js';
import { adminGuard } from './shopAdmin.js';
import { reservationsOpen, reserveMode, reserveUntil } from './shopMode.js';
import { reservationEmail, reservationNotifier } from './shopEmail.js';
import type { ReservationNotice, ReservationNotifier } from './shopNotify.js';

export { reservationEmail, reservationsOpen, reserveMode, reserveUntil };
export type { ReservationNotice };

// Christmas reservations (KAN-68). Until the company is formed and live
// payments are set up, SHOP_MODE=reserve lets shoppers on the website reserve
// an item: a stated intent to buy it at the shown price. The stock is taken
// off at once, the store gets an email whose Reply-To is the shopper, and
// payment and delivery are arranged by email, off the site. Settings:
//   SHOP_MODE           "reserve" turns it on; anything else is the normal shop
//   SHOP_RESERVE_UNTIL  the last day to reserve (YYYY-MM-DD, Pacific time);
//                       unset means no last day
// The apps never see reserve mode: in it, plain /api/shop has no products
// (shop.ts), so their Shop tab stays hidden.

export const MAX_RESERVE_QUANTITY = 10;
export const KEEP_DAYS = 30; // done and cancelled reservations, then deleted

export interface ReserveRequest {
  sku: string;
  quantity: number;
  name: string;
  email: string;
  note: string | null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// The tidied request, or null. `intent` is the "I intend to buy" box, which
// must be ticked; `website` is a field people never see, so only bots fill it.
export function reserveRequest(body: unknown): ReserveRequest | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const sku = text(b.sku);
  const name = text(b.name).replace(/\s+/g, ' ');
  const email = text(b.email).toLowerCase();
  const note = text(b.note);
  const quantity = b.quantity;
  if (!sku || sku.length > 64) return null;
  if (!Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > MAX_RESERVE_QUANTITY) return null;
  if (!name || name.length > 100) return null;
  if (email.length > 254 || !EMAIL.test(email)) return null;
  if (note.length > 500) return null;
  if (b.intent !== true) return null;
  if (text(b.website)) return null;
  return { sku, quantity: quantity as number, name, email, note: note || null };
}

export type ReservationStatus = 'open' | 'done' | 'cancelled';

export interface Reservation {
  number: string;
  sku: string;
  productName: string;
  option: string | null;
  priceCents: number;
  quantity: number;
  name: string;
  email: string;
  note: string | null;
  status: ReservationStatus;
  createdAt: string;
  handledBy: string | null;
}

export interface ReserveStore {
  // Takes the stock and saves the reservation in one step, or says why not.
  reserve(r: ReserveRequest): Promise<Reservation | 'unknown' | 'sold_out'>;
  list(): Promise<Reservation[]>;
  // Done keeps the stock off; cancelled puts it back. Only an open one changes.
  setStatus(number: string, status: 'done' | 'cancelled', by: string): Promise<Reservation | 'not_found' | 'not_open'>;
  // Deletes done and cancelled reservations older than KEEP_DAYS.
  cleanup(): Promise<void>;
}

type UserOf = (req: Request, res: Response) => Promise<{ id: string; email: string | null } | null>;
type Middleware = (req: Request, res: Response, next: NextFunction) => void | Promise<void>;

const RESERVATION_NUMBER = /^R-\d{1,10}$/;

export function registerReserveRoutes(
  app: Express,
  deps: { store: ReserveStore; notify?: ReservationNotifier; limit?: Middleware; now?: () => number; userOf?: UserOf }
) {
  const { store } = deps;
  const notify = deps.notify ?? reservationNotifier();
  const limit = deps.limit ?? rateLimited('reserve');
  const now = deps.now ?? Date.now;
  const admin = adminGuard(deps.userOf ?? requireUser);

  // Tidying never holds up or fails a request.
  const tidy = () => store.cleanup().catch((err) => console.error('[shop] reservation cleanup failed:', err?.message || err));

  // Answered before the rate limit, so a switched-off shop costs nothing.
  const gate: Middleware = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!reserveMode()) return void res.status(404).json({ error: 'not_found' });
    if (!isSameOrigin(req)) return void res.status(403).json({ error: 'cross_origin' });
    next();
  };

  app.post('/api/shop/reserve', gate, limit, express.json({ limit: '10kb' }), async (req: Request, res: Response) => {
    const wanted = reserveRequest(req.body);
    if (!wanted) return res.status(400).json({ error: 'invalid_reservation' });
    if (!reservationsOpen(new Date(now()), reserveUntil())) return res.status(410).json({ error: 'reservations_closed', reserveUntil: reserveUntil() });
    try {
      const made = await store.reserve(wanted);
      if (typeof made === 'string') return res.status(409).json({ error: made });
      await tidy();
      // A failed email never undoes the reservation: the Reservations tab has it.
      await notify
        .reservationMade({ number: made.number, productName: made.productName, option: made.option, quantity: made.quantity, priceCents: made.priceCents, name: made.name, email: made.email, note: made.note })
        .catch((err) => console.error(`[shop] couldn't send the alert for ${made.number}:`, err?.message || err));
      res.json({
        reservation: { number: made.number, productName: made.productName, option: made.option, quantity: made.quantity, priceCents: made.priceCents, totalCents: made.priceCents * made.quantity },
      });
    } catch (err: any) {
      console.error('[shop] reservation failed:', err?.message || err);
      res.status(500).json({ error: 'reservation_failed' });
    }
  });

  app.get('/api/shop/admin/reservations', async (req: Request, res: Response) => {
    if (!(await admin(req, res))) return;
    try {
      await tidy();
      const rows = await store.list();
      res.json({ reservations: [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
    } catch (err: any) {
      console.error('[shop] listing reservations failed:', err?.message || err);
      res.status(500).json({ error: 'list_failed' });
    }
  });

  for (const [action, status] of [['done', 'done'], ['cancel', 'cancelled']] as const) {
    app.post(`/api/shop/admin/reservations/:number/${action}`, async (req: Request, res: Response) => {
      const user = await admin(req, res);
      if (!user) return;
      if (!isSameOrigin(req)) return res.status(403).json({ error: 'cross_origin' });
      const number = String(req.params.number);
      if (!RESERVATION_NUMBER.test(number)) return res.status(404).json({ error: 'not_found' });
      try {
        const result = await store.setStatus(number, status, user.email ?? user.id);
        if (result === 'not_found') return res.status(404).json({ error: 'not_found' });
        if (result === 'not_open') return res.status(409).json({ error: 'not_open' });
        res.json({ reservation: result });
      } catch (err: any) {
        console.error(`[shop] ${action} ${number} failed:`, err?.message || err);
        res.status(500).json({ error: `${action}_failed` });
      }
    });
  }
}

// ---- The database side --------------------------------------------------

const { shopProducts, shopReservations, shopVariants } = schema;

const rowsOf = (result: unknown): Record<string, unknown>[] => ((result as { rows?: unknown[] })?.rows ?? (result as unknown[]) ?? []) as Record<string, unknown>[];

const toReservation = (r: typeof shopReservations.$inferSelect): Reservation => ({
  number: r.number ?? `R-${r.id + 1000}`,
  sku: r.sku,
  productName: r.productName,
  option: r.option,
  priceCents: r.priceCents,
  quantity: r.quantity,
  name: r.name,
  email: r.email,
  note: r.note,
  status: r.status as ReservationStatus,
  createdAt: r.createdAt.toISOString(),
  handledBy: r.handledBy,
});

export const dbReserveStore: ReserveStore = {
  async reserve(r) {
    // One statement: the stock comes off only if enough is left after open
    // checkouts' holds, and the reservation is saved only if it did. Two
    // shoppers after the last unit queue on the row; the second finds none.
    const made = rowsOf(
      await getDb().execute(sql`
        with item as (
          select v.sku, v.option, v.price_cents, p.name
          from ${shopVariants} v join ${shopProducts} p on p.id = v.product_id
          where v.sku = ${r.sku} and v.active and p.active
        ), took as (
          update ${shopVariants} v set stock_on_hand = v.stock_on_hand - ${r.quantity}
          from item where v.sku = item.sku and v.stock_on_hand - v.held_quantity >= ${r.quantity}
          returning v.sku
        )
        insert into ${shopReservations} (sku, product_name, option, price_cents, quantity, name, email, note)
        select item.sku, item.name, item.option, item.price_cents, ${r.quantity}, ${r.name}, ${r.email}, ${r.note}
        from item join took on took.sku = item.sku
        returning id
      `)
    );
    const id = Number(made[0]?.id);
    if (!id) {
      const [known] = await getDb()
        .select({ sku: shopVariants.sku })
        .from(shopVariants)
        .innerJoin(shopProducts, eq(shopProducts.id, shopVariants.productId))
        .where(and(eq(shopVariants.sku, r.sku), eq(shopVariants.active, true), eq(shopProducts.active, true)));
      return known ? 'sold_out' : 'unknown';
    }
    const [row] = await getDb().select().from(shopReservations).where(eq(shopReservations.id, id));
    return toReservation(row);
  },

  async list() {
    const rows = await getDb().select().from(shopReservations).orderBy(desc(shopReservations.createdAt));
    return rows.map(toReservation);
  },

  async setStatus(number, status, by) {
    // Only an open reservation changes, so a second Cancel can't put the
    // stock back twice; cancelling returns it in the same statement.
    const changed = rowsOf(
      await getDb().execute(sql`
        with r as (
          update ${shopReservations} set status = ${status}, handled_by = ${by}, updated_at = now()
          where number = ${number} and status = 'open'
          returning id, sku, quantity
        ), back as (
          update ${shopVariants} v set stock_on_hand = v.stock_on_hand + r.quantity
          from r where ${status} = 'cancelled' and v.sku = r.sku
          returning v.sku
        )
        select id from r
      `)
    );
    const [row] = await getDb().select().from(shopReservations).where(eq(shopReservations.number, number));
    if (!row) return 'not_found';
    if (!changed.length) return 'not_open';
    return toReservation(row);
  },

  async cleanup() {
    await getDb()
      .delete(shopReservations)
      .where(and(inArray(shopReservations.status, ['done', 'cancelled']), lt(shopReservations.updatedAt, sql`now() - make_interval(days => ${KEEP_DAYS})`)));
  },
};
