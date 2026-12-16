import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, BadgeDollarSign, PackageCheck, Printer, Search, Undo2 } from 'lucide-react';
import type { LowStockRow, OrderDetail, OrderSummary } from '../../api/_lib/shopAdmin';
import type { RefundLimits, RefundRow, WeekRefund } from '../../api/_lib/shopRefunds';
import type { Reservation } from '../../api/_lib/shopReserve';
import { CARRIERS, trackingUrl } from '../../api/_lib/shopShipping';
import { fetchWithSession } from '../lib/auth';
import type { Auth } from '../hooks/useAuth';
import { formatPrice } from './ShopView';
import Logo from './Logo';
import PranaBackground from './PranaBackground';

// /admin/orders (KAN-52): the shop's orders for admins (SHOP_ADMIN_EMAILS).
// Orders by status, search, an order's details, Mark shipped, a packing slip
// to print, and low stock.

const TABS: { status: string; label: string }[] = [
  { status: '', label: 'All' },
  { status: 'paid', label: 'To ship' },
  { status: 'needs_attention', label: 'Needs attention' },
  { status: 'to_refund', label: 'Returns to refund' }, // KAN-63: returned items not yet refunded
  { status: 'shipped', label: 'Shipped' },
  { status: 'refunded', label: 'Refunded' },
  { status: 'reservations', label: 'Reservations' }, // KAN-68: Christmas reservations, not orders
];
const RESERVATIONS = 'reservations';
const RESERVATION_LABEL: Record<string, string> = { open: 'Open', done: 'Done', cancelled: 'Cancelled' };
const STATUS_LABEL: Record<string, string> = { paid: 'To ship', needs_attention: 'Needs attention', shipped: 'Shipped', refunded: 'Refunded' };
const ACTION_LABEL: Record<string, string> = {
  paid: 'Paid',
  needs_attention: 'Paid, but the stock was gone',
  shipped: 'Shipped',
  refunded: 'Refunded',
  partly_refunded: 'Partly refunded',
  disputed: 'Disputed',
  returned: 'Return received',
  refund_sent: 'Refund sent',
  refund_requested: 'Refund requested',
};

// KAN-64: a returned-items refund's note is just the items; notes written
// before then started "Returned: ", which the reason already says.
export const refundNoteText = (reason: string | undefined, note: string | undefined) =>
  reason === 'returned' ? (note ?? '').replace(/^Returned:\s*/i, '') : (note ?? '');

// The detail that goes with a history entry, in brackets after its label.
function historyDetail(action: string, detail: unknown): string {
  const d = (detail ?? {}) as { amountCents?: number; reason?: string; note?: string; approvedBy?: string | null; items?: { quantity: number; resellable: boolean }[] };
  if ((action === 'refund_sent' || action === 'refund_requested') && typeof d.amountCents === 'number')
    return ` (${formatPrice(d.amountCents)}, ${d.reason}: ${refundNoteText(d.reason, d.note)}${d.approvedBy ? `; approved by ${d.approvedBy}` : ''})`;
  if ((action === 'refunded' || action === 'partly_refunded') && typeof d.amountCents === 'number') return ` (${formatPrice(d.amountCents)})`;
  if (action === 'disputed' && d.reason) return ` (${d.reason.replace(/_/g, ' ')})`;
  if (action === 'returned' && Array.isArray(d.items)) {
    const back = d.items.filter((i) => i.resellable).reduce((n, i) => n + i.quantity, 0);
    const damaged = d.items.filter((i) => !i.resellable).reduce((n, i) => n + i.quantity, 0);
    return ` (${[back && `${back} back in stock`, damaged && `${damaged} damaged`].filter(Boolean).join(', ')})`;
  }
  return '';
}
const itemLabel = (i: { name: string; option: string | null }) => (i.option ? `${i.name} (${i.option})` : i.name);

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const addressLines = (a: Record<string, unknown> | null) =>
  a ? [a.line1, a.line2, [a.city, a.state, a.postal_code].filter(Boolean).join(' '), a.country].filter((x): x is string => typeof x === 'string' && !!x) : [];

const get = (url: string) => fetchWithSession(url, { method: 'GET' }).then(({ response }) => response);

// KAN-60: the app's look (App.tsx header, ProfileView panels and buttons).
const PANEL = 'bg-white/50 border border-white/30 rounded-[24px] shadow-[0_10px_30px_rgba(0,0,0,0.02)] backdrop-blur-md';
const HEADING = 'text-[11px] font-mono tracking-widest font-bold text-stone-500 uppercase';
const BTN = 'inline-flex items-center justify-center gap-1.5 py-2.5 px-5 rounded-full text-[11px] font-mono uppercase tracking-wider font-bold transition-all cursor-pointer';
const BTN_PRIMARY = `${BTN} bg-[#8A79A5] hover:bg-[#72618F] text-white disabled:bg-stone-300 disabled:cursor-not-allowed`;
const BTN_SECONDARY = `${BTN} text-stone-600 hover:text-stone-900 bg-white/60 hover:bg-white/90 border border-white/80`;
const BTN_DANGER = `${BTN} bg-[#9A4A4A] hover:bg-[#843C3C] text-white disabled:bg-stone-300 disabled:cursor-not-allowed`;
const BTN_QUIET = `${BTN} px-4 text-stone-500 hover:text-stone-900`;
const FIELD = 'rounded-xl border border-white/80 bg-white/70 px-3 py-2 text-[14px] font-sans text-stone-800 shadow-[0_4px_14px_rgba(0,0,0,0.03)]';

interface Props {
  auth: Pick<Auth, 'status' | 'user'>;
  signIn: React.ReactNode;
  print?: () => void; // tests replace the browser's print
}

function StatusPill({ status }: { status: string }) {
  const tone = status === 'needs_attention' ? 'bg-[#FBEDE9] text-[#7E4F41]' : status === 'paid' ? 'bg-[#E8E1F2] text-[#71608E]' : 'bg-stone-100 text-stone-500';
  return <span className={`inline-block py-0.5 px-2 rounded-full text-[10.5px] font-mono uppercase tracking-wider font-bold ${tone}`}>{STATUS_LABEL[status] ?? status}</span>;
}

// Refunds from this page (KAN-59). The server enforces every rule; the page
// says what will happen before anything is sent.
export interface RefundsInfo {
  enabled: boolean; // off with SHOP_REFUNDS=off, or without a refund key
  canRefund: boolean; // on SHOP_REFUND_ADMINS
  you: string;
  limits: RefundLimits;
  todayCents: number;
  pending: RefundRow[];
  week: WeekRefund[];
}

const REFUND_REASON_LABEL: Record<string, string> = {
  returned: 'Returned items',
  damaged: 'Damaged or wrong item',
  cancelled: 'Cancelled order',
  goodwill: 'Goodwill',
};

const refundProblem = (error: string | undefined, message: string | undefined, limits: RefundLimits): string =>
  ({
    over_remaining: "That's more than is left to refund. Reload the order to see refunds made since.",
    over_cap: `Over ${formatPrice(limits.maxCents)}: make this refund in Stripe’s dashboard.`,
    over_daily: `That would go over today's ${formatPrice(limits.dailyCents)} limit for refunds from this page. Make it in Stripe’s dashboard, or wait until tomorrow.`,
    too_old: `This order is more than ${limits.orderAgeDays} days old: refund it in Stripe’s dashboard.`,
    no_return: 'Record the returned items with Process return first.',
    over_returned: "That's more than is owed for the returned items. Reload the order to see refunds made since.",
    no_payment: 'This order has no Stripe payment to refund.',
    stripe_refused: `Stripe refused the refund${message ? `: ${message}` : '.'}`,
    try_again: "Stripe didn't confirm the refund. Press the button again: it won't be refunded twice.",
    refunds_off: 'Refunds from this page are turned off. Use Stripe’s dashboard.',
    refunds_unavailable: 'Refunds from this page aren’t set up. Use Stripe’s dashboard.',
    not_refund_admin: 'Your account can’t make refunds.',
    rate_limited: 'Too many refunds in a row. Wait a minute and try again.',
    own_request: 'You asked for this refund, so the other refund admin needs to approve it.',
    expired: 'This request is too old to approve. Ask for the refund again.',
    not_pending: 'This request was already approved.',
  })[error ?? ''] ?? "Couldn't refund just now. Try again.";

const newRefundId = () => crypto.randomUUID();

function OrderPanel({
  order,
  onChanged,
  onPrint,
  refunds,
  signIn,
  onRefunded,
}: {
  order: OrderDetail;
  onChanged: (o: OrderDetail) => void;
  onPrint: () => void;
  refunds: RefundsInfo | null;
  signIn: React.ReactNode;
  onRefunded: () => void;
}) {
  const [carrier, setCarrier] = useState('');
  const [tracking, setTracking] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const canShip = order.status === 'paid' || order.status === 'needs_attention';
  // Return received (KAN-53): edited in place on the item rows.
  const [returning, setReturning] = useState(false);
  const [back, setBack] = useState<Record<string, { quantity: number; resellable: boolean }>>({});
  const out = (i: OrderDetail['items'][number]) => i.quantity - i.returnedQuantity;
  const canReturn = order.items.some((i) => out(i) > 0);
  const returnLines = order.items
    .filter((i) => (back[i.sku]?.quantity ?? 0) > 0)
    .map((i) => ({ sku: i.sku, quantity: back[i.sku].quantity, resellable: back[i.sku].resellable }));
  // KAN-63: the refund that goes with this return. Shipping can be added once
  // every item is back (unticked until the returns policy, KAN-55, says).
  const [refundShipping, setRefundShipping] = useState(false);
  const allBackAfter = order.items.every((i) => i.returnedQuantity + (back[i.sku]?.quantity ?? 0) >= i.quantity);
  const offerShipping = allBackAfter && order.shippingCents > 0;
  const withShipping = offerShipping && refundShipping;
  const returnItemsCents = order.items.reduce((n, i) => n + i.priceCents * (back[i.sku]?.quantity ?? 0), 0);

  // Refund (KAN-59): an inline form, then a confirm step. The id stays the
  // same for this refund, so pressing again after a timeout can't refund twice.
  const [refunding, setRefunding] = useState<{ id: string; amount: string; reason: string; note: string; reviewing: boolean } | null>(null);
  const [refundNotice, setRefundNotice] = useState<string | null>(null);
  const [needSignIn, setNeedSignIn] = useState(false);
  const remainingCents = Math.max(0, order.totalCents - order.refundedCents);
  // KAN-64: this order's requests waiting for approval, with Approve here too.
  const waiting = refunds?.pending.filter((r) => r.number === order.number) ?? [];
  const approval = useApprove(refunds?.limits, onRefunded);
  const returnRefundCents = Math.min(returnItemsCents + (withShipping ? order.shippingCents : 0), remainingCents);
  // What's owed for items returned earlier, from the server, so it's offered
  // after a reload or to the other admin too.
  const owedCents = Math.min(order.returnOwedCents, remainingCents);
  const returnedNote = order.items
    .filter((i) => i.returnedQuantity > 0)
    .map((i) => `${itemLabel(i)} × ${i.returnedQuantity}`)
    .join(', ');
  const canRefund = !!refunds?.enabled && !!refunds.canRefund && remainingCents > 0;
  const limits = refunds?.limits;
  const openRefund = (cents = remainingCents, reason = '', note = '', reviewing = false) => {
    setRefundNotice(null);
    setNeedSignIn(false);
    setProblem(null);
    setRefunding({ id: newRefundId(), amount: (cents / 100).toFixed(2), reason, note, reviewing });
  };
  const refundCents = refunding && /^\d+(\.\d{1,2})?$/.test(refunding.amount.trim()) ? Math.round(parseFloat(refunding.amount) * 100) : 0;
  const amountProblem =
    !refunding || !limits
      ? null
      : refundCents <= 0
        ? 'Enter an amount, such as 20 or 19.50.'
        : refundCents > remainingCents
          ? `That's more than is left to refund (${formatPrice(remainingCents)}).`
          : refundCents > limits.maxCents
            ? `Over ${formatPrice(limits.maxCents)}: make this refund in Stripe’s dashboard.`
            : null;
  const needsApproval = !!limits && refundCents > limits.directMaxCents;

  const submitRefund = async () => {
    if (!refunding || !limits) return;
    setBusy(true);
    setProblem(null);
    const { response } = await fetchWithSession(`/api/shop/admin/orders/${order.number}/refunds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: refunding.id, amountCents: refundCents, reason: refunding.reason, note: refunding.note.trim() }),
    });
    const body = (await response.json().catch(() => ({}))) as { status?: string; error?: string; message?: string };
    setBusy(false);
    if (response.ok && (body.status === 'sent' || body.status === 'requested')) {
      setRefunding(null);
      setNeedSignIn(false);
      setRefundNotice(
        body.status === 'sent'
          ? `Refund of ${formatPrice(refundCents)} sent. Stripe confirms it in a moment, then the order's refunded total updates.`
          : `Request for ${formatPrice(refundCents)} saved, waiting for the other refund admin to approve it.`
      );
      onRefunded();
    } else if (body.error === 'sign_in_again') setNeedSignIn(true);
    else setProblem(refundProblem(body.error, body.message, limits));
  };

  // Records the return; with a refund, goes straight to the refund's confirm
  // step. If the refund isn't made, the order waits under Returns to refund.
  const saveReturn = async (andRefund: boolean) => {
    setBusy(true);
    setProblem(null);
    const { response } = await fetchWithSession(`/api/shop/admin/orders/${order.number}/return`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: returnLines }),
    });
    const body = (await response.json().catch(() => ({}))) as { order?: OrderDetail; error?: string };
    setBusy(false);
    if (response.ok && body.order) {
      const returned = order.items.filter((i) => (back[i.sku]?.quantity ?? 0) > 0);
      const note = `${returned.map((i) => `${itemLabel(i)} × ${back[i.sku].quantity}`).join(', ')}${withShipping ? ', with shipping' : ''}`;
      if (andRefund && returnRefundCents > 0) openRefund(returnRefundCents, 'returned', note, true);
      setReturning(false);
      setBack({});
      setRefundShipping(false);
      onChanged(body.order);
    } else setProblem(body.error === 'too_many' ? "That's more than is still out. Reload the order and try again." : "Couldn't record the return. Try again.");
  };

  const ship = async () => {
    setBusy(true);
    setProblem(null);
    const { response } = await fetchWithSession(`/api/shop/admin/orders/${order.number}/ship`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ carrier, tracking: tracking.trim() }),
    });
    const body = (await response.json().catch(() => ({}))) as { order?: OrderDetail; error?: string };
    setBusy(false);
    if (response.ok && body.order) onChanged(body.order);
    else setProblem(body.error === 'already_shipped' ? 'This order was already marked shipped.' : body.error === 'refunded' ? 'This order was refunded.' : "Couldn't mark it shipped. Check the tracking number and try again.");
  };

  const link = order.carrier && order.trackingNumber ? trackingUrl(order.carrier, order.trackingNumber) : null;
  // Orders placed before history was recorded have no "paid" entry; the
  // order's own time stands in for it.
  const history = order.history.some((h) => h.action === 'paid' || h.action === 'needs_attention')
    ? order.history
    : [{ at: order.createdAt, actor: 'stripe', action: 'paid', detail: null }, ...order.history];
  const field = `w-full ${FIELD}`;

  return (
    <section aria-label={`Order ${order.number}`} className="border-t border-stone-200/50 bg-white/30 px-5 sm:px-6 py-5 space-y-5 print:hidden">
      <div className="grid sm:grid-cols-2 gap-5">
        <div className="space-y-1.5">
          <h3 className={HEADING}>Items</h3>
          <ul className="space-y-1">
            {order.items.map((i) => (
              <li key={i.sku} className="space-y-1.5">
                <div className="flex justify-between gap-3 text-[14px] font-sans text-stone-700">
                  <span>
                    <span>{i.name}</span>
                    {i.option && <span className="text-stone-500"> · {i.option}</span>} <span className="text-stone-500">× {i.quantity}</span>
                    {i.returnedQuantity > 0 && <span className="text-[#7E4F41]"> · {i.returnedQuantity} returned</span>}
                  </span>
                  <span>{formatPrice(i.priceCents * i.quantity)}</span>
                </div>
                {returning && out(i) > 0 && (
                  <div className="flex flex-wrap items-center gap-3 pl-3 text-[13px] font-sans text-stone-600">
                    <label className="flex items-center gap-1.5">
                      Came back
                      <input
                        type="number"
                        aria-label={`${itemLabel(i)} returned`}
                        min={0}
                        max={out(i)}
                        value={back[i.sku]?.quantity ?? 0}
                        onChange={(e) => {
                          const quantity = Math.max(0, Math.min(out(i), Math.floor(Number(e.target.value) || 0)));
                          setBack((b) => ({ ...b, [i.sku]: { resellable: b[i.sku]?.resellable ?? true, quantity } }));
                        }}
                        className={`w-16 ${FIELD} px-2 py-1`}
                      />
                      <span className="text-stone-400">of {out(i)}</span>
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        aria-label={`${itemLabel(i)} back in stock`}
                        checked={back[i.sku]?.resellable ?? true}
                        onChange={(e) => setBack((b) => ({ ...b, [i.sku]: { quantity: b[i.sku]?.quantity ?? 0, resellable: e.target.checked } }))}
                        className="accent-[#8A79A5]"
                      />
                      Back in stock (untick if damaged)
                    </label>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="text-[13px] font-sans text-stone-500 pt-1">
            Subtotal {formatPrice(order.subtotalCents)} · Shipping {formatPrice(order.shippingCents)} · Tax {formatPrice(order.taxCents)} ·{' '}
            <span className="font-semibold text-stone-700">Total {formatPrice(order.totalCents)}</span>
            {order.refundedCents > 0 && (
              <>
                {' · '}
                <span className="font-semibold text-[#7E4F41]">Refunded {formatPrice(order.refundedCents)}</span>
              </>
            )}
          </p>
        </div>
        <div className="space-y-1.5">
          <h3 className={HEADING}>Ship to</h3>
          <p className="text-[14px] font-sans text-stone-700 whitespace-pre-line">{[order.shippingName, ...addressLines(order.shippingAddress)].filter(Boolean).join('\n')}</p>
          <p className="text-[13px] font-sans text-stone-500">{order.email}</p>
        </div>
      </div>

      <div className="space-y-1.5">
        <h3 className={HEADING}>History</h3>
        <ul className="space-y-0.5">
          {history.map((h, i) => (
            <li key={i} className="text-[13px] font-sans text-stone-600">
              {when(h.at)}: {ACTION_LABEL[h.action] ?? h.action}
              {historyDetail(h.action, h.detail)} {h.actor === 'stripe' ? 'by Stripe' : `by ${h.actor}`}
            </li>
          ))}
        </ul>
      </div>

      {order.carrier && order.trackingNumber && (
        <p className="text-[14px] font-sans text-stone-700">
          Shipped with {order.carrier}:{' '}
          {link ? (
            <a href={link} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 text-[#71608E] hover:text-[#2D3436]">
              {order.trackingNumber}
            </a>
          ) : (
            order.trackingNumber
          )}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        {canShip && (
          <>
            <label className="space-y-1">
              <span className="block text-[12px] font-sans text-stone-500">Carrier</span>
              <select aria-label="Carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)} className={field}>
                <option value="">Choose…</option>
                {CARRIERS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 flex-1 min-w-[180px]">
              <span className="block text-[12px] font-sans text-stone-500">Tracking number</span>
              <input aria-label="Tracking number" value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={64} className={field} />
            </label>
            <button
              onClick={ship}
              disabled={!carrier || !tracking.trim() || busy}
              className={BTN_PRIMARY}
            >
              <PackageCheck className="w-4 h-4" aria-hidden="true" />
              Mark shipped
            </button>
          </>
        )}
        {returning ? (
          <div className="w-full space-y-3">
            {canRefund && returnLines.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 text-[14px] font-sans text-stone-700">
                <span>{withShipping ? `Refund ${formatPrice(returnRefundCents)} for the items and shipping` : `Refund ${formatPrice(returnRefundCents)} for the items`}</span>
                {offerShipping && (
                  <label className="flex items-center gap-1.5 text-[13px] text-stone-600">
                    <input
                      type="checkbox"
                      aria-label="Refund shipping too"
                      checked={refundShipping}
                      onChange={(e) => setRefundShipping(e.target.checked)}
                      className="accent-[#8A79A5]"
                    />
                    Refund shipping too ({formatPrice(order.shippingCents)})
                  </label>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              {canRefund && (
                <button onClick={() => saveReturn(true)} disabled={returnLines.length === 0 || returnRefundCents === 0 || busy} className={BTN_PRIMARY}>
                  <BadgeDollarSign className="w-4 h-4" aria-hidden="true" />
                  Record return and refund
                </button>
              )}
              <button onClick={() => saveReturn(false)} disabled={returnLines.length === 0 || busy} className={canRefund ? BTN_SECONDARY : BTN_PRIMARY}>
                <Undo2 className="w-4 h-4" aria-hidden="true" />
                Record return only
              </button>
              <button
                onClick={() => {
                  setReturning(false);
                  setBack({});
                  setRefundShipping(false);
                }}
                className={BTN_QUIET}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          canReturn &&
          !refunding && (
            <button
              onClick={() => setReturning(true)}
              className={BTN_SECONDARY}
            >
              <Undo2 className="w-4 h-4" aria-hidden="true" />
              Process return
            </button>
          )
        )}
        {canRefund && !refunding && !returning && owedCents > 0 && (
          <button onClick={() => openRefund(owedCents, 'returned', returnedNote)} className={BTN_PRIMARY}>
            <BadgeDollarSign className="w-4 h-4" aria-hidden="true" />
            Refund {formatPrice(owedCents)} for returned items
          </button>
        )}
        {canRefund && !refunding && !returning && (
          <button
            onClick={() => openRefund()}
            className={BTN_SECONDARY}
          >
            <BadgeDollarSign className="w-4 h-4" aria-hidden="true" />
            Refund
          </button>
        )}
        <button onClick={onPrint} className={BTN_SECONDARY}>
          <Printer className="w-4 h-4" aria-hidden="true" />
          Print packing slip
        </button>
      </div>
      {waiting.map((r) => (
        <div key={r.id} aria-label={`Refund request ${formatPrice(r.amountCents)}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px] font-sans text-stone-700">
          <span>
            <span className="font-semibold">Waiting for approval: {formatPrice(r.amountCents)}</span> · {REFUND_REASON_LABEL[r.reason] ?? r.reason}: {refundNoteText(r.reason, r.note)}
          </span>
          {refunds?.canRefund && refunds.enabled && r.requestedBy !== refunds.you ? (
            <>
              <span className="text-stone-500">Asked for by {r.requestedBy}</span>
              <button onClick={() => approval.approve(r)} disabled={approval.busy === r.id} className={`${BTN_DANGER} py-2 px-4`}>
                Approve {formatPrice(r.amountCents)}
              </button>
            </>
          ) : (
            <span className="text-stone-500">
              {r.requestedBy === refunds?.you ? 'You asked for this; waiting for the other refund admin to approve it.' : `Asked for by ${r.requestedBy}; waiting for a refund admin to approve it.`}
            </span>
          )}
        </div>
      ))}
      {approval.needSignIn && refunds && (
        <div className="space-y-2">
          <p className="text-[13.5px] font-sans text-[#7E4F41]">For safety, approving needs a sign-in from the last {refunds.limits.signInMinutes} minutes. Sign in again, then approve again.</p>
          {signIn}
        </div>
      )}
      {approval.problem && (
        <p role="alert" className="text-[13.5px] font-sans font-semibold text-[#7E4F41]">
          {approval.problem}
        </p>
      )}
      {waiting.length === 0 && order.returnPendingCents > 0 && (
        <p className="text-[13.5px] font-sans text-stone-700">
          A refund of {formatPrice(order.returnPendingCents)} for returned items is waiting for the other refund admin’s approval.
        </p>
      )}
      {refunding && limits && (
        <div className="rounded-[20px] border border-white/80 bg-white/60 backdrop-blur-lg p-4 space-y-3 shadow-[0_10px_30px_rgba(138,121,165,0.10)]">
          {!refunding.reviewing ? (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <label className="space-y-1">
                  <span className="block text-[12px] font-sans text-stone-500">Amount ($)</span>
                  <input
                    aria-label="Refund amount"
                    inputMode="decimal"
                    value={refunding.amount}
                    onChange={(e) => setRefunding({ ...refunding, amount: e.target.value })}
                    className={`w-28 ${FIELD}`}
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[12px] font-sans text-stone-500">Reason</span>
                  <select
                    aria-label="Reason"
                    value={refunding.reason}
                    onChange={(e) => setRefunding({ ...refunding, reason: e.target.value })}
                    className={FIELD}
                  >
                    <option value="">Choose…</option>
                    {Object.entries(REFUND_REASON_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 flex-1 min-w-[200px]">
                  <span className="block text-[12px] font-sans text-stone-500">Note</span>
                  <input
                    aria-label="Note"
                    maxLength={300}
                    value={refunding.note}
                    onChange={(e) => setRefunding({ ...refunding, note: e.target.value })}
                    className={`w-full ${FIELD}`}
                  />
                </label>
              </div>
              <p className="text-[12.5px] font-sans text-stone-500">
                {formatPrice(remainingCents)} left to refund. Up to {formatPrice(limits.directMaxCents)} is sent straight away; up to {formatPrice(limits.maxCents)} needs the other refund admin’s approval.
              </p>
              {amountProblem && <p className="text-[13px] font-sans text-[#7E4F41]">{amountProblem}</p>}
              <div className="flex gap-2">
                <button
                  onClick={() => setRefunding({ ...refunding, reviewing: true })}
                  disabled={!!amountProblem || !refunding.reason || !refunding.note.trim()}
                  className={BTN_PRIMARY}
                >
                  Review refund
                </button>
                <button onClick={() => setRefunding(null)} className={BTN_QUIET}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-[14px] font-sans text-stone-700">
                Refund {formatPrice(refundCents)} to {order.email}, for {REFUND_REASON_LABEL[refunding.reason]?.toLowerCase()}: {refunding.note.trim()}. Already refunded:{' '}
                {formatPrice(order.refundedCents)}. Refunds can’t be undone.
                {needsApproval && ` Over ${formatPrice(limits.directMaxCents)}, so the other refund admin approves it before it’s sent.`}
              </p>
              {needSignIn && (
                <div className="space-y-2">
                  <p className="text-[13.5px] font-sans text-[#7E4F41]">
                    For safety, refunds need a sign-in from the last {limits.signInMinutes} minutes. Sign in again, then press the button again.
                  </p>
                  {signIn}
                </div>
              )}
              <div className="flex gap-2">
                <button
                  onClick={submitRefund}
                  disabled={busy}
                  className={BTN_DANGER}
                >
                  {needsApproval ? `Request approval for ${formatPrice(refundCents)}` : `Refund ${formatPrice(refundCents)}`}
                </button>
                <button onClick={() => setRefunding({ ...refunding, reviewing: false })} className={BTN_QUIET}>
                  Back
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {refundNotice && (
        <p role="status" className="text-[13.5px] font-sans text-stone-700">
          {refundNotice}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-[13.5px] font-sans font-semibold text-[#7E4F41]">
          {problem}
        </p>
      )}
    </section>
  );
}

// Refunds across the shop (KAN-59): today's total, requests waiting for the
// other admin, and the last 7 days' refunds, flagging any with no return.
// Approving a refund another admin asked for, from the Refunds panel or the
// order itself (KAN-64).
function useApprove(limits: RefundLimits | undefined, onDone: () => void) {
  const [problem, setProblem] = useState<string | null>(null);
  const [needSignIn, setNeedSignIn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const approve = async (r: RefundRow) => {
    setBusy(r.id);
    setProblem(null);
    const { response } = await fetchWithSession(`/api/shop/admin/refunds/${r.id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    setBusy(null);
    if (response.ok) {
      setNeedSignIn(false);
      onDone();
    } else if (body.error === 'sign_in_again') setNeedSignIn(true);
    else setProblem(limits ? refundProblem(body.error, body.message, limits) : "Couldn't approve just now. Try again.");
  };
  return { approve, busy, problem, needSignIn };
}

function RefundsPanel({ info, signIn, onChanged }: { info: RefundsInfo; signIn: React.ReactNode; onChanged: () => void }) {
  const { approve, busy, problem, needSignIn } = useApprove(info.limits, onChanged);
  const by = (who: string) => (who === 'stripe' ? 'in Stripe’s dashboard' : `by ${who}`);
  return (
    <section aria-label="Refunds" className={`${PANEL} px-5 sm:px-6 py-5 space-y-3`}>
      <h2 className={`flex items-center gap-1.5 ${HEADING}`}>
        <BadgeDollarSign className="w-3.5 h-3.5 text-[#8A79A5]" aria-hidden="true" /> Refunds
      </h2>
      <p className="text-[13.5px] font-sans text-stone-600">
        {formatPrice(info.todayCents)} of {formatPrice(info.limits.dailyCents)} refunded today from this page.
        {!info.enabled && ' Refunds from this page are off right now: use Stripe’s dashboard.'}
      </p>
      {info.pending.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-[12px] font-sans font-semibold text-stone-500">Waiting for approval</h3>
          <ul className="space-y-1.5">
            {info.pending.map((r) => (
              <li key={r.id} aria-label={`${r.number} ${formatPrice(r.amountCents)} requested by ${r.requestedBy}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] font-sans text-stone-700">
                <span className="font-mono font-bold">{r.number}</span>
                <span className="font-semibold">{formatPrice(r.amountCents)}</span>
                <span className="text-stone-500">
                  {REFUND_REASON_LABEL[r.reason] ?? r.reason}: {refundNoteText(r.reason, r.note)} · asked by {r.requestedBy}
                </span>
                {info.canRefund && info.enabled && r.requestedBy !== info.you ? (
                  <button
                    onClick={() => approve(r)}
                    disabled={busy === r.id}
                    className={`ml-auto ${BTN_DANGER} py-2 px-4`}
                  >
                    Approve
                  </button>
                ) : (
                  <span className="ml-auto text-[12.5px] text-stone-400">{r.requestedBy === info.you ? 'Waiting for the other refund admin' : 'Waiting for a refund admin'}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {needSignIn && (
        <div className="space-y-2">
          <p className="text-[13.5px] font-sans text-[#7E4F41]">For safety, approving needs a sign-in from the last {info.limits.signInMinutes} minutes. Sign in again, then approve again.</p>
          {signIn}
        </div>
      )}
      {problem && (
        <p role="alert" className="text-[13.5px] font-sans font-semibold text-[#7E4F41]">
          {problem}
        </p>
      )}
      <div className="space-y-1.5">
        <h3 className="text-[12px] font-sans font-semibold text-stone-500">Last 7 days</h3>
        {info.week.length === 0 ? (
          <p className="text-[13.5px] font-sans text-stone-500">No refunds.</p>
        ) : (
          <ul className="space-y-1">
            {info.week.map((w, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-3 text-[13.5px] font-sans text-stone-700">
                <span className="font-mono font-bold">{w.number}</span>
                <span className="font-semibold">{formatPrice(w.amountCents)}</span>
                <span className="text-stone-500">
                  {when(w.at)}, {by(w.by)}
                  {w.reason ? ` · ${REFUND_REASON_LABEL[w.reason] ?? w.reason}` : ''}
                </span>
                {!w.hasReturn && <span className="text-[12px] font-mono uppercase tracking-wider font-bold text-[#7E4F41]">No return recorded</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// What goes in the box: no prices.
// KAN-68: Christmas reservations. Each is a shopper's stated intent to buy;
// the store emails them to arrange payment and delivery, then marks it Done.
// Cancel puts the stock back, so it asks first.
function ReservationRow({ r, onChanged }: { r: Reservation; onChanged: (r: Reservation) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (action: 'done' | 'cancel') => {
    setBusy(true);
    setProblem(null);
    try {
      const { response } = await fetchWithSession(`/api/shop/admin/reservations/${r.number}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const body = (await response.json().catch(() => ({}))) as { reservation?: Reservation; error?: string };
      if (response.ok && body.reservation) onChanged(body.reservation);
      else setProblem(body.error === 'not_open' ? 'It was already marked done or cancelled. Reload to see it.' : 'That didn’t work just now. Please try again.');
    } catch {
      setProblem('That didn’t work just now. Please try again.');
    }
    setBusy(false);
    setConfirming(false);
  };
  const subject = encodeURIComponent(`Your PranaVeda reservation ${r.number}`);
  const button = 'py-1.5 px-4 rounded-full text-[12.5px] font-sans font-semibold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  return (
    <li aria-label={`${r.number}, ${r.productName}`} className="px-5 sm:px-6 py-4 space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="font-mono text-[13px] font-bold text-[#2D3436] w-20">{r.number}</span>
        <span className="text-[13px] font-sans text-stone-500 w-40">{when(r.createdAt)}</span>
        <span className="flex-1 min-w-[160px] text-[14px] font-sans text-stone-700">
          {r.productName}
          {r.option ? ` · ${r.option}` : ''} × {r.quantity}
        </span>
        <span className="text-[14px] font-sans font-semibold text-[#2D3436]">{formatPrice(r.priceCents * r.quantity)}</span>
        <StatusPill status={RESERVATION_LABEL[r.status] ?? r.status} />
      </div>
      <p className="text-[13.5px] font-sans text-stone-600">
        {r.name} ·{' '}
        <a href={`mailto:${r.email}?subject=${subject}`} className="underline underline-offset-2 hover:text-[#71608E]">
          {r.email}
        </a>
        {r.handledBy ? <span className="text-stone-400"> · by {r.handledBy}</span> : null}
      </p>
      {r.note && <p className="text-[13.5px] font-sans text-stone-600 italic">“{r.note}”</p>}
      {r.status === 'open' &&
        (confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.5px] font-sans text-[#7E4F41]">Cancelling {r.number} puts {r.quantity} back in stock. Cancel it?</span>
            <button onClick={() => act('cancel')} disabled={busy} className={`${button} bg-[#7E4F41] border-[#7E4F41] text-white`}>
              Yes, cancel it
            </button>
            <button onClick={() => setConfirming(false)} disabled={busy} className={`${button} bg-white/70 border-stone-200 text-stone-700`}>
              Keep it
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => act('done')} disabled={busy} className={`${button} bg-[#71608E] border-[#71608E] text-white hover:bg-[#8A79A5]`}>
              Done
            </button>
            <button onClick={() => setConfirming(true)} disabled={busy} className={`${button} bg-white/70 border-stone-200 text-stone-700 hover:border-[#7E4F41]`}>
              Cancel
            </button>
          </div>
        ))}
      {problem && (
        <p role="alert" className="text-[13px] font-sans font-semibold text-[#7E4F41]">
          {problem}
        </p>
      )}
    </li>
  );
}

function ReservationsPanel() {
  const [list, setList] = useState<Reservation[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    get('/api/shop/admin/reservations')
      .then(async (res) => {
        if (!res.ok) return setFailed(true);
        setList(((await res.json()) as { reservations: Reservation[] }).reservations);
      })
      .catch(() => setFailed(true));
  }, []);
  return (
    <section aria-label="Reservations" className="space-y-3">
      <p className="text-[13.5px] font-sans text-stone-600">
        Christmas reservations: each shopper said they intend to buy at the price shown, and the stock is held for them. Email them to arrange payment and delivery, then mark it Done. Done and cancelled reservations are deleted after 30 days.
      </p>
      {failed && <p className="text-[14px] font-sans text-stone-500">The reservations couldn't be loaded just now.</p>}
      {list && list.length === 0 && <p className="text-[14px] font-sans text-stone-500">No reservations yet.</p>}
      {list && list.length > 0 && (
        <ul className={`${PANEL} overflow-hidden divide-y divide-stone-200/50`}>
          {list.map((r) => (
            <ReservationRow key={r.number} r={r} onChanged={(next) => setList((cur) => cur && cur.map((x) => (x.number === next.number ? next : x)))} />
          ))}
        </ul>
      )}
    </section>
  );
}

function PackingSlip({ order }: { order: OrderDetail }) {
  return (
    <section aria-label="Packing slip" className="hidden print:block p-8 font-sans text-black space-y-6">
      <div>
        <p className="text-2xl font-serif">PranaVeda</p>
        <p className="text-sm">Order {order.number} · {new Date(order.createdAt).toLocaleDateString('en-US', { dateStyle: 'long' })}</p>
      </div>
      <div>
        <p className="font-semibold">Ship to</p>
        <p className="whitespace-pre-line">{[order.shippingName, ...addressLines(order.shippingAddress)].filter(Boolean).join('\n')}</p>
      </div>
      <table className="w-full text-left">
        <thead>
          <tr>
            <th className="py-1">Item</th>
            <th className="py-1">Option</th>
            <th className="py-1">Qty</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((i) => (
            <tr key={i.sku}>
              <td className="py-1">{i.name}</td>
              <td className="py-1">{i.option ?? ''}</td>
              <td className="py-1">{i.quantity}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-sm">Thank you for your order.</p>
    </section>
  );
}

export default function AdminOrders({ auth, signIn, print = () => window.print() }: Props) {
  // The reservation alert's link opens the Reservations tab (?tab=reservations).
  const [tab, setTab] = useState(() => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === RESERVATIONS ? RESERVATIONS : ''));
  const [query, setQuery] = useState('');
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<OrderDetail | null>(null);
  const [slip, setSlip] = useState<OrderDetail | null>(null);
  const [low, setLow] = useState<LowStockRow[] | null>(null);
  const [stockCheck, setStockCheck] = useState(0);
  const [refunds, setRefunds] = useState<RefundsInfo | null>(null);
  const [refundCheck, setRefundCheck] = useState(0);
  const signedIn = auth.status === 'user';

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (tab) params.set('status', tab);
    if (query.trim()) params.set('q', query.trim());
    const qs = params.toString();
    const res = await get(`/api/shop/admin/orders${qs ? `?${qs}` : ''}`);
    if (res.status === 403) return setForbidden(true);
    if (!res.ok) return setFailed(true);
    setFailed(false);
    setOrders(((await res.json()) as { orders: OrderSummary[] }).orders);
  }, [tab, query]);

  useEffect(() => {
    if (!signedIn || tab === RESERVATIONS) return;
    const t = setTimeout(() => load().catch(() => setFailed(true)), query ? 300 : 0);
    return () => clearTimeout(t);
  }, [signedIn, load, query, tab]);

  useEffect(() => {
    if (!signedIn) return;
    get('/api/shop/admin/low-stock')
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { variants: LowStockRow[] } | null) => body && setLow(body.variants))
      .catch(() => {});
  }, [signedIn, stockCheck]);

  useEffect(() => {
    if (!signedIn) return;
    get('/api/shop/admin/refunds')
      .then((res) => (res.ok ? res.json() : null))
      .then((body: RefundsInfo | null) => body && setRefunds(body))
      .catch(() => {});
  }, [signedIn, refundCheck]);

  // After a refund, the order's history and the refunds panel change.
  const refreshRefunds = async () => {
    setRefundCheck((n) => n + 1);
    if (open) {
      const res = await get(`/api/shop/admin/orders/${open.number}`);
      if (res.ok) setOpen(((await res.json()) as { order: OrderDetail }).order);
    }
  };

  // Print once the slip is on the page.
  useEffect(() => {
    if (slip) print();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slip]);

  const openOrder = async (number: string) => {
    if (open?.number === number) return setOpen(null);
    const res = await get(`/api/shop/admin/orders/${number}`);
    if (res.ok) setOpen(((await res.json()) as { order: OrderDetail }).order);
  };

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen font-sans text-stone-900 relative print:bg-white">
      {/* The app's background (KAN-60); left out of print so the slip stays plain. */}
      <div className="print:hidden">
        <PranaBackground />
      </div>
      <header className="w-full max-w-5xl mx-auto px-5 sm:px-6 py-5 flex items-center justify-between gap-4 relative z-10 print:hidden">
        <a href="/" className="cursor-pointer">
          <Logo size="md" />
        </a>
        <a
          href="/"
          className="inline-flex items-center gap-1.5 py-2 px-4 rounded-full text-[11px] font-mono uppercase tracking-wider text-stone-500 hover:text-stone-800 bg-white/50 hover:bg-white/80 border border-white/70 transition-all"
        >
          <ArrowLeft className="w-3 h-3" aria-hidden="true" /> Back to PranaVeda
        </a>
      </header>
      <div className="max-w-5xl mx-auto px-5 sm:px-6 pb-12 space-y-5 relative z-10 print:hidden">
        <div className="bg-white/60 backdrop-blur-lg border border-white/80 rounded-[28px] p-6 sm:p-8 shadow-[0_16px_44px_rgba(138,121,165,0.14)] space-y-1">
          <span className="text-[11px] font-mono tracking-widest font-bold text-stone-500 uppercase">PranaVeda shop</span>
          <h1 className="text-3xl font-serif text-[#2D3436]">Orders</h1>
        </div>
        {children}
      </div>
      {slip && <PackingSlip order={slip} />}
    </div>
  );

  if (!signedIn)
    return shell(
      auth.status === 'checking' ? (
        <p className="text-[14px] font-sans text-stone-500">Checking your sign-in…</p>
      ) : (
        <div className="space-y-3">
          <p className="text-[14px] font-sans text-stone-600">Sign in to see the shop's orders.</p>
          {signIn}
        </div>
      )
    );

  if (forbidden)
    return shell(
      <p className="text-[14px] font-sans text-stone-600">
        This page is only for the shop's admins. You're signed in as {auth.user?.email ?? 'an account without an email'}.
      </p>
    );

  const chip = (active: boolean) =>
    `py-2 px-4 rounded-full text-[12.5px] font-sans border transition-all cursor-pointer ${active ? 'bg-[#8A79A5] border-[#8A79A5] text-white shadow-[0_6px_18px_rgba(138,121,165,0.25)]' : 'bg-white/60 border-white/80 text-stone-700 hover:bg-white/90'}`;

  return shell(
    <>
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button key={t.label} onClick={() => setTab(t.status)} aria-pressed={tab === t.status} className={chip(tab === t.status)}>
            {t.label}
          </button>
        ))}
        {tab !== RESERVATIONS && (
        <label className="relative w-full sm:w-auto sm:ml-auto">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search orders"
            placeholder="Order number, email or name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="rounded-full border border-white/80 bg-white/70 pl-9 pr-4 py-2 text-[14px] font-sans text-stone-800 shadow-[0_4px_14px_rgba(0,0,0,0.03)] w-full sm:w-64"
          />
        </label>
        )}
      </div>

      {tab === RESERVATIONS && <ReservationsPanel />}

      {refunds && <RefundsPanel info={refunds} signIn={signIn} onChanged={() => void refreshRefunds().then(() => load().catch(() => {}))} />}

      {tab !== RESERVATIONS && failed && <p className="text-[14px] font-sans text-stone-500">The orders couldn't be loaded just now.</p>}
      {tab !== RESERVATIONS && orders && orders.length === 0 && <p className="text-[14px] font-sans text-stone-500">No orders here.</p>}

      {tab !== RESERVATIONS && orders && orders.length > 0 && (
        <ul className={`${PANEL} overflow-hidden divide-y divide-stone-200/50`}>
          {orders.map((o) => (
            <li key={o.number}>
              <button
                onClick={() => openOrder(o.number)}
                aria-expanded={open?.number === o.number}
                className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-5 sm:px-6 py-3.5 text-left cursor-pointer hover:bg-white/60 transition-colors"
              >
                <span className="font-mono text-[13px] font-bold text-[#2D3436] w-20">{o.number}</span>
                <span className="text-[13px] font-sans text-stone-500 w-40">{when(o.createdAt)}</span>
                <span className="flex-1 min-w-[140px] text-[14px] font-sans text-stone-700">
                  {o.shippingName ?? o.email} <span className="text-stone-400">· {o.itemCount} {o.itemCount === 1 ? 'item' : 'items'}</span>
                </span>
                <span className="text-[14px] font-sans font-semibold text-[#2D3436]">{formatPrice(o.totalCents)}</span>
                {(o.returnOwedCents > 0 || o.returnPendingCents > 0) && (
                  <span className="text-[12px] font-mono uppercase tracking-wider font-bold text-[#7E4F41]">
                    {o.returnOwedCents > 0 ? 'Return to refund' : 'Refund awaiting approval'}
                  </span>
                )}
                <StatusPill status={o.status} />
              </button>
              {open?.number === o.number && (
                <OrderPanel
                  order={open}
                  onChanged={(o2) => {
                    // Stays in view with its new status, so the tracking link can be checked.
                    setOpen(o2);
                    setOrders((list) =>
                      list && list.map((x) => (x.number === o2.number ? { ...x, status: o2.status, returnOwedCents: o2.returnOwedCents, returnPendingCents: o2.returnPendingCents } : x))
                    );
                    setStockCheck((n) => n + 1); // a return may have put stock back
                  }}
                  onPrint={() => setSlip({ ...open })}
                  refunds={refunds}
                  signIn={signIn}
                  onRefunded={() => {
                    void refreshRefunds().then(() => load().catch(() => {})); // the list too (KAN-64)
                    // What's owed for returned items changes with the refund (KAN-63).
                    void get(`/api/shop/admin/orders/${o.number}`)
                      .then(async (res) => {
                        if (!res.ok) return;
                        const fresh = ((await res.json()) as { order: OrderDetail }).order;
                        setOpen((cur) => (cur?.number === fresh.number ? fresh : cur));
                        setOrders((list) => list && list.map((x) => (x.number === fresh.number ? { ...x, returnOwedCents: fresh.returnOwedCents, returnPendingCents: fresh.returnPendingCents } : x)));
                      })
                      .catch(() => {});
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      <section aria-label="Low stock (3 or fewer left)" className={`${PANEL} px-5 sm:px-6 py-5 space-y-2`}>
        <h2 className={`flex items-center gap-1.5 ${HEADING}`}>
          <AlertTriangle className="w-3.5 h-3.5 text-[#8A79A5]" aria-hidden="true" /> Low stock (3 or fewer left)
        </h2>
        {low && low.length === 0 && <p className="text-[14px] font-sans text-stone-500">Nothing is running low.</p>}
        {low && low.length > 0 && (
          <ul className="space-y-0.5">
            {low.map((v) => (
              <li key={v.sku} className="text-[14px] font-sans text-stone-700">
                {v.productName}
                {v.option ? ` · ${v.option}` : ''}: <span className={v.available <= 0 ? 'text-[#7E4F41] font-semibold' : ''}>{v.available <= 0 ? 'sold out' : `${v.available} left`}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
