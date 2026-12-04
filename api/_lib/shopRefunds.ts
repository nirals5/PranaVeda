import type { Express, Request, Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import Stripe from 'stripe';
import { authenticate } from './auth.js';
import { getDb, schema } from './db.js';
import { isSameOrigin, requireUser } from './http.js';
import { limitRequest } from './rateLimit.js';
import { isAdmin } from './shopAdmin.js';
import { defaultNotifier } from './shopEmail.js';
import { returnCapSql } from './shopReturns.js';
import type { ShopNotifier } from './shopNotify.js';

// Refunds from the admin orders page (KAN-59). Stripe's dashboard still works
// for anything these limits don't allow. The money only ever goes back to the
// card or wallet the buyer paid with; the safeguards are against refunds that
// shouldn't happen at all:
//   - only admins named in SHOP_REFUND_ADMINS, signed in within 15 minutes;
//   - $75 or less goes straight away, over $75 up to $150 needs the other
//     refund admin's approval, over $150 is for Stripe's dashboard;
//   - $300 a day across every admin, approved refunds included (Pacific time);
//   - orders from the last 90 days; never more than is left unrefunded;
//   - a reason and a note on every refund, and every refund and request
//     alerts the admins;
//   - its own Stripe key (STRIPE_REFUND_KEY), and SHOP_REFUNDS=off to stop it.
// Each refund's id comes from the browser and is Stripe's idempotency key, so
// retrying the same refund can't send it twice.

// Decided by Hetan on 2026-12-02 (KAN-59).
export const REFUND_LIMITS = {
  directMaxCents: 7500,
  maxCents: 15000,
  dailyCents: 30000,
  orderAgeDays: 90,
  requestDays: 7,
  signInMinutes: 15,
};
export type RefundLimits = typeof REFUND_LIMITS;

export const REFUND_REASONS = ['returned', 'damaged', 'cancelled', 'goodwill'] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

// The day the daily cap counts, and its reset at midnight.
const SHOP_TIMEZONE = 'America/Los_Angeles';

export interface RefundContext {
  orderId: number;
  number: string;
  email: string;
  paymentIntent: string | null;
  createdAt: string;
  totalCents: number;
  refundedCents: number; // what Stripe has confirmed
  outstandingCents: number; // sent from here, not yet confirmed by Stripe
  hasReturn: boolean; // Return received recorded for any item
  // KAN-63: the most a "returned" refund can still be: the returned items'
  // value (and shipping, once everything is back) minus "returned" refunds
  // sent, on their way or waiting for approval.
  returnCapCents: number;
}

export interface NewRefund {
  id: string;
  number: string;
  amountCents: number;
  reason: string;
  note: string;
  requestedBy: string;
}

export interface RefundRow extends NewRefund {
  status: 'pending' | 'sending' | 'sent' | 'failed';
  approvedBy: string | null;
  createdAt: string;
}

// A refund in the last 7 days, from here ('refund_sent') or Stripe's dashboard.
export interface WeekRefund {
  number: string;
  amountCents: number;
  by: string; // an admin's email, or 'stripe' for the dashboard
  reason: string | null;
  at: string;
  hasReturn: boolean;
}

export type StartResult = 'ok' | 'not_found' | 'conflict' | 'over_remaining' | 'over_returned' | 'over_daily';
export type ApproveResult =
  | { result: 'ok'; row: RefundRow & { paymentIntent: string | null } }
  | { result: 'not_found' | 'not_pending' | 'own_request' | 'expired' | 'over_remaining' | 'over_returned' | 'over_daily' };

export interface RefundStore {
  context(number: string): Promise<RefundContext | null>;
  find(id: string): Promise<RefundRow | null>;
  // Records a refund about to be sent ('direct') or a request for approval,
  // checking what's left and (for a direct refund) the daily cap atomically.
  start(refund: NewRefund, kind: 'direct' | 'request', limits?: RefundLimits): Promise<StartResult>;
  approve(id: string, approver: string, limits: RefundLimits, now: Date): Promise<ApproveResult>;
  markSent(id: string, stripeRefundId: string): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  todayCents(now: Date): Promise<number>;
  overview(now: Date): Promise<{ pending: RefundRow[]; week: WeekRefund[] }>;
}

// Stripe refused the refund (already refunded, too much…): it won't succeed
// if sent again. Anything else (a timeout) may have reached Stripe, so the
// refund stays on its way and the same id can be retried.
export class RefundRejected extends Error {}

export interface RefundGateway {
  refund(r: { paymentIntent: string; amountCents: number; idempotencyKey: string; metadata: Record<string, string> }): Promise<{ id: string }>;
}

let liveClient: { key: string; stripe: Stripe } | null = null;
function liveGateway(): RefundGateway | null {
  const key = process.env.STRIPE_REFUND_KEY?.trim();
  if (!key) return null;
  if (liveClient?.key !== key) liveClient = { key, stripe: new Stripe(key) };
  const { stripe } = liveClient;
  return {
    async refund(r) {
      try {
        const refund = await stripe.refunds.create(
          { payment_intent: r.paymentIntent, amount: r.amountCents, metadata: r.metadata },
          { idempotencyKey: r.idempotencyKey }
        );
        return { id: refund.id };
      } catch (err) {
        if (err instanceof Stripe.errors.StripeInvalidRequestError) throw new RefundRejected(err.message);
        throw err;
      }
    },
  };
}

const listed = (name: string) =>
  (process.env[name] ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

export function isRefundAdmin(email: string | null | undefined): boolean {
  return !!email && isAdmin(email) && listed('SHOP_REFUND_ADMINS').includes(email.trim().toLowerCase());
}

const refundsOff = () => (process.env.SHOP_REFUNDS ?? '').trim().toLowerCase() === 'off';

// When this session was signed in: refreshing a token keeps the session, so
// only a new sign-in counts as recent.
async function sessionSignedInAt(req: Request): Promise<Date | null> {
  const auth = await authenticate(req);
  if (auth.kind !== 'user') return null;
  const [s] = await getDb().select({ createdAt: schema.sessions.createdAt }).from(schema.sessions).where(eq(schema.sessions.familyId, auth.sessionId));
  return s ? new Date(s.createdAt) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORDER_NUMBER = /^PV-\d{1,10}$/;

// The refund the browser asked for, or null if any part is missing or wrong.
export function refundRequest(body: unknown): Omit<NewRefund, 'number' | 'requestedBy'> | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const note = typeof b.note === 'string' ? b.note.trim() : '';
  if (typeof b.id !== 'string' || !UUID.test(b.id)) return null;
  if (!Number.isInteger(b.amountCents) || (b.amountCents as number) < 1 || (b.amountCents as number) > 10_000_000) return null;
  if (!(REFUND_REASONS as readonly unknown[]).includes(b.reason)) return null;
  if (!note || note.length > 300) return null;
  return { id: b.id.toLowerCase(), amountCents: b.amountCents as number, reason: b.reason as string, note };
}

export const dollars = (cents: number) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;

type UserOf = (req: Request, res: Response) => Promise<{ id: string; email: string | null } | null>;

export interface RefundDeps {
  store: RefundStore;
  gateway?: RefundGateway | null; // null: no refund key; default: Stripe with STRIPE_REFUND_KEY
  notify?: ShopNotifier;
  userOf?: UserOf;
  signedInAt?: (req: Request) => Promise<Date | null>;
  now?: () => Date;
  limits?: RefundLimits;
}

export function registerRefundRoutes(app: Express, deps: RefundDeps) {
  const { store } = deps;
  const userOf = deps.userOf ?? requireUser;
  const signedInAt = deps.signedInAt ?? sessionSignedInAt;
  const notify = deps.notify ?? defaultNotifier;
  const now = deps.now ?? (() => new Date());
  const limits = deps.limits ?? REFUND_LIMITS;
  const gateway = () => (deps.gateway === undefined ? liveGateway() : deps.gateway);
  const tell = (subject: string, detail: string) =>
    notify.storeAlert(subject, detail).catch((err) => console.error('[shop refunds] alert failed:', err instanceof Error ? err.message : err));
  const failed = (res: Response, err: unknown) => {
    console.error('[shop refunds] failed:', err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(503).json({ error: 'refunds_unavailable' });
  };
  const refuse = (res: Response, status: number, error: string) => {
    res.status(status).json({ error });
    return null;
  };

  // Every refund or approval passes these, in this order. Returns the
  // admin's email, or null after answering.
  const refundAdmin = async (req: Request, res: Response): Promise<string | null> => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isSameOrigin(req)) return refuse(res, 403, 'cross_origin');
    const user = await userOf(req, res);
    if (!user) return null;
    if (!isAdmin(user.email)) return refuse(res, 403, 'not_admin');
    if (!isRefundAdmin(user.email)) return refuse(res, 403, 'not_refund_admin');
    if (refundsOff()) return refuse(res, 503, 'refunds_off');
    if (!gateway()) return refuse(res, 503, 'refunds_unavailable');
    const at = await signedInAt(req);
    if (!at || now().getTime() - at.getTime() > limits.signInMinutes * 60_000) return refuse(res, 401, 'sign_in_again');
    const limit = await limitRequest(req, 'refund', user.id);
    if (limit) {
      res.setHeader('Retry-After', String(limit.retryAfter));
      return refuse(res, 429, 'rate_limited');
    }
    return (user.email ?? '').toLowerCase();
  };

  // Sends a refund already recorded as on its way, and answers.
  const send = async (res: Response, row: NewRefund & { approvedBy?: string | null }, paymentIntent: string | null) => {
    if (!paymentIntent) {
      await store.markFailed(row.id, 'The order has no Stripe payment to refund.');
      return res.status(409).json({ error: 'no_payment' });
    }
    try {
      const metadata: Record<string, string> = { order: row.number, by: row.requestedBy, reason: row.reason };
      if (row.approvedBy) metadata.approved_by = row.approvedBy;
      const refund = await gateway()!.refund({ paymentIntent, amountCents: row.amountCents, idempotencyKey: `pv-refund-${row.id}`, metadata });
      await store.markSent(row.id, refund.id);
      const approved = row.approvedBy ? `, approved by ${row.approvedBy}` : '';
      await tell(`${row.number}: ${dollars(row.amountCents)} refunded`, `By ${row.requestedBy}${approved}. Reason ${row.reason}: ${row.note}`);
      return res.json({ status: 'sent' });
    } catch (err) {
      if (err instanceof RefundRejected) {
        await store.markFailed(row.id, err.message);
        return res.status(409).json({ error: 'stripe_refused', message: err.message });
      }
      console.error('[shop refunds] Stripe refund not confirmed:', err instanceof Error ? err.message : err);
      return res.status(502).json({ error: 'try_again' });
    }
  };

  app.post('/api/shop/admin/orders/:number/refunds', async (req, res) => {
    try {
      const actor = await refundAdmin(req, res);
      if (!actor) return;
      const wanted = refundRequest(req.body);
      if (!wanted) return res.status(400).json({ error: 'reason_note_and_amount_required' });
      const number = req.params.number;
      if (!ORDER_NUMBER.test(number)) return res.status(404).json({ error: 'not_found' });

      // The same refund again (a double click, or a retry after a timeout).
      const earlier = await store.find(wanted.id);
      if (earlier) {
        if (earlier.number !== number || earlier.amountCents !== wanted.amountCents) return res.status(409).json({ error: 'id_reused' });
        if (earlier.status === 'sent') return res.json({ status: 'sent' });
        if (earlier.status === 'pending') return res.json({ status: 'requested' });
        if (earlier.status === 'failed') return res.status(409).json({ error: 'refund_failed' });
        const ctx = await store.context(number);
        return send(res, earlier, ctx?.paymentIntent ?? null);
      }

      const ctx = await store.context(number);
      if (!ctx) return res.status(404).json({ error: 'not_found' });
      if (!ctx.paymentIntent) return res.status(409).json({ error: 'no_payment' });
      if (now().getTime() - new Date(ctx.createdAt).getTime() > limits.orderAgeDays * 86_400_000) return res.status(409).json({ error: 'too_old' });
      if (wanted.amountCents > limits.maxCents) return res.status(409).json({ error: 'over_cap' });
      if (wanted.amountCents > ctx.totalCents - ctx.refundedCents - ctx.outstandingCents) return res.status(409).json({ error: 'over_remaining' });
      if (wanted.reason === 'returned' && !ctx.hasReturn) return res.status(409).json({ error: 'no_return' });
      if (wanted.reason === 'returned' && wanted.amountCents > ctx.returnCapCents) return res.status(409).json({ error: 'over_returned' });

      const row: NewRefund = { ...wanted, number, requestedBy: actor };
      const kind = wanted.amountCents > limits.directMaxCents ? 'request' : 'direct';
      const started = await store.start(row, kind, limits);
      if (started === 'not_found') return res.status(404).json({ error: 'not_found' });
      if (started !== 'ok') return res.status(409).json({ error: started === 'conflict' ? 'id_reused' : started });
      if (kind === 'request') {
        await tell(
          `${number}: ${dollars(wanted.amountCents)} refund needs approval`,
          `${actor} asked to refund ${dollars(wanted.amountCents)}. Reason ${wanted.reason}: ${wanted.note}. Another refund admin can approve it on the admin orders page within ${limits.requestDays} days.`
        );
        return res.json({ status: 'requested' });
      }
      return send(res, row, ctx.paymentIntent);
    } catch (err) {
      failed(res, err);
    }
  });

  app.post('/api/shop/admin/refunds/:id/approve', async (req, res) => {
    try {
      const actor = await refundAdmin(req, res);
      if (!actor) return;
      if (!UUID.test(req.params.id)) return res.status(404).json({ error: 'not_found' });
      const approved = await store.approve(req.params.id.toLowerCase(), actor, limits, now());
      if (approved.result !== 'ok') return res.status(approved.result === 'not_found' ? 404 : 409).json({ error: approved.result });
      return send(res, approved.row, approved.row.paymentIntent);
    } catch (err) {
      failed(res, err);
    }
  });

  // For the admin page: whether refunds can be made, the limits, requests
  // waiting for approval, and the last 7 days' refunds. Any admin can see it.
  app.get('/api/shop/admin/refunds', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const user = await userOf(req, res);
      if (!user) return;
      if (!isAdmin(user.email)) return res.status(403).json({ error: 'not_admin' });
      const at = now();
      const [overview, todayCents] = await Promise.all([store.overview(at), store.todayCents(at)]);
      res.json({
        enabled: !refundsOff() && !!gateway(),
        canRefund: isRefundAdmin(user.email),
        you: (user.email ?? '').toLowerCase(),
        limits,
        todayCents,
        ...overview,
      });
    } catch (err) {
      failed(res, err);
    }
  });
}

// ------------------------------- The database -------------------------------

const { shopRefunds, shopOrders } = schema;
const iso = (d: Date | string) => (d instanceof Date ? d : new Date(d)).toISOString();
const rowsOf = (result: unknown): Record<string, unknown>[] => ((result as { rows?: unknown[] })?.rows ?? (result as unknown[]) ?? []) as Record<string, unknown>[];

// One lock for every refund decision, held until its transaction ends, so two
// admins refunding at once can't both slip under the daily cap.
const LOCK = sql`select pg_advisory_xact_lock(59059)`;

// Sent or on its way, decided today in the shop's timezone.
const todaySql = sql`coalesce((select sum(amount_cents) from ${shopRefunds}
  where status in ('sending', 'sent')
    and (decided_at at time zone ${SHOP_TIMEZONE})::date = (now() at time zone ${SHOP_TIMEZONE})::date), 0)`;

// Sent from here but not yet confirmed by Stripe's webhook, for one order.
const outstandingSql = (orderId: unknown, except: string | null = null) => sql`coalesce((select sum(r.amount_cents) from ${shopRefunds} r
  where r.order_id = ${orderId} and (r.status = 'sending' or (r.status = 'sent' and not r.confirmed))
    ${except ? sql`and r.id <> ${except}` : sql``}), 0)`;

const toRow = (r: Record<string, unknown>): RefundRow => ({
  id: String(r.id),
  number: String(r.number),
  amountCents: Number(r.amount_cents),
  reason: String(r.reason),
  note: String(r.note),
  requestedBy: String(r.requested_by),
  approvedBy: (r.approved_by as string | null) ?? null,
  status: r.status as RefundRow['status'],
  createdAt: iso(r.created_at as string),
});

async function findRow(id: string) {
  const result = await getDb().execute(sql`
    select r.*, o.number, o.stripe_payment_intent from ${shopRefunds} r join ${shopOrders} o on o.id = r.order_id where r.id = ${id}`);
  return rowsOf(result)[0] ?? null;
}

export const dbRefundStore: RefundStore = {
  async context(number) {
    const result = await getDb().execute(sql`
      select o.id, o.number, o.email, o.stripe_payment_intent, o.created_at, o.total_cents, o.refunded_cents,
             ${outstandingSql(sql`o.id`)}::int as outstanding,
             exists (select 1 from ${schema.shopOrderItems} i where i.order_id = o.id and i.returned_quantity > 0) as has_return,
             ${returnCapSql('o')}::int as return_cap
      from ${shopOrders} o where o.number = ${number}`);
    const o = rowsOf(result)[0];
    if (!o) return null;
    return {
      orderId: Number(o.id),
      number: String(o.number),
      email: String(o.email),
      paymentIntent: (o.stripe_payment_intent as string | null) ?? null,
      createdAt: iso(o.created_at as string),
      totalCents: Number(o.total_cents),
      refundedCents: Number(o.refunded_cents),
      outstandingCents: Number(o.outstanding),
      hasReturn: Boolean(o.has_return),
      returnCapCents: Number(o.return_cap),
    };
  },

  async find(id) {
    const r = await findRow(id);
    return r ? toRow(r) : null;
  },

  async start(refund, kind, limits = REFUND_LIMITS) {
    const db = getDb();
    const direct = kind === 'direct';
    const results = await db.batch([
      db.execute(LOCK),
      db.execute(sql`
        with made as (
          insert into ${shopRefunds} (id, order_id, amount_cents, reason, note, requested_by, status, decided_at)
          select ${refund.id}, o.id, ${refund.amountCents}, ${refund.reason}, ${refund.note}, ${refund.requestedBy},
                 ${direct ? 'sending' : 'pending'}, ${direct ? sql`now()` : sql`null`}
          from ${shopOrders} o
          where o.number = ${refund.number}
            and o.total_cents - o.refunded_cents - ${outstandingSql(sql`o.id`)} >= ${refund.amountCents}
            ${refund.reason === 'returned' ? sql`and ${returnCapSql('o')} >= ${refund.amountCents}` : sql``}
            ${direct ? sql`and ${todaySql} + ${refund.amountCents} <= ${limits.dailyCents}` : sql``}
          on conflict (id) do nothing
          returning id, order_id
        ), requested as (
          -- A request goes in the order's history straight away; a direct
          -- refund does once it's sent (markSent).
          insert into ${schema.shopOrderEvents} (order_id, actor, action, detail)
          select order_id, ${refund.requestedBy}, 'refund_requested',
                 ${JSON.stringify({ amountCents: refund.amountCents, reason: refund.reason, note: refund.note, refundId: refund.id })}::jsonb
          from made where ${!direct}
        )
        select count(*)::int as made from made`),
    ]);
    if (Number(rowsOf(results[1])[0]?.made ?? 0) === 1) return 'ok';
    // Find out why nothing was recorded.
    if (await findRow(refund.id)) return 'conflict';
    const ctx = await this.context(refund.number);
    if (!ctx) return 'not_found';
    if (refund.amountCents > ctx.totalCents - ctx.refundedCents - ctx.outstandingCents) return 'over_remaining';
    if (refund.reason === 'returned' && refund.amountCents > ctx.returnCapCents) return 'over_returned';
    return 'over_daily';
  },

  async approve(id, approver, limits, now) {
    const db = getDb();
    const since = new Date(now.getTime() - limits.requestDays * 86_400_000).toISOString();
    const results = await db.batch([
      db.execute(LOCK),
      db.execute(sql`
        update ${shopRefunds} r set status = 'sending', approved_by = ${approver}, decided_at = now()
        from ${shopOrders} o
        where r.id = ${id} and o.id = r.order_id and r.status = 'pending' and r.requested_by <> ${approver}
          and r.created_at >= ${since}::timestamptz
          and r.amount_cents <= ${limits.maxCents}
          and o.total_cents - o.refunded_cents - ${outstandingSql(sql`o.id`, id)} >= r.amount_cents
          and (r.reason <> 'returned' or ${returnCapSql('o', id)} >= r.amount_cents)
          and ${todaySql} + r.amount_cents <= ${limits.dailyCents}
        returning r.id`),
    ]);
    if (rowsOf(results[1]).length) {
      const r = (await findRow(id))!;
      return { result: 'ok', row: { ...toRow(r), paymentIntent: (r.stripe_payment_intent as string | null) ?? null } };
    }
    const r = await findRow(id);
    if (!r) return { result: 'not_found' };
    if (r.status !== 'pending') return { result: 'not_pending' };
    if (r.requested_by === approver) return { result: 'own_request' };
    if (iso(r.created_at as string) < since) return { result: 'expired' };
    const ctx = await this.context(String(r.number));
    if (ctx && Number(r.amount_cents) > ctx.totalCents - ctx.refundedCents - ctx.outstandingCents) return { result: 'over_remaining' };
    // The context counts this request as covering the return; without it, is there room?
    if (ctx && r.reason === 'returned' && ctx.returnCapCents < 0) return { result: 'over_returned' };
    return { result: 'over_daily' };
  },

  async markSent(id, stripeRefundId) {
    // The order's history records who sent it and why. Its total moves when
    // Stripe's webhook confirms the refund (refund in shopOrders.ts).
    await getDb().execute(sql`
      with s as (
        update ${shopRefunds} set status = 'sent', stripe_refund_id = ${stripeRefundId}
        where id = ${id} and status = 'sending'
        returning order_id, requested_by, approved_by, amount_cents, reason, note
      )
      insert into ${schema.shopOrderEvents} (order_id, actor, action, detail)
      select order_id, requested_by, 'refund_sent',
             jsonb_build_object('amountCents', amount_cents, 'reason', reason, 'note', note, 'approvedBy', approved_by, 'refundId', ${id}::text)
      from s`);
  },

  async markFailed(id, error) {
    await getDb().execute(sql`
      update ${shopRefunds} set status = 'failed', error = ${error.slice(0, 500)}
      where id = ${id} and status in ('sending', 'pending')`);
  },

  async todayCents() {
    const result = await getDb().execute(sql`select ${todaySql}::int as total`);
    return Number(rowsOf(result)[0]?.total ?? 0);
  },

  async overview(now) {
    const db = getDb();
    const requestSince = new Date(now.getTime() - REFUND_LIMITS.requestDays * 86_400_000).toISOString();
    const weekSince = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const [pending, week] = await Promise.all([
      db.execute(sql`
        select r.*, o.number from ${shopRefunds} r join ${shopOrders} o on o.id = r.order_id
        where r.status = 'pending' and r.created_at >= ${requestSince}::timestamptz
        order by r.created_at`),
      db.execute(sql`
        select o.number, e.actor, e.detail, e.at,
               exists (select 1 from ${schema.shopOrderItems} i where i.order_id = o.id and i.returned_quantity > 0) as has_return
        from ${schema.shopOrderEvents} e join ${shopOrders} o on o.id = e.order_id
        where e.action in ('refund_sent', 'refunded', 'partly_refunded') and e.at >= ${weekSince}::timestamptz
        order by e.at desc limit 100`),
    ]);
    return {
      pending: rowsOf(pending).map(toRow),
      week: rowsOf(week).map((w) => {
        const d = (w.detail ?? {}) as { amountCents?: number; reason?: string };
        return { number: String(w.number), amountCents: Number(d.amountCents ?? 0), by: String(w.actor), reason: d.reason ?? null, at: iso(w.at as string), hasReturn: Boolean(w.has_return) };
      }),
    };
  },
};
