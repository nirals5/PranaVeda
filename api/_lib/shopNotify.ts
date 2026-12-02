// Messages the shop sends when Stripe tells it something (KAN-53): the buyer
// hears about a refund, the store hears about a dispute. There's no email
// service yet (KAN-51), so for now these only go to the server log; KAN-51
// replaces logNotifier with one that sends email.

export interface RefundNotice {
  number: string;
  email: string;
  amountCents: number; // this refund
  refundedCents: number; // all refunds so far
  full: boolean;
}

export interface ShopNotifier {
  refunded(notice: RefundNotice): Promise<void>;
  storeAlert(subject: string, detail: string): Promise<void>;
}

export const logNotifier: ShopNotifier = {
  async refunded(n) {
    console.log(`[shop] refund email for ${n.number}: ${n.full ? 'full' : 'partial'} refund of ${n.amountCents} cents (not sent: no email service yet)`);
  },
  async storeAlert(subject, detail) {
    console.warn(`[shop] store alert: ${subject}. ${detail}`);
  },
};
