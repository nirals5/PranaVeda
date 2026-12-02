// Messages the shop sends when something happens to an order. The store hears
// about new orders, orders needing attention, disputes (KAN-53) and refunds
// from the admin page (KAN-59) by email (shopEmail.ts, KAN-51). Buyers get
// Stripe's own receipts for payments and refunds, so `refunded` is only
// logged. logNotifier is what's used when email isn't set up.

export interface RefundNotice {
  number: string;
  email: string;
  amountCents: number; // this refund
  refundedCents: number; // all refunds so far
  full: boolean;
}

// A new paid order, for the store's alert.
export interface OrderNotice {
  number: string;
  status: 'paid' | 'needs_attention'; // needs attention: paid, but the stock had run out
  email: string;
  shippingName: string | null;
  shippingAddress: Record<string, unknown> | null;
  items: { name: string; option: string | null; priceCents: number; quantity: number }[];
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
}

export interface ShopNotifier {
  refunded(notice: RefundNotice): Promise<void>;
  storeAlert(subject: string, detail: string): Promise<void>;
  orderPlaced(notice: OrderNotice): Promise<void>;
}

export const logNotifier: ShopNotifier = {
  async refunded(n) {
    console.log(`[shop] ${n.number}: ${n.full ? 'full' : 'partial'} refund of ${n.amountCents} cents (the buyer gets Stripe's receipt)`);
  },
  async storeAlert(subject, detail) {
    console.warn(`[shop] store alert: ${subject}. ${detail}`);
  },
  async orderPlaced(n) {
    console.log(`[shop] new order ${n.number} (${n.status}): ${n.totalCents} cents, ${n.items.reduce((c, i) => c + i.quantity, 0)} items`);
  },
};
