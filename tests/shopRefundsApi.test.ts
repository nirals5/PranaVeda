import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REFUND_LIMITS,
  RefundRejected,
  registerRefundRoutes,
  type NewRefund,
  type RefundContext,
  type RefundGateway,
  type RefundRow,
  type RefundStore,
} from '../api/_lib/shopRefunds.js';

// KAN-59: refunds from the admin orders page. The database, Stripe and the
// sign-in time are faked; tests/adminRefunds.integration.test.ts checks the
// database's own checks (daily cap, approval, one record).

const NOW = new Date('2026-12-02T20:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

class FakeStore implements RefundStore {
  ctx: RefundContext = {
    orderId: 7,
    number: 'PV-1020',
    email: 'buyer@example.com',
    paymentIntent: 'pi_1',
    createdAt: daysAgo(3).toISOString(),
    totalCents: 13000,
    refundedCents: 0,
    outstandingCents: 0,
    hasReturn: true,
    returnCapCents: 13000,
  };
  rows = new Map<string, RefundRow>();
  spentToday = 0;
  sent: string[] = [];
  failed: string[] = [];
  async context(number: string) {
    return number === this.ctx.number ? this.ctx : null;
  }
  async find(id: string) {
    return this.rows.get(id) ?? null;
  }
  async start(r: NewRefund, kind: 'direct' | 'request') {
    if (kind === 'direct' && this.spentToday + r.amountCents > REFUND_LIMITS.dailyCents) return 'over_daily' as const;
    this.rows.set(r.id, { ...r, number: this.ctx.number, status: kind === 'direct' ? 'sending' : 'pending', approvedBy: null, createdAt: NOW.toISOString() });
    if (kind === 'direct') this.spentToday += r.amountCents;
    return 'ok' as const;
  }
  async approve(id: string, approver: string) {
    const row = this.rows.get(id);
    if (!row) return { result: 'not_found' as const };
    if (row.status !== 'pending') return { result: 'not_pending' as const };
    if (row.requestedBy === approver) return { result: 'own_request' as const };
    if (new Date(row.createdAt).getTime() < NOW.getTime() - REFUND_LIMITS.requestDays * 86_400_000) return { result: 'expired' as const };
    if (this.spentToday + row.amountCents > REFUND_LIMITS.dailyCents) return { result: 'over_daily' as const };
    if (row.reason === 'returned' && row.amountCents > this.ctx.returnCapCents) return { result: 'over_returned' as const };
    Object.assign(row, { status: 'sending', approvedBy: approver });
    this.spentToday += row.amountCents;
    return { result: 'ok' as const, row: { ...row, paymentIntent: this.ctx.paymentIntent } };
  }
  async markSent(id: string) {
    this.sent.push(id);
    this.rows.get(id)!.status = 'sent';
  }
  async markFailed(id: string) {
    this.failed.push(id);
    this.rows.get(id)!.status = 'failed';
  }
  async todayCents() {
    return this.spentToday;
  }
  async overview() {
    return { pending: [...this.rows.values()].filter((r) => r.status === 'pending'), week: [] };
  }
}

class FakeGateway implements RefundGateway {
  calls: { paymentIntent: string; amountCents: number; idempotencyKey: string }[] = [];
  fail: Error | null = null;
  async refund(r: { paymentIntent: string; amountCents: number; idempotencyKey: string }) {
    this.calls.push(r);
    if (this.fail) {
      const e = this.fail;
      this.fail = null;
      throw e;
    }
    return { id: `re_${this.calls.length}` };
  }
}

// "Authorization: <email>" signs in; none is a guest.
const fakeUser = async (req: Request, res: Response) => {
  const email = req.headers.authorization;
  if (!email) {
    res.status(401).json({ error: 'not_signed_in' });
    return null;
  }
  return { id: `user-${email}`, email };
};

const appWith = (opts: { signedIn?: Date | null; gateway?: RefundGateway | null } = {}) => {
  const store = new FakeStore();
  const gateway = opts.gateway === undefined ? new FakeGateway() : opts.gateway;
  const notify = { refunded: vi.fn(async () => {}), storeAlert: vi.fn(async (_s: string, _d: string) => {}), orderPlaced: vi.fn(async () => {}) };
  const app = express();
  app.use(express.json());
  registerRefundRoutes(app, {
    store,
    gateway,
    notify,
    userOf: fakeUser as never,
    signedInAt: async () => (opts.signedIn === undefined ? minutesAgo(5) : opts.signedIn),
    now: () => NOW,
  });
  return { app, store, gateway: gateway as FakeGateway, notify };
};

const HETAN = 'Hetan@Example.com';
const NIRAL = 'niral@example.com';
const SHARED = 'admin@example.com';
const ID = '6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b';
const ID2 = '7a2e3d4c-5b6a-4f70-9b8c-0d1e2f3a4b5c';
const body = (over: object = {}) => ({ id: ID, amountCents: 2000, reason: 'damaged', note: 'Torn strap', ...over });
const refund = (app: express.Express, b: object = body(), who = HETAN, number = 'PV-1020') =>
  request(app).post(`/api/shop/admin/orders/${number}/refunds`).set('Authorization', who).send(b);
const approve = (app: express.Express, id: string, who = NIRAL) => request(app).post(`/api/shop/admin/refunds/${id}/approve`).set('Authorization', who).send({});

beforeEach(() => {
  vi.stubEnv('SHOP_ADMIN_EMAILS', 'hetan@example.com, niral@example.com, admin@example.com');
  vi.stubEnv('SHOP_REFUND_ADMINS', 'hetan@example.com, niral@example.com');
  vi.stubEnv('SHOP_REFUNDS', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('refund limits', () => {
  it('are the ones Hetan decided', () => {
    expect(REFUND_LIMITS).toEqual({ directMaxCents: 7500, maxCents: 15000, dailyCents: 30000, orderAgeDays: 90, requestDays: 7, signInMinutes: 15 });
  });
});

describe('POST /api/shop/admin/orders/:number/refunds', () => {
  it('sends a refund of $75 or less once, recording who and why, and alerts every admin (case 1)', async () => {
    const { app, store, gateway, notify } = appWith();
    const res = await refund(app, body({ amountCents: 7500 }));
    expect([res.status, res.body.status]).toEqual([200, 'sent']);
    expect(gateway.calls).toEqual([{ paymentIntent: 'pi_1', amountCents: 7500, idempotencyKey: `pv-refund-${ID}`, metadata: { order: 'PV-1020', by: 'hetan@example.com', reason: 'damaged' } }]);
    expect(store.rows.get(ID)).toMatchObject({ amountCents: 7500, reason: 'damaged', note: 'Torn strap', requestedBy: 'hetan@example.com', status: 'sent' });
    expect(notify.storeAlert).toHaveBeenCalledTimes(1);
    expect(notify.storeAlert.mock.calls[0].join(' ')).toMatch(/PV-1020.*\$75.*hetan@example.com.*damaged/s);
  });

  it('never refunds more than what’s left, counting refunds already made (case 2)', async () => {
    const { app, store, gateway } = appWith();
    store.ctx.refundedCents = 9000; // made in Stripe's dashboard
    store.ctx.outstandingCents = 2000; // sent from here, not yet confirmed by Stripe
    const res = await refund(app, body({ amountCents: 2001 }));
    expect([res.status, res.body.error]).toEqual([409, 'over_remaining']);
    expect(gateway.calls).toEqual([]);
    expect((await refund(app, body({ amountCents: 2000 }))).body.status).toBe('sent');
  });

  it('refuses over $150, and anything over the $300 daily cap (case 3)', async () => {
    const { app, store, gateway } = appWith();
    store.ctx.totalCents = 50000;
    expect((await refund(app, body({ amountCents: 15001 }))).body.error).toBe('over_cap');
    store.spentToday = 25000;
    const res = await refund(app, body({ amountCents: 6000 }));
    expect([res.status, res.body.error]).toEqual([409, 'over_daily']);
    expect(gateway.calls).toEqual([]);
  });

  it('turns $75 to $150 into a request for the other admin, who approves it once (case 4)', async () => {
    const { app, store, gateway, notify } = appWith();
    const res = await refund(app, body({ amountCents: 12000 }));
    expect([res.status, res.body.status]).toEqual([200, 'requested']);
    expect(gateway.calls).toEqual([]);
    expect(notify.storeAlert.mock.calls[0].join(' ')).toMatch(/approv/i);
    expect((await approve(app, ID, HETAN)).body.error).toBe('own_request');
    const ok = await approve(app, ID, NIRAL);
    expect([ok.status, ok.body.status]).toEqual([200, 'sent']);
    expect(gateway.calls).toHaveLength(1);
    expect(store.rows.get(ID)).toMatchObject({ status: 'sent', approvedBy: 'niral@example.com' });
    expect((await approve(app, ID, NIRAL)).body.error).toBe('not_pending');
    expect(gateway.calls).toHaveLength(1);
  });

  it('checks the caps again at approval, and lets a request expire (case 4)', async () => {
    const { app, store, gateway } = appWith();
    await refund(app, body({ amountCents: 12000 }));
    store.spentToday = 20000;
    expect((await approve(app, ID)).body.error).toBe('over_daily');
    store.spentToday = 0;
    store.rows.get(ID)!.createdAt = daysAgo(8).toISOString();
    expect((await approve(app, ID)).body.error).toBe('expired');
    expect(gateway.calls).toEqual([]);
  });

  it('refuses orders older than 90 days (case 5)', async () => {
    const { app, store } = appWith();
    store.ctx.createdAt = daysAgo(91).toISOString();
    expect((await refund(app)).body.error).toBe('too_old');
  });

  it('asks for a fresh sign-in after 15 minutes, for refunds and approvals (case 6)', async () => {
    const { app, gateway } = appWith({ signedIn: minutesAgo(16) });
    const res = await refund(app);
    expect([res.status, res.body.error]).toEqual([401, 'sign_in_again']);
    expect((await approve(app, ID)).body.error).toBe('sign_in_again');
    expect(gateway.calls).toEqual([]);
  });

  it('lets only refund admins refund or approve, from this website (case 7)', async () => {
    const { app, gateway } = appWith();
    expect((await refund(app, body(), SHARED)).body.error).toBe('not_refund_admin');
    expect((await approve(app, ID, SHARED)).body.error).toBe('not_refund_admin');
    expect((await request(app).post('/api/shop/admin/orders/PV-1020/refunds').send(body())).status).toBe(401);
    expect((await refund(app, body(), 'someone@example.com')).status).toBe(403);
    const cross = await request(app).post('/api/shop/admin/orders/PV-1020/refunds').set('Authorization', HETAN).set('Host', 'pranaveda.app').set('Origin', 'https://evil.example').send(body());
    expect(cross.status).toBe(403);
    expect(gateway.calls).toEqual([]);
  });

  it('needs a known reason and a note, and a return for a returned-items refund (case 8)', async () => {
    const { app, store, gateway } = appWith();
    for (const b of [body({ reason: undefined }), body({ reason: 'because' }), body({ note: '  ' }), body({ amountCents: 0 }), body({ amountCents: 12.5 }), body({ id: 'not-a-uuid' })]) {
      expect((await refund(app, b)).status, JSON.stringify(b)).toBe(400);
    }
    store.ctx.hasReturn = false;
    expect((await refund(app, body({ reason: 'returned' }))).body.error).toBe('no_return');
    expect((await refund(app, body({ reason: 'cancelled' }))).body.status).toBe('sent');
    expect(gateway.calls).toHaveLength(1);
  });

  it('never refunds returned items for more than is owed for them (KAN-63)', async () => {
    const { app, store, gateway } = appWith();
    store.ctx.returnCapCents = 4650; // one item back, nothing refunded for it yet
    const res = await refund(app, body({ reason: 'returned', amountCents: 4651 }));
    expect([res.status, res.body.error]).toEqual([409, 'over_returned']);
    expect(gateway.calls).toEqual([]);
    // Other reasons aren't held to it.
    expect((await refund(app, body({ id: ID2, reason: 'goodwill', amountCents: 5000 }))).body.status).toBe('sent');
    expect((await refund(app, body({ reason: 'returned', amountCents: 4650 }))).body.status).toBe('sent');
  });

  it('keeps the second approver for a returned-items refund over $75, checking what’s owed again (KAN-63)', async () => {
    const { app, store, gateway } = appWith();
    store.ctx.returnCapCents = 9300;
    const res = await refund(app, body({ reason: 'returned', amountCents: 9300 }));
    expect([res.status, res.body.status]).toEqual([200, 'requested']);
    expect(gateway.calls).toEqual([]);
    store.ctx.returnCapCents = 4650; // part of it was refunded another way meanwhile
    expect((await approve(app, ID)).body.error).toBe('over_returned');
    store.ctx.returnCapCents = 9300;
    expect((await approve(app, ID)).body.status).toBe('sent');
    expect(gateway.calls).toHaveLength(1);
  });

  it('turns everything off with SHOP_REFUNDS=off (case 9)', async () => {
    vi.stubEnv('SHOP_REFUNDS', 'off');
    const { app, gateway } = appWith();
    expect((await refund(app)).body.error).toBe('refunds_off');
    expect((await approve(app, ID)).body.error).toBe('refunds_off');
    const overview = await request(app).get('/api/shop/admin/refunds').set('Authorization', HETAN);
    expect(overview.body).toMatchObject({ enabled: false, canRefund: true });
    expect(gateway.calls).toEqual([]);
  });

  it('sends the same refund once, even when it’s sent again or retried after a timeout (case 10)', async () => {
    const { app, store, gateway } = appWith();
    gateway.fail = new Error('socket hang up');
    const first = await refund(app);
    expect([first.status, first.body.error]).toEqual([502, 'try_again']);
    const retry = await refund(app);
    expect(retry.body.status).toBe('sent');
    expect(gateway.calls.map((c) => c.idempotencyKey)).toEqual([`pv-refund-${ID}`, `pv-refund-${ID}`]);
    expect((await refund(app)).body.status).toBe('sent'); // already sent: Stripe isn't asked again
    expect(gateway.calls).toHaveLength(2);
    expect(store.sent).toEqual([ID]);
    expect((await refund(app, body({ amountCents: 999 }))).body.error).toBe('id_reused');
  });

  it('marks a refund Stripe refuses as failed, so it no longer counts', async () => {
    const { app, store, gateway } = appWith();
    gateway.fail = new RefundRejected('Charge ch_1 has already been refunded.');
    const res = await refund(app);
    expect([res.status, res.body.error, res.body.message]).toEqual([409, 'stripe_refused', 'Charge ch_1 has already been refunded.']);
    expect(store.failed).toEqual([ID]);
  });

  it('says refunds are unavailable without the refund key (case 12)', async () => {
    const { app } = appWith({ gateway: null });
    expect((await refund(app)).body.error).toBe('refunds_unavailable');
    const overview = await request(app).get('/api/shop/admin/refunds').set('Authorization', HETAN);
    expect(overview.body.enabled).toBe(false);
  });

  it('answers 404 for an unknown order', async () => {
    const { app } = appWith();
    expect((await refund(app, body({ id: ID2 }), HETAN, 'PV-9999')).status).toBe(404);
  });
});

describe('GET /api/shop/admin/refunds', () => {
  it('shows any admin the limits and pending requests; only refund admins can refund', async () => {
    const { app } = appWith();
    await refund(app, body({ amountCents: 12000 }));
    const res = await request(app).get('/api/shop/admin/refunds').set('Authorization', SHARED);
    expect(res.body).toMatchObject({ enabled: true, canRefund: false, limits: REFUND_LIMITS });
    expect(res.body.pending.map((r: RefundRow) => r.id)).toEqual([ID]);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect((await request(app).get('/api/shop/admin/refunds').set('Authorization', 'someone@example.com')).status).toBe(403);
  });
});
