import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, BadgeDollarSign, PackageCheck, Printer, Search, Undo2 } from 'lucide-react';
import type { LowStockRow, OrderDetail, OrderSummary } from '../../api/_lib/shopAdmin';
import type { RefundLimits, RefundRow, WeekRefund } from '../../api/_lib/shopRefunds';
import { CARRIERS, trackingUrl } from '../../api/_lib/shopShipping';
import { fetchWithSession } from '../lib/auth';
import type { Auth } from '../hooks/useAuth';
import { formatPrice } from './ShopView';

// /admin/orders (KAN-52): the shop's orders for admins (SHOP_ADMIN_EMAILS).
// Orders by status, search, an order's details, Mark shipped, a packing slip
// to print, and low stock.

const TABS: { status: string; label: string }[] = [
  { status: '', label: 'All' },
  { status: 'paid', label: 'To ship' },
  { status: 'needs_attention', label: 'Needs attention' },
  { status: 'shipped', label: 'Shipped' },
  { status: 'refunded', label: 'Refunded' },
];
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

// The detail that goes with a history entry, in brackets after its label.
function historyDetail(action: string, detail: unknown): string {
  const d = (detail ?? {}) as { amountCents?: number; reason?: string; note?: string; approvedBy?: string | null; items?: { quantity: number; resellable: boolean }[] };
  if ((action === 'refund_sent' || action === 'refund_requested') && typeof d.amountCents === 'number')
    return ` (${formatPrice(d.amountCents)}, ${d.reason}: ${d.note}${d.approvedBy ? `; approved by ${d.approvedBy}` : ''})`;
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
    no_return: 'Record the returned items with Return received first.',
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

  // Refund (KAN-59): an inline form, then a confirm step. The id stays the
  // same for this refund, so pressing again after a timeout can't refund twice.
  const [refunding, setRefunding] = useState<{ id: string; amount: string; reason: string; note: string; reviewing: boolean } | null>(null);
  const [refundNotice, setRefundNotice] = useState<string | null>(null);
  const [needSignIn, setNeedSignIn] = useState(false);
  const [lastReturn, setLastReturn] = useState<{ cents: number; note: string } | null>(null);
  const remainingCents = Math.max(0, order.totalCents - order.refundedCents);
  const canRefund = !!refunds?.enabled && !!refunds.canRefund && remainingCents > 0;
  const limits = refunds?.limits;
  const openRefund = (cents = remainingCents, reason = '', note = '') => {
    setRefundNotice(null);
    setNeedSignIn(false);
    setProblem(null);
    setRefunding({ id: newRefundId(), amount: (cents / 100).toFixed(2), reason, note, reviewing: false });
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
      setLastReturn(null);
      setRefundNotice(
        body.status === 'sent'
          ? `Refund of ${formatPrice(refundCents)} sent. Stripe confirms it in a moment, then the order's refunded total updates.`
          : `Request for ${formatPrice(refundCents)} saved, waiting for the other refund admin to approve it.`
      );
      onRefunded();
    } else if (body.error === 'sign_in_again') setNeedSignIn(true);
    else setProblem(refundProblem(body.error, body.message, limits));
  };

  const saveReturn = async () => {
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
      setLastReturn({
        cents: returned.reduce((n, i) => n + i.priceCents * back[i.sku].quantity, 0),
        note: `Returned: ${returned.map((i) => `${itemLabel(i)} × ${back[i.sku].quantity}`).join(', ')}`,
      });
      setReturning(false);
      setBack({});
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
  const field = 'w-full rounded-xl border border-stone-200 bg-white/80 px-3 py-2 text-[14px] font-sans';

  return (
    <section aria-label={`Order ${order.number}`} className="border-t border-stone-200/60 px-4 sm:px-5 py-5 space-y-5 print:hidden">
      <div className="grid sm:grid-cols-2 gap-5">
        <div className="space-y-1.5">
          <h3 className="text-xs text-stone-500 uppercase font-mono tracking-wider font-bold">Items</h3>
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
                        className="w-16 rounded-lg border border-stone-200 bg-white/80 px-2 py-1 text-[14px]"
                      />
                      <span className="text-stone-400">of {out(i)}</span>
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        aria-label={`${itemLabel(i)} back in stock`}
                        checked={back[i.sku]?.resellable ?? true}
                        onChange={(e) => setBack((b) => ({ ...b, [i.sku]: { quantity: b[i.sku]?.quantity ?? 0, resellable: e.target.checked } }))}
                        className="accent-[#71608E]"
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
          <h3 className="text-xs text-stone-500 uppercase font-mono tracking-wider font-bold">Ship to</h3>
          <p className="text-[14px] font-sans text-stone-700 whitespace-pre-line">{[order.shippingName, ...addressLines(order.shippingAddress)].filter(Boolean).join('\n')}</p>
          <p className="text-[13px] font-sans text-stone-500">{order.email}</p>
        </div>
      </div>

      <div className="space-y-1.5">
        <h3 className="text-xs text-stone-500 uppercase font-mono tracking-wider font-bold">History</h3>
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
            <a href={link} target="_blank" rel="noopener noreferrer" className="underline text-[#71608E]">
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
              className="inline-flex items-center gap-1.5 py-2.5 px-5 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold hover:bg-[#8A79A5] cursor-pointer disabled:bg-stone-300 disabled:cursor-not-allowed"
            >
              <PackageCheck className="w-4 h-4" aria-hidden="true" />
              Mark shipped
            </button>
          </>
        )}
        {returning ? (
          <>
            <button
              onClick={saveReturn}
              disabled={returnLines.length === 0 || busy}
              className="inline-flex items-center gap-1.5 py-2.5 px-5 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold hover:bg-[#8A79A5] cursor-pointer disabled:bg-stone-300 disabled:cursor-not-allowed"
            >
              <Undo2 className="w-4 h-4" aria-hidden="true" />
              Save return
            </button>
            <button
              onClick={() => {
                setReturning(false);
                setBack({});
              }}
              className="py-2.5 px-4 rounded-full text-[14px] font-sans text-stone-600 hover:text-stone-800 cursor-pointer"
            >
              Cancel
            </button>
          </>
        ) : (
          canReturn && (
            <button
              onClick={() => setReturning(true)}
              className="inline-flex items-center gap-1.5 py-2.5 px-5 rounded-full border border-stone-200 bg-white/80 text-[14px] font-sans text-stone-700 hover:border-[#8A79A5] cursor-pointer"
            >
              <Undo2 className="w-4 h-4" aria-hidden="true" />
              Return received
            </button>
          )
        )}
        {canRefund && !refunding && !returning && lastReturn && lastReturn.cents > 0 && (
          <button
            onClick={() => openRefund(Math.min(lastReturn.cents, remainingCents), 'returned', lastReturn.note)}
            className="inline-flex items-center gap-1.5 py-2.5 px-5 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold hover:bg-[#8A79A5] cursor-pointer"
          >
            <BadgeDollarSign className="w-4 h-4" aria-hidden="true" />
            Refund these items ({formatPrice(Math.min(lastReturn.cents, remainingCents))})
          </button>
        )}
        {canRefund && !refunding && !returning && (
          <button
            onClick={() => openRefund()}
            className="inline-flex items-center gap-1.5 py-2.5 px-5 rounded-full border border-stone-200 bg-white/80 text-[14px] font-sans text-stone-700 hover:border-[#8A79A5] cursor-pointer"
          >
            <BadgeDollarSign className="w-4 h-4" aria-hidden="true" />
            Refund
          </button>
        )}
        <button onClick={onPrint} className="inline-flex items-center gap-1.5 py-2.5 px-5 rounded-full border border-stone-200 bg-white/80 text-[14px] font-sans text-stone-700 hover:border-[#8A79A5] cursor-pointer">
          <Printer className="w-4 h-4" aria-hidden="true" />
          Print packing slip
        </button>
      </div>
      {refunding && limits && (
        <div className="rounded-2xl border border-stone-200 bg-white/70 p-4 space-y-3">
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
                    className="w-28 rounded-xl border border-stone-200 bg-white/80 px-3 py-2 text-[14px] font-sans"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[12px] font-sans text-stone-500">Reason</span>
                  <select
                    aria-label="Reason"
                    value={refunding.reason}
                    onChange={(e) => setRefunding({ ...refunding, reason: e.target.value })}
                    className="rounded-xl border border-stone-200 bg-white/80 px-3 py-2 text-[14px] font-sans"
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
                    className="w-full rounded-xl border border-stone-200 bg-white/80 px-3 py-2 text-[14px] font-sans"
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
                  className="py-2.5 px-5 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold hover:bg-[#8A79A5] cursor-pointer disabled:bg-stone-300 disabled:cursor-not-allowed"
                >
                  Review refund
                </button>
                <button onClick={() => setRefunding(null)} className="py-2.5 px-4 rounded-full text-[14px] font-sans text-stone-600 hover:text-stone-800 cursor-pointer">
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
                  className="py-2.5 px-5 rounded-full bg-[#7E4F41] text-white text-[14px] font-sans font-semibold hover:bg-[#6A4135] cursor-pointer disabled:bg-stone-300"
                >
                  {needsApproval ? `Request approval for ${formatPrice(refundCents)}` : `Refund ${formatPrice(refundCents)}`}
                </button>
                <button onClick={() => setRefunding({ ...refunding, reviewing: false })} className="py-2.5 px-4 rounded-full text-[14px] font-sans text-stone-600 hover:text-stone-800 cursor-pointer">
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
function RefundsPanel({ info, signIn, onChanged }: { info: RefundsInfo; signIn: React.ReactNode; onChanged: () => void }) {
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
      onChanged();
    } else if (body.error === 'sign_in_again') setNeedSignIn(true);
    else setProblem(refundProblem(body.error, body.message, info.limits));
  };
  const by = (who: string) => (who === 'stripe' ? 'in Stripe’s dashboard' : `by ${who}`);
  return (
    <section aria-label="Refunds" className="bg-white/70 border border-white rounded-[20px] px-4 sm:px-5 py-4 space-y-3">
      <h2 className="flex items-center gap-1.5 text-xs text-stone-500 uppercase font-mono tracking-wider font-bold">
        <BadgeDollarSign className="w-3.5 h-3.5" aria-hidden="true" /> Refunds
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
                  {REFUND_REASON_LABEL[r.reason] ?? r.reason}: {r.note} · asked by {r.requestedBy}
                </span>
                {info.canRefund && info.enabled && r.requestedBy !== info.you ? (
                  <button
                    onClick={() => approve(r)}
                    disabled={busy === r.id}
                    className="ml-auto py-1.5 px-4 rounded-full bg-[#7E4F41] text-white text-[13px] font-sans font-semibold hover:bg-[#6A4135] cursor-pointer disabled:bg-stone-300"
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
  const [tab, setTab] = useState('');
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
    if (!signedIn) return;
    const t = setTimeout(() => load().catch(() => setFailed(true)), query ? 300 : 0);
    return () => clearTimeout(t);
  }, [signedIn, load, query]);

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
    <div className="min-h-screen bg-[#F5F3EF] print:bg-white">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 print:hidden">
        <a
          href="/"
          className="inline-flex items-center gap-1.5 py-2 px-4 rounded-full text-[11px] font-mono uppercase tracking-wider text-stone-500 hover:text-stone-800 bg-white/50 hover:bg-white/80 border border-white/70 transition-all"
        >
          <ArrowLeft className="w-3 h-3" aria-hidden="true" /> Back to PranaVeda
        </a>
        <div className="space-y-1">
          <p className="text-[11px] font-mono uppercase tracking-widest font-bold text-[#8A79A5]">PranaVeda shop</p>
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
    `py-1.5 px-4 rounded-full text-[13px] font-sans border cursor-pointer ${active ? 'bg-[#8A79A5] border-[#8A79A5] text-white' : 'bg-white/70 border-white text-stone-700 hover:border-[#8A79A5]'}`;

  return shell(
    <>
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button key={t.label} onClick={() => setTab(t.status)} aria-pressed={tab === t.status} className={chip(tab === t.status)}>
            {t.label}
          </button>
        ))}
        <label className="relative ml-auto">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search orders"
            placeholder="Order number, email or name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="rounded-full border border-stone-200 bg-white/80 pl-9 pr-4 py-2 text-[14px] font-sans w-64 max-w-full"
          />
        </label>
      </div>

      {refunds && <RefundsPanel info={refunds} signIn={signIn} onChanged={() => void refreshRefunds().then(() => load().catch(() => {}))} />}

      {failed && <p className="text-[14px] font-sans text-stone-500">The orders couldn't be loaded just now.</p>}
      {orders && orders.length === 0 && <p className="text-[14px] font-sans text-stone-500">No orders here.</p>}

      {orders && orders.length > 0 && (
        <ul className="bg-white/70 border border-white rounded-[20px] overflow-hidden divide-y divide-stone-200/60">
          {orders.map((o) => (
            <li key={o.number}>
              <button
                onClick={() => openOrder(o.number)}
                aria-expanded={open?.number === o.number}
                className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-4 sm:px-5 py-3 text-left cursor-pointer hover:bg-white/60"
              >
                <span className="font-mono text-[13px] font-bold text-[#2D3436] w-20">{o.number}</span>
                <span className="text-[13px] font-sans text-stone-500 w-40">{when(o.createdAt)}</span>
                <span className="flex-1 min-w-[140px] text-[14px] font-sans text-stone-700">
                  {o.shippingName ?? o.email} <span className="text-stone-400">· {o.itemCount} {o.itemCount === 1 ? 'item' : 'items'}</span>
                </span>
                <span className="text-[14px] font-sans font-semibold text-[#2D3436]">{formatPrice(o.totalCents)}</span>
                <StatusPill status={o.status} />
              </button>
              {open?.number === o.number && (
                <OrderPanel
                  order={open}
                  onChanged={(o2) => {
                    // Stays in view with its new status, so the tracking link can be checked.
                    setOpen(o2);
                    setOrders((list) => list && list.map((x) => (x.number === o2.number ? { ...x, status: o2.status } : x)));
                    setStockCheck((n) => n + 1); // a return may have put stock back
                  }}
                  onPrint={() => setSlip({ ...open })}
                  refunds={refunds}
                  signIn={signIn}
                  onRefunded={() => void refreshRefunds()}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      <section aria-label="Low stock (3 or fewer left)" className="space-y-2">
        <h2 className="flex items-center gap-1.5 text-xs text-stone-500 uppercase font-mono tracking-wider font-bold">
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Low stock (3 or fewer left)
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
