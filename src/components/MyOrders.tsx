import React, { useEffect, useState } from 'react';
import { ArrowRight, Package } from 'lucide-react';
import type { MyOrder } from '../../api/_lib/shopMyOrders';
import { fetchWithSession } from '../lib/auth';
import type { Auth } from '../hooks/useAuth';
import { formatPrice } from './ShopView';

// My orders (KAN-54), on the Profile screen for someone signed in: each
// order's number, date, items, total, status and tracking link. Guest orders
// placed with the account's verified email are linked by the server.

const STATUS: Record<MyOrder['status'], { label: string; tone: string }> = {
  paid: { label: 'Being prepared', tone: 'bg-[#E8E1F2] text-[#71608E]' },
  shipped: { label: 'Shipped', tone: 'bg-[#E3EDE4] text-[#4F6B52]' },
  refunded: { label: 'Refunded', tone: 'bg-stone-100 text-stone-500' },
};
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { dateStyle: 'medium' });
const itemText = (i: MyOrder['items'][number]) => `${i.name}${i.option ? ` · ${i.option}` : ''} × ${i.quantity}`;

export default function MyOrders({ auth, onOpenShop }: { auth: Pick<Auth, 'status' | 'user'>; onOpenShop: () => void }) {
  const [orders, setOrders] = useState<MyOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  // KAN-68: while the shop only takes Christmas reservations, a buyer with no
  // orders isn't shown an empty panel pointing at a shop they can't buy from.
  const [reserveOnly, setReserveOnly] = useState(false);
  const userId = auth.status === 'user' ? auth.user?.id : null;

  useEffect(() => {
    setOrders(null);
    setFailed(false);
    if (!userId) return;
    let live = true;
    fetchWithSession('/api/shop/orders', { method: 'GET' })
      .then(async ({ response }) => {
        if (!live) return;
        if (!response.ok) return setFailed(true);
        const body = (await response.json()) as { orders: MyOrder[]; mode?: string };
        setReserveOnly(body.mode === 'reserve');
        setOrders(body.orders);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [userId]);

  if (!userId) return null;
  if (reserveOnly && orders?.length === 0) return null;
  return (
    <section
      aria-label="My orders"
      className="bg-white/50 border border-white/30 p-6 sm:p-8 rounded-[24px] shadow-[0_10px_30px_rgba(0,0,0,0.02)] backdrop-blur-md space-y-4"
    >
      <h2 className="flex items-center gap-2 text-[11px] font-mono tracking-widest font-bold text-stone-500 uppercase">
        <Package className="w-3.5 h-3.5" aria-hidden="true" /> My orders
      </h2>

      {failed ? (
        <p className="text-[13.5px] text-stone-600 font-sans">Your orders couldn’t be loaded just now. Please try again later.</p>
      ) : orders === null ? (
        <p className="text-[13.5px] text-stone-500 font-sans">Loading…</p>
      ) : orders.length === 0 ? (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <p className="flex-1 text-[13.5px] text-stone-600 font-sans">No orders yet. What you buy in the Shop shows up here.</p>
          <button
            type="button"
            onClick={onOpenShop}
            className="self-start inline-flex items-center gap-1.5 py-2 px-4 rounded-full text-[11px] font-mono uppercase tracking-wider font-bold bg-[#8A79A5] hover:bg-[#72618F] text-white transition-all cursor-pointer"
          >
            Visit the Shop <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-stone-200/60">
          {orders.map((o) => (
            <li key={o.number} aria-label={`Order ${o.number}`} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-mono text-[13px] font-bold text-[#2D3436]">{o.number}</span>
                <span className="text-[13px] font-sans text-stone-500">{day(o.createdAt)}</span>
                <span className={`inline-block py-0.5 px-2 rounded-full text-[10.5px] font-mono uppercase tracking-wider font-bold ${STATUS[o.status].tone}`}>
                  {STATUS[o.status].label}
                </span>
                <span className="ml-auto text-[14px] font-sans font-semibold text-[#2D3436]">{formatPrice(o.totalCents)}</span>
              </div>
              <p className="text-[13.5px] font-sans text-stone-700">{o.items.map(itemText).join(', ')}</p>
              {(o.trackingNumber || o.refundedCents > 0 || o.returnInProgress) && (
                <p className="text-[13px] font-sans text-stone-600 flex flex-wrap gap-x-3">
                  {o.trackingUrl ? (
                    <a href={o.trackingUrl} target="_blank" rel="noopener noreferrer" className="underline text-[#71608E]">
                      Track with {o.carrier}: {o.trackingNumber}
                    </a>
                  ) : (
                    o.trackingNumber && (
                      <span>
                        Shipped with {o.carrier}: {o.trackingNumber}
                      </span>
                    )
                  )}
                  {o.refundedCents > 0 && o.status !== 'refunded' && <span className="text-[#7E4F41]">{formatPrice(o.refundedCents)} refunded</span>}
                  {/* KAN-63: items came back, their refund isn't sent yet. */}
                  {o.returnInProgress && <span className="text-[#7E4F41]">Return received — refund on its way</span>}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
