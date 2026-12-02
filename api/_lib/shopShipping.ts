// Carriers and tracking links (KAN-52), shared by the admin API (shopAdmin.ts)
// and the admin page. No imports, so the website can use it without pulling
// in server code.

export const CARRIERS = ['USPS', 'UPS', 'FedEx', 'DHL', 'Other'] as const;
export type Carrier = (typeof CARRIERS)[number];

export function trackingUrl(carrier: string, tracking: string): string | null {
  const t = encodeURIComponent(tracking.replace(/\s+/g, ''));
  switch (carrier) {
    case 'USPS':
      return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${t}`;
    case 'UPS':
      return `https://www.ups.com/track?tracknum=${t}`;
    case 'FedEx':
      return `https://www.fedex.com/fedextrack/?trknbr=${t}`;
    case 'DHL':
      return `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${t}`;
    default:
      return null;
  }
}
