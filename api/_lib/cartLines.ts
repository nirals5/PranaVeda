// What a cart line is (KAN-49), shared by the website (src/lib/cart.ts) and
// /api/shop/cart (shopCart.ts). No imports, so the website can use it without
// pulling in server code.

export interface CartLine {
  sku: string;
  productId: string;
  priceCents: number; // the price when it was added, to notice a change
  quantity: number;
}

// Per line. Stock is checked again at checkout (KAN-50); the shop only shows
// in / low / out, not exact counts.
export const MAX_QUANTITY = 10;
export const MAX_LINES = 50;

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

// One line from storage or a request, or null if it isn't one. `clamp` caps
// a quantity over the limit (a saved cart); without it that's refused (a request).
export function cartLineFrom(v: unknown, clamp: boolean): CartLine | null {
  if (!v || typeof v !== 'object') return null;
  const { sku, productId, priceCents, quantity } = v as Record<string, unknown>;
  if (!isText(sku, 64) || !isText(productId, 128) || !isWhole(priceCents) || priceCents < 0 || !isWhole(quantity)) return null;
  if (quantity < 1 || (!clamp && quantity > MAX_QUANTITY)) return null;
  return { sku, productId, priceCents, quantity: Math.min(quantity, MAX_QUANTITY) };
}

// Lines with the same SKU become one, quantities added and capped.
export function joinLines(lines: CartLine[]): CartLine[] {
  const out: CartLine[] = [];
  for (const line of lines) {
    const same = out.find((l) => l.sku === line.sku);
    if (same) same.quantity = Math.min(MAX_QUANTITY, same.quantity + line.quantity);
    else out.push({ ...line });
  }
  return out;
}
