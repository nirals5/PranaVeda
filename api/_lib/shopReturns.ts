import { sql, type SQL } from 'drizzle-orm';
import { schema } from './db.js';

// What's owed for returned items (KAN-63), worked out from the order's items
// and its refunds rather than stored, so it can't drift. Shared by the admin
// orders list and detail (shopAdmin.ts), the refund checks (shopRefunds.ts)
// and My orders (shopMyOrders.ts).
//
//   returned value  = each item's returned quantity × its price
//   covered         = refunds with reason "returned" that are sent, on their
//                     way, or waiting for approval (an expired request no
//                     longer covers anything)
//   owed            = returned value − covered, but never more than is left
//                     to refund on the order, so a refund made in Stripe's
//                     dashboard (which has no reason) also settles it.
//
// Shipping can be refunded with the items once every item has come back:
// it's in the cap a "returned" refund is held to, not in what's shown owed.

const { shopOrderItems, shopRefunds } = schema;

// Days a refund request can wait for approval (REFUND_LIMITS.requestDays).
const REQUEST_DAYS = 7;

const returnedValue = (orderId: SQL) => sql`coalesce((select sum(ri.returned_quantity * ri.price_cents) from ${shopOrderItems} ri
  where ri.order_id = ${orderId}), 0)`;

const live = (alias: string) =>
  sql.raw(`(${alias}.status in ('sending', 'sent') or (${alias}.status = 'pending' and ${alias}.created_at >= now() - interval '${REQUEST_DAYS} days'))`);

const covered = (orderId: SQL, except: string | null = null) => sql`coalesce((select sum(rr.amount_cents) from ${shopRefunds} rr
  where rr.order_id = ${orderId} and rr.reason = 'returned' and ${live('rr')}
    ${except ? sql`and rr.id <> ${except}` : sql``}), 0)`;

const allBack = (orderId: SQL) => sql`not exists (select 1 from ${shopOrderItems} ai where ai.order_id = ${orderId} and ai.returned_quantity < ai.quantity)`;

// Sent from here but not yet confirmed by Stripe's webhook.
const unconfirmed = (orderId: SQL) => sql`coalesce((select sum(ur.amount_cents) from ${shopRefunds} ur
  where ur.order_id = ${orderId} and (ur.status = 'sending' or (ur.status = 'sent' and not ur.confirmed))), 0)`;

// The most a "returned" refund can still be, shipping included once
// everything is back. `except` leaves out a request being approved.
// `orders` is the alias of shop_orders in the surrounding query.
export const returnCapSql = (orders: string, except: string | null = null) => {
  const id = sql.raw(`${orders}.id`);
  return sql`(${returnedValue(id)} + case when ${allBack(id)} then ${sql.raw(`${orders}.shipping_cents`)} else 0 end - ${covered(id, except)})`;
};

// What's shown as owed for returned items, never below 0.
export const returnOwedSql = (orders: string) => {
  const id = sql.raw(`${orders}.id`);
  const left = sql`(${sql.raw(`${orders}.total_cents - ${orders}.refunded_cents`)} - ${unconfirmed(id)})`;
  return sql`greatest(0, least(${returnedValue(id)} - ${covered(id)}, ${left}))`;
};

// "Returned" refunds waiting for the other refund admin.
export const returnPendingSql = (orders: string) => sql`coalesce((select sum(pr.amount_cents) from ${shopRefunds} pr
  where pr.order_id = ${sql.raw(`${orders}.id`)} and pr.reason = 'returned' and ${live('pr')} and pr.status = 'pending'), 0)`;
