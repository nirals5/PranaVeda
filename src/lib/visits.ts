import { inject, pageview, type BeforeSendEvent } from '@vercel/analytics';
import { usage } from './usage';

// Website visits (KAN-84): Vercel Web Analytics, without cookies. Only three
// kinds of page are ever sent: home, the Shop, and a product opened in it.
// We send them ourselves rather than let the script watch the address, which
// can carry a checkout session. Off with "Share anonymous usage counts".

const PAGE = /^\/(shop(\/[a-z0-9-]{1,80})?)?$/;

export const productPage = (id: string) => `/shop/${id}`;

// The last check before anything leaves: the bare page and nothing after it,
// or nothing at all.
export function cleanVisit(event: BeforeSendEvent, isOn: () => boolean = usage.isOn): BeforeSendEvent | null {
  if (!isOn()) return null;
  try {
    const { origin, pathname } = new URL(event.url);
    const page = pathname.replace(/\/+$/, '') || '/';
    return PAGE.test(page) ? { ...event, url: origin + page } : null;
  } catch {
    return null;
  }
}

let started = false;

export function trackVisit(page: string) {
  // Only the deployed website has the script and somewhere to send to.
  if (!import.meta.env.PROD || !usage.isOn() || !PAGE.test(page)) return;
  if (!started) {
    started = true;
    inject({ beforeSend: (event) => cleanVisit(event), disableAutoTrack: true });
  }
  pageview({ path: page });
}
