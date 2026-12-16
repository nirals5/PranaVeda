import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alertEmail, cloudflareSender, emailNotifier, orderPlacedEmail, reservationNotifier, type EmailMessage } from '../api/_lib/shopEmail.js';
import type { OrderNotice } from '../api/_lib/shopNotify.js';

// KAN-51: store alerts by email through Cloudflare Email Sending. Cloudflare
// is faked; nothing is sent.

const order = (over: Partial<OrderNotice> = {}): OrderNotice => ({
  number: 'PV-1020',
  status: 'paid',
  email: 'buyer@example.com',
  shippingName: 'Asha Buyer',
  shippingAddress: { line1: '1 Lotus Way', city: 'Austin', state: 'TX', postal_code: '78701', country: 'US' },
  items: [
    { name: 'Daily Ayur Kit', option: null, priceCents: 4650, quantity: 2 },
    { name: 'Leo bag', option: 'Blue', priceCents: 5500, quantity: 1 },
  ],
  subtotalCents: 14800,
  shippingCents: 0,
  taxCents: 0,
  totalCents: 14800,
  ...over,
});

beforeEach(() => {
  vi.stubEnv('CLOUDFLARE_EMAIL_TOKEN', 'cf-token');
  vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'acct123');
  vi.stubEnv('SHOP_ALERT_EMAILS', 'owner@example.com, Partner@Example.com');
  vi.stubEnv('SHOP_EMAIL_FROM', '');
  vi.stubEnv('SHOP_EMAIL_REPLY_TO', '');
  vi.stubEnv('SITE_URL', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('sending through Cloudflare (case 8)', () => {
  it('posts to the account’s send endpoint with the token, from and reply-to', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ success: true, result: { message_id: '<m1@x>' } })));
    const send = cloudflareSender(fetch as never)!;
    await send({ to: ['owner@example.com'], subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acct123/email/sending/send');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer cf-token');
    expect(JSON.parse(String(init.body))).toEqual({
      from: 'orders@pranaveda.app',
      reply_to: 'info@pranaveda.app',
      to: ['owner@example.com'],
      subject: 'Hi',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
  });

  it('uses the from and reply-to settings when set', async () => {
    vi.stubEnv('SHOP_EMAIL_FROM', 'PranaVeda Shop <shop@pranaveda.app>');
    vi.stubEnv('SHOP_EMAIL_REPLY_TO', 'finance@pranaveda.app');
    const fetch = vi.fn(async () => new Response(JSON.stringify({ success: true, result: {} })));
    await cloudflareSender(fetch as never)!({ to: ['a@example.com'], subject: 's', html: 'h', text: 't' });
    expect(JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toMatchObject({ from: 'PranaVeda Shop <shop@pranaveda.app>', reply_to: 'finance@pranaveda.app' });
  });

  it('throws Cloudflare’s error when it refuses', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ success: false, errors: [{ code: 10208, message: 'recipient_plan_restricted' }] }), { status: 403 }));
    await expect(cloudflareSender(fetch as never)!({ to: ['x@example.com'], subject: 's', html: 'h', text: 't' })).rejects.toThrow(/10208.*recipient_plan_restricted/);
  });

  it('isn’t available without the token or account id (case 7)', () => {
    vi.stubEnv('CLOUDFLARE_EMAIL_TOKEN', '');
    expect(cloudflareSender()).toBeNull();
    vi.stubEnv('CLOUDFLARE_EMAIL_TOKEN', 'cf-token');
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', '');
    expect(cloudflareSender()).toBeNull();
  });
});

describe('what the alerts say', () => {
  it('a new order: number, buyer, every item, total, address and a link to the order (case 1)', () => {
    const m = orderPlacedEmail(order());
    expect(m.subject).toBe('New order PV-1020: $148');
    for (const part of ['PV-1020', 'Asha Buyer', 'buyer@example.com', 'Daily Ayur Kit × 2', 'Leo bag (Blue) × 1', '$148', '1 Lotus Way', 'Austin TX 78701', 'https://pranaveda.app/admin/orders']) {
      expect(m.text, part).toContain(part);
      expect(m.html, part).toContain(part.replace('&', '&amp;'));
    }
  });

  it('an order whose stock ran out says it needs attention (case 2)', () => {
    const m = orderPlacedEmail(order({ status: 'needs_attention' }));
    expect(m.subject).toBe('Order PV-1020 needs attention: paid, but the stock had run out');
    expect(m.text).toMatch(/stock/);
  });

  it('shows names and addresses as text, never as HTML (case 5)', () => {
    const m = orderPlacedEmail(order({ shippingName: '<script>alert(1)</script>', items: [{ name: '<img src=x onerror=alert(1)>', option: null, priceCents: 100, quantity: 1 }] }));
    expect(m.html).not.toMatch(/<script|<img/);
    expect(m.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(m.text).toContain('<script>alert(1)</script>');
  });

  it('every alert has a text version as well as HTML (case 6)', () => {
    for (const m of [orderPlacedEmail(order()), alertEmail('Order PV-1020 is disputed', 'The buyer’s bank opened a dispute.')]) {
      expect(m.text.trim().length).toBeGreaterThan(10);
      expect(m.html).toMatch(/^<!doctype html>/i);
    }
  });
});

describe('the store notifier', () => {
  const setup = (fail = 0) => {
    const sent: EmailMessage[] = [];
    let failures = fail;
    const send = vi.fn(async (m: EmailMessage) => {
      if (failures-- > 0) throw new Error('Cloudflare is down');
      sent.push(m);
    });
    const waits: number[] = [];
    const notifier = emailNotifier({ send, wait: async (ms) => void waits.push(ms) });
    return { sent, send, waits, notifier };
  };

  it('emails every alert address about a new order (case 1)', async () => {
    const { sent, notifier } = setup();
    await notifier.orderPlaced(order());
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(['owner@example.com', 'partner@example.com']);
    expect(sent[0].subject).toBe('New order PV-1020: $148');
  });

  it('emails disputes and refund alerts too (case 2)', async () => {
    const { sent, notifier } = setup();
    await notifier.storeAlert('Order PV-1020 is disputed', 'The buyer’s bank opened a dispute (fraudulent).');
    await notifier.storeAlert('PV-1020: $120 refund needs approval', 'hetan@example.com asked to refund $120.');
    expect(sent.map((m) => m.subject)).toEqual(['PranaVeda Shop: Order PV-1020 is disputed', 'PranaVeda Shop: PV-1020: $120 refund needs approval']);
    expect(sent[1].text).toContain('https://pranaveda.app/admin/orders');
  });

  it('retries a failed send, then gives up quietly and logs it (case 4)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const flaky = setup(2);
    await flaky.notifier.orderPlaced(order());
    expect(flaky.send).toHaveBeenCalledTimes(3);
    expect(flaky.sent).toHaveLength(1);
    expect(flaky.waits).toEqual([500, 2000]);

    const down = setup(5);
    await expect(down.notifier.orderPlaced(order())).resolves.toBeUndefined();
    expect(down.send).toHaveBeenCalledTimes(3);
    expect(error.mock.calls.flat().join(' ')).toMatch(/PV-1020.*Cloudflare is down/s);
    error.mockRestore();
  });

  it('only logs when there’s no sender or no alert addresses (case 7)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(emailNotifier({ send: null }).orderPlaced(order())).resolves.toBeUndefined();
    vi.stubEnv('SHOP_ALERT_EMAILS', '');
    const { send, notifier } = setup();
    await notifier.storeAlert('Order PV-1020 is disputed', 'x');
    expect(send).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('doesn’t email customers about refunds: Stripe’s receipt does that', async () => {
    const { send, notifier } = setup();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await notifier.refunded({ number: 'PV-1020', email: 'buyer@example.com', amountCents: 2000, refundedCents: 2000, full: false });
    expect(send).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

// KAN-68: a reservation's alert goes to the store with Reply-To set to the
// shopper, so answering it reaches them.
describe('the reservation alert', () => {
  it('sends a message’s own reply-to in place of the setting', async () => {
    vi.stubEnv('SHOP_EMAIL_REPLY_TO', 'finance@pranaveda.app');
    const fetch = vi.fn(async () => new Response(JSON.stringify({ success: true, result: {} })));
    await cloudflareSender(fetch as never)!({ to: ['a@example.com'], subject: 's', html: 'h', text: 't', replyTo: 'shopper@example.com' });
    expect(JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body)).reply_to).toBe('shopper@example.com');
  });

  it('emails every alert address once, replying to the shopper', async () => {
    const sent: EmailMessage[] = [];
    const notifier = reservationNotifier({ send: async (m) => void sent.push(m), wait: async () => {} });
    await notifier.reservationMade({ number: 'R-1001', productName: 'Leo bag', option: null, quantity: 1, priceCents: 5500, name: 'Asha', email: 'asha@example.com', note: null });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(['owner@example.com', 'partner@example.com']);
    expect(sent[0].replyTo).toBe('asha@example.com');
    expect(sent[0].subject).toBe('Reservation R-1001: Leo bag × 1');
  });

  it('never throws when email isn’t set up', async () => {
    await expect(reservationNotifier({ send: null }).reservationMade({ number: 'R-1001', productName: 'Leo bag', option: null, quantity: 1, priceCents: 5500, name: 'Asha', email: 'asha@example.com', note: null })).resolves.toBeUndefined();
  });
});
