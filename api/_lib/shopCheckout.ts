import { randomUUID } from 'node:crypto';
import express, { type Express, type Request } from 'express';
import Stripe from 'stripe';
import { authenticate, first } from './auth.js';
import { isSameOrigin } from './http.js';
import { getUser } from './users.js';
import { MAX_LINES, MAX_QUANTITY } from './cartLines.js';
import { defaultNotifier } from './shopEmail.js';
import type { ShopNotifier } from './shopNotify.js';
import { reserveMode } from './shopMode.js';

// Checkout (KAN-50): Stripe's hosted payment page, and turning a payment into
// an order.
//
//   POST /api/shop/checkout        cart → stock held → Stripe session → its URL
//   POST /api/shop/stripe-webhook  Stripe says paid → order; expired → hold released
//   GET  /api/shop/order?session=  the thank-you page's order number
//
// Prices always come from the database, never the browser. The database side
// is in shopOrders.ts; this file decides, the store writes.

// PLACEHOLDER shipping until KAN-46 decides the real rates.
export const SHIPPING = {
  countries: ['US'] as Stripe.Checkout.SessionCreateParams.ShippingAddressCollection.AllowedCountry[],
  freeOverCents: 7500, // Standard is free at or over this subtotal
  options: [
    { name: 'Standard', cents: 800, days: [3, 7] as const },
    { name: 'Express', cents: 2000, days: [1, 3] as const },
  ],
};

// A checkout holds its stock this long; the Stripe session expires with it
// (Stripe's minimum is 30 minutes).
export const HOLD_MS = 31 * 60 * 1000;

export interface VariantForSale {
  sku: string;
  productId: string;
  name: string;
  option: string | null;
  priceCents: number;
  available: number; // stock on hand minus units held by open checkouts
  active: boolean; // the variant and its product are both on sale
  image: string | null; // first photo, full size
}

export interface CheckoutLine {
  sku: string;
  productId: string;
  name: string;
  option: string | null;
  priceCents: number;
  quantity: number;
  image: string | null;
}

export interface OrderDetails {
  stripeSessionId: string;
  stripePaymentIntent: string | null;
  email: string;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  currency: string;
  shippingName: string | null;
  shippingAddress: Record<string, unknown> | null;
}

export interface CheckoutStore {
  releaseExpired(): Promise<void>;
  variantsFor(skus: string[]): Promise<VariantForSale[]>;
  // Holds every line's stock and records the checkout, all or nothing.
  reserve(checkoutId: string, lines: CheckoutLine[], expiresAt: Date, userId: string | null): Promise<boolean>;
  attachSession(checkoutId: string, sessionId: string): Promise<void>;
  release(checkoutId: string): Promise<void>;
  // Makes the order once per Stripe event; null if that event was already handled.
  complete(eventId: string, checkoutId: string, order: OrderDetails): Promise<CompletedOrder | null>;
  orderForSession(sessionId: string): Promise<{ number: string; totalCents: number; email: string } | null>;
  // KAN-53. Both act once per Stripe event and return null when the event was
  // already handled or the payment isn't a shop order. refundedCents is the
  // charge's running total, as Stripe sends it; full means all of it.
  refund(eventId: string, paymentIntent: string, refundedCents: number, full: boolean): Promise<RefundResult | null>;
  dispute(eventId: string, paymentIntent: string, detail: { reason: string; amountCents: number }): Promise<{ number: string } | null>;
}

export interface RefundResult {
  number: string;
  email: string;
  status: string;
  refundedCents: number; // all refunds so far
  amountCents: number; // what this event added
  full: boolean;
}

export interface CompletedOrder {
  number: string;
  checkoutId: string;
  // For the store's new-order alert (KAN-51).
  status?: 'paid' | 'needs_attention';
  items?: { name: string; option: string | null; priceCents: number; quantity: number }[];
}

export interface StripeGateway {
  createSession(params: Stripe.Checkout.SessionCreateParams): Promise<{ id: string; url: string | null }>;
}

type UserOf = (req: Request) => Promise<{ id: string; email: string | null } | null>;

// ------------------------------- Pure parts -------------------------------

// Stripe sends a related object either as its id or expanded.
const idOf = (x: string | { id: string } | null | undefined): string | null => (typeof x === 'string' ? x : (x?.id ?? null));

// The browser sends SKUs and quantities; anything else it sends is ignored.
export function checkoutRequest(body: unknown): { sku: string; quantity: number }[] | null {
  const lines = (body as { lines?: unknown } | undefined)?.lines;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_LINES) return null;
  const out: { sku: string; quantity: number }[] = [];
  for (const raw of lines) {
    const { sku, quantity } = (raw ?? {}) as Record<string, unknown>;
    if (typeof sku !== 'string' || !sku || sku.length > 64) return null;
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return null;
    const same = out.find((l) => l.sku === sku);
    if (same) same.quantity += quantity;
    else out.push({ sku, quantity });
  }
  return out.some((l) => l.quantity > MAX_QUANTITY) ? null : out;
}

export type Priced = { ok: true; lines: CheckoutLine[] } | { ok: false; error: 'unknown' | 'out_of_stock'; sku: string };

export function priceLines(wanted: { sku: string; quantity: number }[], variants: VariantForSale[]): Priced {
  const lines: CheckoutLine[] = [];
  for (const { sku, quantity } of wanted) {
    const v = variants.find((x) => x.sku === sku);
    if (!v || !v.active) return { ok: false, error: 'unknown', sku };
    if (v.available < quantity) return { ok: false, error: 'out_of_stock', sku };
    lines.push({ sku, productId: v.productId, name: v.name, option: v.option, priceCents: v.priceCents, quantity, image: v.image });
  }
  return { ok: true, lines };
}

export function checkoutSessionParams(
  lines: CheckoutLine[],
  opts: { origin: string; checkoutId: string; expiresAt: Date; email?: string | null; app?: boolean }
): Stripe.Checkout.SessionCreateParams {
  const subtotal = lines.reduce((sum, l) => sum + l.priceCents * l.quantity, 0);
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: 'payment',
    line_items: lines.map((l) => ({
      quantity: l.quantity,
      price_data: {
        currency: 'usd',
        unit_amount: l.priceCents,
        product_data: {
          name: l.option ? `${l.name} (${l.option})` : l.name,
          ...(l.image ? { images: [l.image] } : {}),
          metadata: { sku: l.sku },
        },
      },
    })),
    shipping_address_collection: { allowed_countries: SHIPPING.countries },
    shipping_options: SHIPPING.options.map((o, i) => ({
      shipping_rate_data: {
        type: 'fixed_amount',
        display_name: o.name,
        fixed_amount: { amount: i === 0 && subtotal >= SHIPPING.freeOverCents ? 0 : o.cents, currency: 'usd' },
        delivery_estimate: { minimum: { unit: 'business_day', value: o.days[0] }, maximum: { unit: 'business_day', value: o.days[1] } },
      },
    })),
    // KAN-55: the shop's policies, by the Pay button, on the site the buyer
    // came from (Stripe renders the links).
    custom_text: {
      submit: {
        message: `By paying, you agree to our [Terms of sale](${opts.origin}/terms-of-sale) and [Shipping & returns](${opts.origin}/shipping-returns).`,
      },
    },
    client_reference_id: opts.checkoutId,
    metadata: { checkout: opts.checkoutId },
    expires_at: Math.floor(opts.expiresAt.getTime() / 1000),
    // The iPhone app's buyer comes back through a page that hands over to
    // the app (KAN-56); Stripe only returns to web addresses.
    success_url: opts.app ? `${opts.origin}/api/shop/app-return?session={CHECKOUT_SESSION_ID}` : `${opts.origin}/shop?shop_order={CHECKOUT_SESSION_ID}`,
    cancel_url: opts.app ? `${opts.origin}/api/shop/app-return?cancel=1` : `${opts.origin}/shop?shop=cart`,
  };
  if (opts.email) params.customer_email = opts.email;
  return params;
}

export function orderFromSession(session: Stripe.Checkout.Session): OrderDetails {
  const shipping =
    session.collected_information?.shipping_details ??
    (session as unknown as { shipping_details?: { name?: string; address?: Record<string, unknown> } }).shipping_details ??
    null;
  return {
    stripeSessionId: session.id,
    stripePaymentIntent: typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent?.id ?? null),
    email: session.customer_details?.email ?? session.customer_email ?? '',
    subtotalCents: session.amount_subtotal ?? 0,
    shippingCents: session.total_details?.amount_shipping ?? 0,
    taxCents: session.total_details?.amount_tax ?? 0,
    totalCents: session.amount_total ?? 0,
    currency: session.currency ?? 'usd',
    shippingName: shipping?.name ?? session.customer_details?.name ?? null,
    shippingAddress: (shipping?.address as Record<string, unknown> | undefined) ?? null,
  };
}

// --------------------------------- Routes ---------------------------------

// The signed-in user, if any; checkout works signed out too.
async function optionalUser(req: Request) {
  const auth = await authenticate(req);
  if (auth.kind !== 'user') return null;
  const user = await getUser(auth.userId);
  return user ? { id: user.id, email: user.email ?? null } : null;
}

function siteOrigin(req: Request): string {
  if (process.env.PUBLIC_SITE_URL) return process.env.PUBLIC_SITE_URL.replace(/\/$/, '');
  const proto = first(req.headers['x-forwarded-proto'])?.split(',')[0].trim() || req.protocol;
  const host = first(req.headers['x-forwarded-host']) ?? first(req.headers.host);
  return `${proto}://${host}`;
}

let stripeClient: Stripe | undefined;
const liveGateway: StripeGateway = {
  async createSession(params) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
    stripeClient ??= new Stripe(key);
    const session = await stripeClient.checkout.sessions.create(params);
    return { id: session.id, url: session.url };
  },
};

// A Stripe Checkout session id, and nothing that could break out of a link.
const SESSION_ID = /^cs_[A-Za-z0-9_]{1,200}$/;

export interface CheckoutDeps {
  store: CheckoutStore;
  stripe?: StripeGateway;
  webhookSecret?: string;
  userOf?: UserOf;
  now?: () => number;
  notify?: ShopNotifier;
}

export function registerCheckoutRoutes(app: Express, deps: CheckoutDeps) {
  const { store } = deps;
  const stripe = deps.stripe ?? liveGateway;
  const userOf = deps.userOf ?? optionalUser;
  const now = deps.now ?? Date.now;
  const notify = deps.notify ?? defaultNotifier;
  // A message that can't be sent mustn't fail the webhook: the change is
  // already recorded, and Stripe's retry would be skipped as a repeat.
  const tell = (send: () => Promise<void>) =>
    send().catch((err) => console.error('[shop] notification failed:', err instanceof Error ? err.message : err));

  app.post('/api/shop/checkout', express.json(), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isSameOrigin(req)) return res.status(403).json({ error: 'cross_origin' });
    // KAN-68: no payments while the shop takes Christmas reservations.
    if (reserveMode()) return res.status(403).json({ error: 'reserve_only' });
    const wanted = checkoutRequest(req.body);
    // The iPhone (KAN-56) and Android (KAN-57) apps come back through /api/shop/app-return.
    const client = (req.body as { client?: unknown } | undefined)?.client;
    const fromApp = client === 'ios' || client === 'android';
    if (!wanted) return res.status(400).json({ error: 'invalid_cart' });
    let checkoutId: string | null = null;
    try {
      await store.releaseExpired();
      const priced = priceLines(wanted, await store.variantsFor(wanted.map((l) => l.sku)));
      if (!priced.ok) {
        const refused = priced as Extract<Priced, { ok: false }>;
        return res.status(409).json({ error: refused.error, sku: refused.sku });
      }
      const lines = (priced as Extract<Priced, { ok: true }>).lines;
      const user = await userOf(req);
      checkoutId = `chk_${randomUUID()}`;
      const expiresAt = new Date(now() + HOLD_MS);
      if (!(await store.reserve(checkoutId, lines, expiresAt, user?.id ?? null))) {
        checkoutId = null;
        return res.status(409).json({ error: 'out_of_stock' });
      }
      const session = await stripe.createSession(
        checkoutSessionParams(lines, { origin: siteOrigin(req), checkoutId, expiresAt, email: user?.email, app: fromApp })
      );
      await store.attachSession(checkoutId, session.id);
      // The app also needs the session, to look the order up itself when the
      // buyer closes Stripe's page.
      res.json(fromApp ? { url: session.url, id: session.id } : { url: session.url });
    } catch (err) {
      console.error('[shop] checkout failed:', err instanceof Error ? err.message : err);
      if (checkoutId) await store.release(checkoutId).catch(() => {});
      if (!res.headersSent) res.status(503).json({ error: 'checkout_unavailable' });
    }
  });

  // Stripe signs every event; the raw body is needed to check it, so this
  // route is left out of the API's JSON parsing (api/index.ts).
  app.post('/api/shop/stripe-webhook', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    const secret = deps.webhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) return res.status(503).json({ error: 'webhook_not_configured' });
    let event: Stripe.Event;
    try {
      const signature = first(req.headers['stripe-signature']);
      if (!signature || !Buffer.isBuffer(req.body)) throw new Error('unsigned');
      event = Stripe.webhooks.constructEvent(req.body, signature, secret);
    } catch {
      return res.status(400).json({ error: 'bad_signature' });
    }
    try {
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
        const session = event.data.object as Stripe.Checkout.Session;
        const checkoutId = session.metadata?.checkout ?? session.client_reference_id;
        if (session.payment_status === 'paid' && checkoutId) {
          const order = orderFromSession(session);
          const made = await store.complete(event.id, checkoutId, order);
          if (made) {
            console.log(`[shop] order ${made.number} from ${session.id}`);
            // The store hears about it once: a repeated event makes no order.
            await tell(() =>
              notify.orderPlaced({
                number: made.number,
                status: made.status ?? 'paid',
                email: order.email,
                shippingName: order.shippingName,
                shippingAddress: order.shippingAddress,
                items: made.items ?? [],
                subtotalCents: order.subtotalCents,
                shippingCents: order.shippingCents,
                taxCents: order.taxCents,
                totalCents: order.totalCents,
              })
            );
          }
        }
      } else if (event.type === 'checkout.session.expired') {
        const session = event.data.object as Stripe.Checkout.Session;
        const checkoutId = session.metadata?.checkout ?? session.client_reference_id;
        if (checkoutId) await store.release(checkoutId);
      } else if (event.type === 'charge.refunded') {
        // Refunds are made in Stripe's dashboard; the order follows along.
        const charge = event.data.object as Stripe.Charge;
        const paymentIntent = idOf(charge.payment_intent);
        const done = paymentIntent && (await store.refund(event.id, paymentIntent, charge.amount_refunded, charge.refunded));
        if (done && done.amountCents > 0) {
          console.log(`[shop] ${done.number} refunded ${done.amountCents} cents (${done.refundedCents} in all)`);
          await tell(() => notify.refunded({ number: done.number, email: done.email, amountCents: done.amountCents, refundedCents: done.refundedCents, full: done.full }));
        }
      } else if (event.type === 'charge.dispute.created') {
        const dispute = event.data.object as Stripe.Dispute;
        const paymentIntent = idOf(dispute.payment_intent);
        const done = paymentIntent && (await store.dispute(event.id, paymentIntent, { reason: dispute.reason, amountCents: dispute.amount }));
        if (done) {
          await tell(() =>
            notify.storeAlert(`Order ${done.number} is disputed`, `The buyer's bank opened a dispute (${dispute.reason}). Respond in Stripe's dashboard before its deadline.`)
          );
        }
      }
      res.json({ received: true });
    } catch (err) {
      // 500 makes Stripe send it again later.
      console.error(`[shop] webhook ${event.type} failed:`, err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'webhook_failed' });
    }
  });

  // Where Stripe sends the iPhone app's buyer (KAN-56): a page that opens
  // pranaveda://shop/order?session=… after paying, or pranaveda://shop/cart
  // otherwise. Safari may ask before opening the app, so there's a link too;
  // and the app checks the order itself whenever its Safari view closes.
  app.get('/api/shop/app-return', (req, res) => {
    const session = typeof req.query.session === 'string' && SESSION_ID.test(req.query.session) ? req.query.session : null;
    const target = session ? `pranaveda://shop/order?session=${session}` : 'pranaveda://shop/cart';
    const label = session ? 'See your order in PranaVeda' : 'Back to PranaVeda';
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PranaVeda</title></head>
<body style="margin:0;padding:48px 24px;background:#F5F3EF;font-family:-apple-system,Helvetica,Arial,sans-serif;color:#2D3436;text-align:center">
<p style="font-size:17px"><a href="${target}" style="color:#71608E">${label}</a></p>
<script>location.replace(${JSON.stringify(target)})</script>
</body></html>`);
  });

  // For the thank-you page after Stripe sends the buyer back. Only a paid
  // order has a number; until the webhook has made it, this answers 404 and
  // the page waits.
  app.get('/api/shop/order', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const sessionId = typeof req.query.session === 'string' ? req.query.session : '';
    if (!SESSION_ID.test(sessionId)) return res.status(404).json({ error: 'not_found' });
    try {
      const order = await store.orderForSession(sessionId);
      if (!order) return res.status(404).json({ error: 'not_found' });
      res.json({ number: order.number, totalCents: order.totalCents });
    } catch (err) {
      console.error('[shop] order lookup failed:', err instanceof Error ? err.message : err);
      res.status(503).json({ error: 'order_unavailable' });
    }
  });
}
