import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  registerReserveRoutes,
  reservationEmail,
  reservationsOpen,
  reserveMode,
  reserveRequest,
  reserveUntil,
  type Reservation,
  type ReservationNotice,
  type ReserveRequest,
  type ReserveStore,
} from '../api/_lib/shopReserve.js';

// KAN-68: Christmas reservations. While SHOP_MODE=reserve, the website's Shop
// tab takes reservations (an intent to buy at the shown price) instead of
// payments. The database is faked here; tests/shopReserve.integration.test.ts
// covers the SQL against the dev database.

const good = { sku: 'PV-1', quantity: 2, name: ' Asha Patel ', email: ' Asha@Example.com ', note: 'Gift wrap, please', intent: true, website: '' };

describe('the reservation request', () => {
  it('takes the item, quantity, name, email and note, tidied', () => {
    expect(reserveRequest(good)).toEqual({ sku: 'PV-1', quantity: 2, name: 'Asha Patel', email: 'asha@example.com', note: 'Gift wrap, please' });
    expect(reserveRequest({ ...good, note: '  ' })?.note).toBeNull();
  });

  it('refuses a bad item, quantity, name or email, an unticked intent box, or a filled hidden field', () => {
    const bad = [
      undefined,
      { ...good, sku: '' },
      { ...good, sku: 'x'.repeat(65) },
      { ...good, quantity: 0 },
      { ...good, quantity: 11 },
      { ...good, quantity: 1.5 },
      { ...good, name: '  ' },
      { ...good, name: 'x'.repeat(101) },
      { ...good, email: 'not-an-email' },
      { ...good, email: 'a@b' },
      { ...good, note: 'x'.repeat(501) },
      { ...good, intent: false },
      { ...good, intent: 'yes' },
      { ...good, website: 'http://spam.example' },
    ];
    for (const body of bad) expect(reserveRequest(body), JSON.stringify(body)).toBeNull();
  });
});

describe('the switch and the last day', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is on only with SHOP_MODE=reserve', () => {
    vi.stubEnv('SHOP_MODE', '');
    expect(reserveMode()).toBe(false);
    vi.stubEnv('SHOP_MODE', ' Reserve ');
    expect(reserveMode()).toBe(true);
    vi.stubEnv('SHOP_MODE', 'live');
    expect(reserveMode()).toBe(false);
  });

  it('reads the last day as a date, ignoring anything else', () => {
    vi.stubEnv('SHOP_RESERVE_UNTIL', '2026-12-20');
    expect(reserveUntil()).toBe('2026-12-20');
    vi.stubEnv('SHOP_RESERVE_UNTIL', '20 Dec');
    expect(reserveUntil()).toBeNull();
  });

  it('stays open to the end of the last day, Pacific time', () => {
    expect(reservationsOpen(new Date('2026-12-21T07:59:00Z'), '2026-12-20')).toBe(true); // 11:59 pm on the 20th in California
    expect(reservationsOpen(new Date('2026-12-21T08:00:00Z'), '2026-12-20')).toBe(false);
    expect(reservationsOpen(new Date('2027-01-05T12:00:00Z'), null)).toBe(true);
  });
});

const reservation = (r: ReserveRequest, number = 'R-1001'): Reservation => ({
  number,
  sku: r.sku,
  productName: 'Leo – Block Style Yoga Bag',
  option: 'Blue',
  priceCents: 5500,
  quantity: r.quantity,
  name: r.name,
  email: r.email,
  note: r.note,
  status: 'open',
  createdAt: '2026-12-16T18:00:00.000Z',
  handledBy: null,
});

class FakeStore implements ReserveStore {
  made: ReserveRequest[] = [];
  answer: 'ok' | 'unknown' | 'sold_out' = 'ok';
  rows: Reservation[] = [];
  cleaned = 0;
  async reserve(r: ReserveRequest) {
    if (this.answer !== 'ok') return this.answer;
    this.made.push(r);
    const made = reservation(r, `R-${1000 + this.made.length}`);
    this.rows.push(made);
    return made;
  }
  async list() {
    return this.rows;
  }
  async setStatus(number: string, status: 'done' | 'cancelled', by: string) {
    const r = this.rows.find((x) => x.number === number);
    if (!r) return 'not_found' as const;
    if (r.status !== 'open') return 'not_open' as const;
    r.status = status;
    r.handledBy = by;
    return r;
  }
  async cleanup() {
    this.cleaned++;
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

const appWith = (over: { store?: FakeStore; notices?: ReservationNotice[]; failSend?: boolean; limit?: (req: Request, res: Response, next: NextFunction) => void; now?: () => number } = {}) => {
  const store = over.store ?? new FakeStore();
  const notices = over.notices ?? [];
  const app = express();
  registerReserveRoutes(app, {
    store,
    notify: {
      async reservationMade(n) {
        if (over.failSend) throw new Error('Cloudflare is down');
        notices.push(n);
      },
    },
    limit: over.limit ?? ((_req: Request, _res: Response, next: NextFunction) => next()),
    now: over.now ?? (() => Date.parse('2026-12-16T18:00:00Z')),
    userOf: fakeUser as never,
  });
  return { app, store, notices };
};

describe('POST /api/shop/reserve', () => {
  beforeEach(() => {
    vi.stubEnv('SHOP_MODE', 'reserve');
    vi.stubEnv('SHOP_RESERVE_UNTIL', '2026-12-20');
    vi.stubEnv('SHOP_ADMIN_EMAILS', 'owner@example.com');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('makes the reservation, tells the store, and answers with its number and total', async () => {
    const { app, store, notices } = appWith();
    const res = await request(app).post('/api/shop/reserve').send(good);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      reservation: { number: 'R-1001', productName: 'Leo – Block Style Yoga Bag', option: 'Blue', quantity: 2, priceCents: 5500, totalCents: 11000 },
    });
    expect(store.made).toEqual([{ sku: 'PV-1', quantity: 2, name: 'Asha Patel', email: 'asha@example.com', note: 'Gift wrap, please' }]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ number: 'R-1001', productName: 'Leo – Block Style Yoga Bag', option: 'Blue', quantity: 2, priceCents: 5500, name: 'Asha Patel', email: 'asha@example.com', note: 'Gift wrap, please' });
    expect(store.cleaned).toBe(1);
  });

  it("doesn't exist while the switch is off", async () => {
    vi.stubEnv('SHOP_MODE', '');
    const { app, store } = appWith();
    expect((await request(app).post('/api/shop/reserve').send(good)).status).toBe(404);
    expect(store.made).toHaveLength(0);
  });

  it('refuses another site, a bad request, and anything after the last day', async () => {
    const { app, store } = appWith();
    expect((await request(app).post('/api/shop/reserve').set('Origin', 'https://evil.example').send(good)).status).toBe(403);
    const bad = await request(app).post('/api/shop/reserve').send({ ...good, intent: false });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('invalid_reservation');
    const late = appWith({ now: () => Date.parse('2026-12-21T09:00:00Z') });
    const closed = await request(late.app).post('/api/shop/reserve').send(good);
    expect(closed.status).toBe(410);
    expect(closed.body.error).toBe('reservations_closed');
    expect(store.made).toHaveLength(0);
    expect(late.store.made).toHaveLength(0);
  });

  it('says when the item is sold out or gone, and tells no one', async () => {
    for (const answer of ['sold_out', 'unknown'] as const) {
      const store = new FakeStore();
      store.answer = answer;
      const { app, notices } = appWith({ store });
      const res = await request(app).post('/api/shop/reserve').send(good);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe(answer);
      expect(notices).toHaveLength(0);
    }
  });

  it('keeps the reservation when the alert email fails', async () => {
    const { app, store } = appWith({ failSend: true });
    const res = await request(app).post('/api/shop/reserve').send(good);
    expect(res.status).toBe(200);
    expect(res.body.reservation.number).toBe('R-1001');
    expect(store.made).toHaveLength(1);
  });

  it('is rate limited', async () => {
    const limit = (_req: Request, res: Response) => void res.status(429).json({ error: 'rate_limited' });
    const { app, store } = appWith({ limit });
    expect((await request(app).post('/api/shop/reserve').send(good)).status).toBe(429);
    expect(store.made).toHaveLength(0);
  });
});

describe('the reservations admin', () => {
  beforeEach(() => vi.stubEnv('SHOP_ADMIN_EMAILS', 'owner@example.com'));
  afterEach(() => vi.unstubAllEnvs());

  const withOne = () => {
    const store = new FakeStore();
    store.rows.push(reservation({ sku: 'PV-1', quantity: 1, name: 'Asha', email: 'asha@example.com', note: null }));
    return appWith({ store });
  };

  it('is for admins only', async () => {
    const { app } = withOne();
    expect((await request(app).get('/api/shop/admin/reservations')).status).toBe(401);
    expect((await request(app).get('/api/shop/admin/reservations').set('Authorization', 'someone@example.com')).status).toBe(403);
    expect((await request(app).post('/api/shop/admin/reservations/R-1001/cancel').set('Authorization', 'someone@example.com')).status).toBe(403);
  });

  it('lists reservations, newest first, and tidies old ones', async () => {
    const { app, store } = withOne();
    store.rows.push({ ...store.rows[0], number: 'R-1002', createdAt: '2026-12-17T18:00:00.000Z' });
    const res = await request(app).get('/api/shop/admin/reservations').set('Authorization', 'Owner@Example.com');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.reservations.map((r: Reservation) => r.number)).toEqual(['R-1002', 'R-1001']);
    expect(store.cleaned).toBe(1);
  });

  it('marks one done or cancelled once, saying who', async () => {
    const { app, store } = withOne();
    const done = await request(app).post('/api/shop/admin/reservations/R-1001/done').set('Authorization', 'owner@example.com');
    expect(done.status).toBe(200);
    expect(done.body.reservation).toMatchObject({ number: 'R-1001', status: 'done', handledBy: 'owner@example.com' });
    expect(store.rows[0].status).toBe('done');
    const again = await request(app).post('/api/shop/admin/reservations/R-1001/cancel').set('Authorization', 'owner@example.com');
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('not_open');
  });

  it('answers 404 for an unknown or malformed number', async () => {
    const { app } = withOne();
    for (const number of ['R-9999', 'PV-1001', 'R-1;drop']) {
      expect((await request(app).post(`/api/shop/admin/reservations/${encodeURIComponent(number)}/cancel`).set('Authorization', 'owner@example.com')).status, number).toBe(404);
    }
  });
});

describe('the alert email', () => {
  it('has the item, quantity, total, name, email and note, escaped', () => {
    const mail = reservationEmail({
      number: 'R-1001',
      productName: 'Leo <Bag>',
      option: 'Blue',
      quantity: 2,
      priceCents: 5550,
      name: 'Asha & Co',
      email: 'asha@example.com',
      note: 'Gift wrap',
    });
    expect(mail.subject).toBe('Reservation R-1001: Leo <Bag> (Blue) × 2');
    expect(mail.text).toContain('Leo <Bag> (Blue) × 2 at $55.50 each: $111');
    expect(mail.text).toContain('Asha & Co (asha@example.com)');
    expect(mail.text).toContain('Gift wrap');
    expect(mail.text).toMatch(/reply/i);
    expect(mail.html).toContain('Leo &lt;Bag&gt;');
    expect(mail.html).toContain('Asha &amp; Co');
    expect(mail.html).not.toContain('<Bag>');
  });
});
