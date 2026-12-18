// Coming soon (pranaveda.app before the app launches).
//
// While VITE_APP_PREVIEW_CODE is set, pranaveda.app shows the coming soon page
// and the Shop has its own page at /shop. Testers open the full app once with
// https://pranaveda.app/?preview=<code>; the code is remembered in this browser.
// Changing the code in Vercel locks out every browser that had the old one;
// ?preview=off locks this browser again. Unset, the site is the full app, as
// before.
//
// This hides the app; it doesn't secure it. The code is in the page's
// JavaScript, so anyone determined can find it.

export const PREVIEW_KEY = 'pranaveda_preview';

export type Page = 'app' | 'shop' | 'coming-soon' | 'alexa-link' | 'admin-orders';

interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// Reads ?preview= (remembering or forgetting it) and says whether the full app
// is open in this browser.
export function previewUnlocked(code: string | undefined, search: string, storage: Storage | null): boolean {
  const wanted = (code ?? '').trim();
  if (!wanted) return true;
  const given = new URLSearchParams(search).get('preview');
  try {
    if (given === 'off') storage?.removeItem(PREVIEW_KEY);
    else if (given === wanted) storage?.setItem(PREVIEW_KEY, wanted);
    return storage?.getItem(PREVIEW_KEY) === wanted || given === wanted;
  } catch {
    return given === wanted;
  }
}

// Which page a path shows. Coming soon only applies while the app is locked;
// /shop, the Alexa link and the orders page always work.
export function pageFor(pathname: string, search: string, unlocked: boolean): Page {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/link/alexa') return 'alexa-link';
  if (path === '/admin/orders') return 'admin-orders';
  if (path === '/shop') return 'shop';
  if (unlocked) return 'app';
  // Back from a Stripe checkout opened before the Shop moved to /shop.
  const q = new URLSearchParams(search);
  if (q.get('shop_order') || q.get('shop') === 'cart') return 'shop';
  return 'coming-soon';
}

// Drops ?preview= from the address bar, so a shared screenshot or link
// doesn't carry the code.
export function withoutPreviewParam(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has('preview')) return null;
  url.searchParams.delete('preview');
  return url.pathname + url.search + url.hash;
}
