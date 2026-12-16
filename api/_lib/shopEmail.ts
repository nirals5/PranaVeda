import { logNotifier, logReservationNotifier, type OrderNotice, type ReservationNotice, type ReservationNotifier, type ShopNotifier } from './shopNotify.js';

// Store alerts by email (KAN-51), sent through Cloudflare Email Sending's REST
// API. On Cloudflare's free plan it delivers only to addresses verified in
// Email Routing (Hetan's and Niral's inboxes), which is all these alerts need;
// customers get Stripe's receipts. Settings:
//   CLOUDFLARE_EMAIL_TOKEN  an API token with only Email Sending: Edit
//   CLOUDFLARE_ACCOUNT_ID   the account pranaveda.app is on
//   SHOP_ALERT_EMAILS       who gets the alerts, comma-separated (verified)
//   SHOP_EMAIL_FROM         default orders@pranaveda.app
//   SHOP_EMAIL_REPLY_TO     default info@pranaveda.app
//   SITE_URL                for the link to the orders page; default pranaveda.app
// Without the token, account id or alert addresses, alerts are only logged.
// Sending never holds up or undoes an order: a failed send is retried twice,
// then logged.

export interface EmailMessage {
  to: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string; // default SHOP_EMAIL_REPLY_TO (a reservation's alert: the shopper)
}
export type SendEmail = (message: EmailMessage) => Promise<void>;

const setting = (name: string) => (process.env[name] ?? '').trim();

export function cloudflareSender(fetchFn: typeof fetch = fetch): SendEmail | null {
  const token = setting('CLOUDFLARE_EMAIL_TOKEN');
  const account = setting('CLOUDFLARE_ACCOUNT_ID');
  if (!token || !account) return null;
  return async (m) => {
    const res = await fetchFn(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/email/sending/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: setting('SHOP_EMAIL_FROM') || 'orders@pranaveda.app',
        reply_to: m.replyTo || setting('SHOP_EMAIL_REPLY_TO') || 'info@pranaveda.app',
        to: m.to,
        subject: m.subject,
        html: m.html,
        text: m.text,
      }),
    });
    const body = (await res.json().catch(() => null)) as { success?: boolean; errors?: { code?: number; message?: string }[] } | null;
    if (!res.ok || !body?.success) {
      const why = (body?.errors ?? []).map((e) => `${e.code} ${e.message}`).join('; ') || `HTTP ${res.status}`;
      throw new Error(`Cloudflare didn't send it: ${why}`);
    }
  };
}

export const alertRecipients = () =>
  setting('SHOP_ALERT_EMAILS')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

const siteUrl = () => (setting('SITE_URL') || 'https://pranaveda.app').replace(/\/+$/, '');

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const money = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

const addressLines = (a: Record<string, unknown> | null) =>
  a ? [a.line1, a.line2, [a.city, a.state, a.postal_code].filter(Boolean).join(' '), a.country].filter((x): x is string => typeof x === 'string' && !!x) : [];

// One plain layout for every alert: a heading, paragraphs of text (escaped
// here, so names and addresses can never become markup), and a link.
function layout(heading: string, paragraphs: string[][], link: { href: string; label: string }): { html: string; text: string } {
  const para = (lines: string[]) => `<p style="margin:0 0 14px">${lines.map(escapeHtml).join('<br>')}</p>`;
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#F5F3EF;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#2D3436;font-size:15px;line-height:1.5">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:24px">
<p style="margin:0 0 6px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#8A79A5;font-weight:bold">PranaVeda shop</p>
<h1 style="margin:0 0 16px;font-size:20px;font-weight:600">${escapeHtml(heading)}</h1>
${paragraphs.map(para).join('\n')}
<p style="margin:18px 0 0"><a href="${escapeHtml(link.href)}" style="color:#71608E">${escapeHtml(link.label)}</a></p>
</div></body></html>`;
  const text = [heading, '', ...paragraphs.flatMap((p) => [...p, '']), `${link.label}: ${link.href}`].join('\n');
  return { html, text };
}

const ordersLink = () => ({ href: `${siteUrl()}/admin/orders`, label: 'Open the orders page' });

// KAN-68: a Christmas reservation. Replying to the alert reaches the shopper.
export function reservationEmail(n: ReservationNotice): { subject: string; html: string; text: string } {
  const item = `${n.productName}${n.option ? ` (${n.option})` : ''} × ${n.quantity}`;
  const paragraphs = [
    [`${item} at ${money(n.priceCents)} each: ${money(n.priceCents * n.quantity)}`],
    [`From ${n.name} (${n.email})`],
    ...(n.note ? [['Their note:', n.note]] : []),
    ['They’ve said they intend to buy it, and the stock is held for them. Reply to this email to reach them and arrange payment and delivery. Mark it Done or Cancel it on the Reservations tab.'],
  ];
  return { subject: `Reservation ${n.number}: ${item}`, ...layout(`Reservation ${n.number}`, paragraphs, { href: `${siteUrl()}/admin/orders?tab=reservations`, label: 'Open the reservations' }) };
}

export function orderPlacedEmail(n: OrderNotice): { subject: string; html: string; text: string } {
  const attention = n.status === 'needs_attention';
  const subject = attention ? `Order ${n.number} needs attention: paid, but the stock had run out` : `New order ${n.number}: ${money(n.totalCents)}`;
  const heading = attention ? `Order ${n.number} was paid, but the stock had run out` : `New order ${n.number}`;
  const paragraphs = [
    ...(attention ? [['The checkout’s hold on the stock expired before payment, and someone else bought it. Contact the buyer, then ship it when stock arrives or refund it.']] : []),
    [`From ${n.shippingName ?? 'the buyer'} (${n.email})`],
    n.items.map((i) => `${i.name}${i.option ? ` (${i.option})` : ''} × ${i.quantity}: ${money(i.priceCents * i.quantity)}`),
    [`Subtotal ${money(n.subtotalCents)} · Shipping ${money(n.shippingCents)} · Tax ${money(n.taxCents)} · Total ${money(n.totalCents)}`],
    ['Ship to:', ...[n.shippingName, ...addressLines(n.shippingAddress)].filter((x): x is string => !!x)],
  ];
  return { subject, ...layout(heading, paragraphs, ordersLink()) };
}

export function alertEmail(subject: string, detail: string): { subject: string; html: string; text: string } {
  return { subject: `PranaVeda Shop: ${subject}`, ...layout(subject, [[detail]], ordersLink()) };
}

// Sends one alert to SHOP_ALERT_EMAILS, retrying twice; never throws.
function alertDelivery(deps: { send?: SendEmail | null; wait?: (ms: number) => Promise<void> }) {
  const wait = deps.wait ?? sleep;
  return async (what: string, message: Omit<EmailMessage, 'to'>) => {
    const send = deps.send === undefined ? cloudflareSender() : deps.send;
    const to = alertRecipients();
    if (!send || !to.length) {
      console.log(`[shop] email alerts aren't set up; not emailed: ${message.subject}`);
      return;
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await send({ ...message, to });
        return;
      } catch (err) {
        if (attempt >= RETRY_WAITS.length) {
          console.error(`[shop] couldn't email the ${what} alert "${message.subject}":`, err instanceof Error ? err.message : err);
          return;
        }
        await wait(RETRY_WAITS[attempt]);
      }
    }
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const RETRY_WAITS = [500, 2000];

export function emailNotifier(deps: { send?: SendEmail | null; wait?: (ms: number) => Promise<void> } = {}): ShopNotifier {
  const deliver = alertDelivery(deps);
  return {
    // Buyers get Stripe's refund receipt.
    refunded: (n) => logNotifier.refunded(n),
    async storeAlert(subject, detail) {
      await logNotifier.storeAlert(subject, detail);
      await deliver('store', alertEmail(subject, detail));
    },
    async orderPlaced(n) {
      await logNotifier.orderPlaced(n);
      await deliver(`order ${n.number}`, orderPlacedEmail(n));
    },
  };
}

// What the checkout webhook and the refund routes use.
export const defaultNotifier: ShopNotifier = emailNotifier();

export function reservationNotifier(deps: { send?: SendEmail | null; wait?: (ms: number) => Promise<void> } = {}): ReservationNotifier {
  const deliver = alertDelivery(deps);
  return {
    async reservationMade(n) {
      await logReservationNotifier.reservationMade(n);
      await deliver(`reservation ${n.number}`, { ...reservationEmail(n), replyTo: n.email });
    },
  };
}
