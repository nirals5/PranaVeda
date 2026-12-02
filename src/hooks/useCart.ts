import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchWithSession } from '../lib/auth';
import { addItem, mergeCarts, readCart, removeItem, setQuantity as withQuantity, type Cart, type CartLine } from '../lib/cart';
import type { Auth } from './useAuth';

// The shop cart (KAN-49). Kept on the device; while signed in it is also kept
// on the account (/api/shop/cart), so it follows the person between devices.
//
//   CART_KEY        — the cart itself.
//   CART_OWNER_KEY  — the account this device's cart belongs to. Signing in
//                     merges the device cart into the account's once; later
//                     visits take the account's cart. Signing out empties it.
export const CART_KEY = 'pranaveda_cart';
export const CART_OWNER_KEY = 'pranaveda_cart_owner';

const SAVE_DELAY_MS = 300;

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}
function loadOwner(): string | null {
  try {
    const v: unknown = JSON.parse(load(CART_OWNER_KEY) ?? 'null');
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

const request = (method: 'GET' | 'PUT', lines?: Cart): RequestInit =>
  method === 'GET' ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines }) };

async function accountCart(): Promise<Cart | null> {
  const { response } = await fetchWithSession('/api/shop/cart', request('GET'));
  if (!response.ok) return null;
  const body = (await response.json()) as { lines?: unknown };
  return readCart(JSON.stringify(body.lines ?? []));
}

export function useCart(auth: Pick<Auth, 'status' | 'user'>) {
  const [lines, setLines] = useState<Cart>(() => readCart(load(CART_KEY)));
  const latest = useRef(lines);
  const owner = useRef<string | null>(loadOwner());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const userId = auth.status === 'user' ? (auth.user?.id ?? null) : null;

  // Sends the cart to the account a moment after the last change, only when
  // this device's cart is that account's.
  const saveSoon = useCallback(() => {
    clearTimeout(timer.current);
    if (!owner.current) return;
    const forAccount = owner.current;
    timer.current = setTimeout(() => {
      if (owner.current !== forAccount) return;
      fetchWithSession('/api/shop/cart', request('PUT', latest.current)).catch(() => {});
    }, SAVE_DELAY_MS);
  }, []);

  const commit = useCallback(
    (next: Cart, save = true) => {
      latest.current = next;
      setLines(next);
      store(CART_KEY, next);
      if (save) saveSoon();
    },
    [saveSoon]
  );

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    // Signed out: this device's cart was the account's, so it goes.
    if (auth.status === 'guest' && owner.current) {
      owner.current = null;
      store(CART_OWNER_KEY, null);
      commit([], false);
      return;
    }
    if (!userId) return;
    let cancelled = false;
    (async () => {
      const account = await accountCart();
      if (cancelled || !account) return; // can't reach the account: the device cart stays, tried again next visit
      const mine = owner.current === userId;
      // First sign-in on this device: merge. Afterwards the account's cart is the cart.
      const device = owner.current && !mine ? [] : latest.current;
      owner.current = userId;
      store(CART_OWNER_KEY, userId);
      commit(mine ? account : mergeCarts(device, account), !mine);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [auth.status, userId, commit]);

  const add = useCallback((item: Omit<CartLine, 'quantity'>) => commit(addItem(latest.current, item)), [commit]);
  const setQuantity = useCallback((sku: string, quantity: number) => commit(withQuantity(latest.current, sku, quantity)), [commit]);
  const remove = useCallback((sku: string) => commit(removeItem(latest.current, sku)), [commit]);
  // After an order (KAN-50); the server has already emptied the account's cart.
  const clear = useCallback(() => commit([]), [commit]);

  return { lines, add, setQuantity, remove, clear };
}

export type CartApi = ReturnType<typeof useCart>;
