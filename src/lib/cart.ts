import { MAX_LINES, MAX_QUANTITY, cartLineFrom, joinLines, type CartLine } from '../../api/_lib/cartLines';
import type { PublicShop } from '../../api/_lib/shop';
import { photosFor } from '../../db/shop/photoChoice';

// The cart's rules (KAN-49), without React or the network. useCart keeps the
// cart on the device and, when signed in, on the account.

export { MAX_QUANTITY };
export type { CartLine };
export type Cart = CartLine[];

const clamp = (n: number) => Math.max(1, Math.min(MAX_QUANTITY, Math.round(n)));

export function addItem(cart: Cart, item: Omit<CartLine, 'quantity'>): Cart {
  if (cart.some((l) => l.sku === item.sku)) return cart.map((l) => (l.sku === item.sku ? { ...l, quantity: clamp(l.quantity + 1) } : l));
  if (cart.length >= MAX_LINES) return cart;
  return [...cart, { ...item, quantity: 1 }];
}

export const setQuantity = (cart: Cart, sku: string, quantity: number): Cart =>
  cart.map((l) => (l.sku === sku ? { ...l, quantity: clamp(quantity) } : l));

export const removeItem = (cart: Cart, sku: string): Cart => cart.filter((l) => l.sku !== sku);

export const subtotal = (cart: Cart) => cart.reduce((sum, l) => sum + l.priceCents * l.quantity, 0);
export const cartCount = (cart: Cart) => cart.reduce((sum, l) => sum + l.quantity, 0);

// A cart saved on the device. Anything unreadable is dropped, never a crash.
export function readCart(raw: string | null): Cart {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return joinLines(parsed.map((v) => cartLineFrom(v, true)).filter((l): l is CartLine => !!l)).slice(0, MAX_LINES);
  } catch {
    return [];
  }
}

// Signing in on a device with its own cart: both carts, same items added.
export const mergeCarts = (device: Cart, account: Cart): Cart => joinLines([...device, ...account]).slice(0, MAX_LINES);

export type LineProblem = 'price_changed' | 'sold_out' | 'gone' | null;

export interface CheckedLine extends CartLine {
  name: string;
  option: string | null;
  photo: { url: string; alt: string } | null;
  problem: LineProblem;
  priceWasCents?: number;
}

export interface CartCheck {
  lines: CheckedLine[];
  subtotalCents: number;
  canCheckout: boolean;
}

// The cart against what the shop sells now: today's price (noting a change),
// and whether each item can still be bought.
export function checkCart(cart: Cart, shop: PublicShop): CartCheck {
  const lines = cart.map((line): CheckedLine => {
    const product = shop.products.find((p) => p.variants.some((v) => v.sku === line.sku));
    const variant = product?.variants.find((v) => v.sku === line.sku);
    if (!product || !variant) return { ...line, name: 'No longer available', option: null, photo: null, problem: 'gone' };
    const base = { ...line, name: product.name, option: variant.option, photo: photosFor(product.images, variant.option)[0] ?? null, priceCents: variant.priceCents };
    if (variant.stock === 'out') return { ...base, problem: 'sold_out' };
    if (variant.priceCents !== line.priceCents) return { ...base, problem: 'price_changed', priceWasCents: line.priceCents };
    return { ...base, problem: null };
  });
  const buyable = lines.filter((l) => l.problem !== 'gone' && l.problem !== 'sold_out');
  return {
    lines,
    subtotalCents: buyable.reduce((sum, l) => sum + l.priceCents * l.quantity, 0),
    canCheckout: lines.length > 0 && buyable.length === lines.length,
  };
}
