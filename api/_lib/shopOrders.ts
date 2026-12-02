import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { getDb, schema } from './db.js';
import type { CheckoutLine, CheckoutStore, OrderDetails, VariantForSale } from './shopCheckout.js';

// The database side of checkout (KAN-50): holding stock, releasing it, and
// recording orders. Each change that touches stock is a single SQL statement
// or one transaction, so two shoppers can never both get the last unit and a
// Stripe event retried can never take stock twice.

const { shopCheckouts, shopOrders, shopProductImages, shopProducts, shopVariants } = schema;

// Postgres error codes, read through drizzle's wrapper.
const pgCode = (err: unknown): string | undefined => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
};
const UNIQUE_VIOLATION = '23505';
// A raw statement's rows, however the driver hands them back.
const rowsOf = (result: unknown): unknown[] => ((result as { rows?: unknown[] })?.rows ?? (result as unknown[])) || [];
const DIVISION_BY_ZERO = '22012';

async function release(checkoutId: string) {
  // Marks the checkout expired and gives back what it held, in one statement;
  // a second call finds it no longer open and does nothing.
  await getDb().execute(sql`
    with c as (
      update ${shopCheckouts} set status = 'expired'
      where id = ${checkoutId} and status = 'open'
      returning lines
    ), l as (
      select x->>'sku' as sku, sum((x->>'quantity')::int) as q
      from c, jsonb_array_elements(c.lines) x group by 1
    )
    update ${shopVariants} v set held_quantity = greatest(0, v.held_quantity - l.q)
    from l where v.sku = l.sku`);
}

async function variantsFor(skus: string[]): Promise<VariantForSale[]> {
  if (!skus.length) return [];
  const rows = await getDb()
    .select({
      sku: shopVariants.sku,
      productId: shopVariants.productId,
      name: shopProducts.name,
      option: shopVariants.option,
      priceCents: shopVariants.priceCents,
      stockOnHand: shopVariants.stockOnHand,
      heldQuantity: shopVariants.heldQuantity,
      variantActive: shopVariants.active,
      productActive: shopProducts.active,
      image: sql<string | null>`(select ${shopProductImages.url} from ${shopProductImages}
        where ${shopProductImages.productId} = ${shopVariants.productId} order by ${shopProductImages.position} limit 1)`,
    })
    .from(shopVariants)
    .innerJoin(shopProducts, eq(shopProducts.id, shopVariants.productId))
    .where(inArray(shopVariants.sku, skus));
  return rows.map((r) => ({
    sku: r.sku,
    productId: r.productId,
    name: r.name,
    option: r.option,
    priceCents: r.priceCents,
    available: r.stockOnHand - r.heldQuantity,
    active: r.variantActive && r.productActive,
    image: r.image,
  }));
}

export const dbCheckoutStore: CheckoutStore = {
  async releaseExpired() {
    const expired = await getDb()
      .select({ id: shopCheckouts.id })
      .from(shopCheckouts)
      .where(and(eq(shopCheckouts.status, 'open'), lt(shopCheckouts.expiresAt, sql`now()`)))
      .limit(50);
    for (const { id } of expired) await release(id);
  },

  variantsFor,

  async reserve(checkoutId, lines, expiresAt, userId) {
    const want = JSON.stringify(lines.map((l) => ({ sku: l.sku, quantity: l.quantity })));
    // Every line is held, or the statement fails and nothing is: when fewer
    // rows were held than wanted, no checkout is inserted and the final
    // 1 / 0 rolls the whole statement back.
    try {
      await getDb().execute(sql`
        with want as (
          select * from jsonb_to_recordset(${want}::jsonb) as w(sku text, quantity int)
        ), held as (
          update ${shopVariants} v set held_quantity = v.held_quantity + w.quantity
          from want w
          where v.sku = w.sku and v.active and v.stock_on_hand - v.held_quantity >= w.quantity
          returning v.sku
        ), made as (
          insert into ${shopCheckouts} (id, user_id, lines, status, expires_at)
          select ${checkoutId}, ${userId}, ${JSON.stringify(lines)}::jsonb, 'open', ${expiresAt.toISOString()}::timestamptz
          where (select count(*) from held) = (select count(*) from want)
          returning id
        )
        select 1 / (select count(*) from made)::int as ok`);
      return true;
    } catch (err) {
      if (pgCode(err) === DIVISION_BY_ZERO) return false;
      throw err;
    }
  },

  async attachSession(checkoutId, sessionId) {
    await getDb().update(shopCheckouts).set({ stripeSessionId: sessionId }).where(eq(shopCheckouts.id, checkoutId));
  },

  release,

  async complete(eventId, checkoutId, order: OrderDetails) {
    const db = getDb();
    const [checkout] = await db.select().from(shopCheckouts).where(eq(shopCheckouts.id, checkoutId));
    if (!checkout) throw new Error(`no checkout ${checkoutId}`);
    if (checkout.status === 'completed') return null;
    const lines = checkout.lines as CheckoutLine[];

    // A hold that ran out may have let someone else buy the stock. The
    // payment still becomes an order, marked for the admin to sort out.
    let status: 'paid' | 'needs_attention' = 'paid';
    if (checkout.status === 'expired') {
      const now = await variantsFor(lines.map((l) => l.sku));
      if (lines.some((l) => (now.find((v) => v.sku === l.sku)?.available ?? 0) < l.quantity)) status = 'needs_attention';
    }

    const items = JSON.stringify(lines.map(({ sku, productId, name, option, priceCents, quantity }) => ({ sku, productId, name, option, priceCents, quantity })));
    try {
      // One transaction. Recording the event first means a repeat of it
      // fails on its key and the whole batch, stock included, is undone.
      const results = await db.batch([
        db.insert(schema.shopStripeEvents).values({ id: eventId, type: 'checkout.session.completed' }),
        db
          .insert(shopOrders)
          .values({ checkoutId, userId: checkout.userId, status, ...order })
          .returning({ number: shopOrders.number }),
        db.execute(sql`
          insert into ${schema.shopOrderItems} (order_id, sku, product_id, name, option, price_cents, quantity)
          select (select id from ${shopOrders} where stripe_session_id = ${order.stripeSessionId}),
                 i.sku, i."productId", i.name, i.option, i."priceCents", i.quantity
          from jsonb_to_recordset(${items}::jsonb) as i(sku text, "productId" text, name text, option text, "priceCents" int, quantity int)`),
        db.execute(sql`
          -- old: the status as this statement began (no FOR UPDATE, which
          -- would read the row after c changes it); c's update takes the lock.
          with old as (
            select status from ${shopCheckouts} where id = ${checkoutId}
          ), c as (
            update ${shopCheckouts} set status = 'completed'
            where id = ${checkoutId} and status in ('open', 'expired')
            returning lines
          ), l as (
            select x->>'sku' as sku, sum((x->>'quantity')::int) as q
            from c, jsonb_array_elements(c.lines) x group by 1
          )
          update ${shopVariants} v
          set stock_on_hand = greatest(0, v.stock_on_hand - l.q),
              held_quantity = case when (select status from old) = 'open' then greatest(0, v.held_quantity - l.q) else v.held_quantity end
          from l where v.sku = l.sku`),
        db.execute(sql`delete from ${schema.shopCarts} where user_id = ${checkout.userId}`),
        // The order's history starts here (KAN-52): paid, or paid but needing attention.
        db.execute(sql`
          insert into ${schema.shopOrderEvents} (order_id, actor, action)
          select id, 'stripe', ${status} from ${shopOrders} where stripe_session_id = ${order.stripeSessionId}`),
      ]);
      const [{ number }] = results[1] as { number: string | null }[];
      return {
        number: number ?? '',
        checkoutId,
        status,
        items: lines.map(({ name, option, priceCents, quantity }) => ({ name, option, priceCents, quantity })),
      };
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) return null; // this event, or this session, was already handled
      throw err;
    }
  },

  // KAN-53: Stripe sends the charge's running refunded total. It only ever
  // raises what's recorded (an older event arriving late changes nothing),
  // and a full refund makes the order refunded. One transaction with the
  // event's id, so the same event twice counts once.
  async refund(eventId, paymentIntent, refundedCents, full) {
    const db = getDb();
    try {
      const results = await db.batch([
        db.insert(schema.shopStripeEvents).values({ id: eventId, type: 'charge.refunded' }),
        db.execute(sql`
          with old as (
            select id, status, refunded_cents from ${shopOrders} where stripe_payment_intent = ${paymentIntent}
          ), u as (
            update ${shopOrders} o
            set refunded_cents = greatest(o.refunded_cents, ${refundedCents}::int),
                status = case when ${full}::boolean then 'refunded' else o.status end
            from old where o.id = old.id
            returning o.id, o.number, o.email, o.status, o.refunded_cents, old.refunded_cents as before, old.status as was
          ), mine as (
            -- A refund sent from the admin orders page (KAN-59) already has its
            -- history entry, with who and why: mark it confirmed instead of
            -- adding a second one.
            update ${schema.shopRefunds} r set confirmed = true
            where r.id = (
              select r2.id from ${schema.shopRefunds} r2, u
              where r2.order_id = u.id and r2.status in ('sending', 'sent') and not r2.confirmed
                and r2.amount_cents = u.refunded_cents - u.before
              order by r2.created_at limit 1)
            returning r.id
          ), e as (
            insert into ${schema.shopOrderEvents} (order_id, actor, action, detail)
            select id, 'stripe', case when ${full}::boolean then 'refunded' else 'partly_refunded' end,
                   jsonb_build_object('amountCents', refunded_cents - before, 'refundedCents', refunded_cents)
            from u where (refunded_cents > before or (${full}::boolean and was <> 'refunded'))
              and not exists (select 1 from mine)
          )
          select number, email, status, refunded_cents as "refundedCents", refunded_cents - before as "amountCents" from u`),
      ]);
      const [row] = rowsOf(results[1]) as { number: string; email: string; status: string; refundedCents: number; amountCents: number }[];
      return row ? { ...row, full } : null;
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) return null;
      throw err;
    }
  },

  // KAN-53: a dispute puts the order in "needs attention" for the store.
  async dispute(eventId, paymentIntent, detail) {
    const db = getDb();
    try {
      const results = await db.batch([
        db.insert(schema.shopStripeEvents).values({ id: eventId, type: 'charge.dispute.created' }),
        db.execute(sql`
          with u as (
            update ${shopOrders} set status = 'needs_attention'
            where stripe_payment_intent = ${paymentIntent}
            returning id, number
          ), e as (
            insert into ${schema.shopOrderEvents} (order_id, actor, action, detail)
            select id, 'stripe', 'disputed', ${JSON.stringify(detail)}::jsonb from u
          )
          select number from u`),
      ]);
      const [row] = rowsOf(results[1]) as { number: string }[];
      return row ? { number: row.number } : null;
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) return null;
      throw err;
    }
  },

  async orderForSession(sessionId) {
    const [row] = await getDb()
      .select({ number: shopOrders.number, totalCents: shopOrders.totalCents, email: shopOrders.email })
      .from(shopOrders)
      .where(eq(shopOrders.stripeSessionId, sessionId));
    return row ? { number: row.number ?? '', totalCents: row.totalCents, email: row.email } : null;
  },
};
