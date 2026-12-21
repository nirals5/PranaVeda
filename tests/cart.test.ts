import { describe, expect, it } from 'vitest';
import { MAX_QUANTITY, addItem, cartCount, checkCart, mergeCarts, readCart, removeItem, setQuantity, subtotal, type Cart } from '../src/lib/cart';
import type { PublicShop } from '../api/_lib/shop';

// KAN-49: the cart's rules, without React or the network.

const leo = { sku: 'PV-1', productId: 'leo-bag', priceCents: 5500 };
const teeM = { sku: 'PV-3', productId: 'om-tee', priceCents: 2500 };
const teeL = { sku: 'PV-4', productId: 'om-tee', priceCents: 2500 };

const shop = (over: Partial<Record<string, { priceCents?: number; stock?: 'in' | 'low' | 'out' }>> = {}): PublicShop => {
  const v = (sku: string, option: string | null, priceCents: number) => ({
    sku,
    option,
    priceCents: over[sku]?.priceCents ?? priceCents,
    compareAtCents: null,
    stock: over[sku]?.stock ?? ('in' as const),
  });
  return {
    categories: [],
    products: [
      { id: 'leo-bag', name: 'Leo bag', category: 'bags', description: null, images: [], variants: [v('PV-1', null, 5500)], stock: 'in' },
      {
        id: 'om-tee',
        name: 'Om T-shirt',
        category: 'clothes',
        description: null,
        images: [
          { url: 'tee.webp', alt: 'Om T-shirt', option: null },
          { url: 'tee-l.webp', alt: 'Om T-shirt, L', option: 'L' },
        ],
        variants: [v('PV-3', 'M', 2500), v('PV-4', 'L', 2500)], stock: 'in' },
    ],
  };
};

describe('changing the cart', () => {
  it('adds a line, and adds to it when the same item is added again', () => {
    let cart: Cart = [];
    cart = addItem(cart, leo);
    expect(cart).toEqual([{ ...leo, quantity: 1 }]);
    cart = addItem(cart, leo);
    expect(cart).toEqual([{ ...leo, quantity: 2 }]);
  });

  it('keeps different sizes of one product as separate lines', () => {
    const cart = addItem(addItem([], teeM), teeL);
    expect(cart.map((l) => [l.sku, l.quantity])).toEqual([
      ['PV-3', 1],
      ['PV-4', 1],
    ]);
  });

  it(`keeps each quantity between 1 and ${MAX_QUANTITY}`, () => {
    let cart = addItem([], leo);
    cart = setQuantity(cart, 'PV-1', 0);
    expect(cart[0].quantity).toBe(1);
    cart = setQuantity(cart, 'PV-1', 50);
    expect(cart[0].quantity).toBe(MAX_QUANTITY);
    for (let i = 0; i < 3; i++) cart = addItem(cart, leo);
    expect(cart[0].quantity).toBe(MAX_QUANTITY);
  });

  it('removes a line', () => {
    expect(removeItem(addItem(addItem([], leo), teeM), 'PV-1').map((l) => l.sku)).toEqual(['PV-3']);
  });

  it('adds up the subtotal in cents and counts the items', () => {
    const cart = setQuantity(addItem(addItem([], leo), teeM), 'PV-3', 3);
    expect(subtotal(cart)).toBe(5500 + 3 * 2500);
    expect(cartCount(cart)).toBe(4);
    expect(subtotal([])).toBe(0);
  });
});

describe('a saved cart', () => {
  it('reads back what was saved', () => {
    const cart = addItem([], leo);
    expect(readCart(JSON.stringify(cart))).toEqual(cart);
  });

  it('ignores a damaged or old-format cart instead of failing', () => {
    for (const raw of [null, '', 'not json', '{}', '[1,2]', JSON.stringify([{ sku: 'PV-1' }]), JSON.stringify({ items: [] })]) {
      expect(readCart(raw), String(raw)).toEqual([]);
    }
  });

  it('drops bad lines and keeps good ones, capping quantities', () => {
    const raw = JSON.stringify([
      { ...leo, quantity: 99 },
      { sku: 'PV-3', productId: 'om-tee', priceCents: 2500, quantity: -2 },
      { sku: 7, productId: 'x', priceCents: 1, quantity: 1 },
    ]);
    expect(readCart(raw)).toEqual([{ ...leo, quantity: MAX_QUANTITY }]);
  });
});

describe('checking the cart against the shop', () => {
  it('passes a cart whose items are on sale at the same price', () => {
    const check = checkCart(addItem([], leo), shop());
    expect(check.canCheckout).toBe(true);
    expect(check.lines[0]).toMatchObject({ sku: 'PV-1', name: 'Leo bag', option: null, priceCents: 5500, problem: null });
  });

  it('shows a changed price and says so, without blocking checkout', () => {
    const check = checkCart(addItem([], leo), shop({ 'PV-1': { priceCents: 6000 } }));
    expect(check.lines[0]).toMatchObject({ priceCents: 6000, problem: 'price_changed', priceWasCents: 5500 });
    expect(check.canCheckout).toBe(true);
    expect(check.subtotalCents).toBe(6000);
  });

  it('blocks checkout while something is sold out', () => {
    const check = checkCart(addItem(addItem([], leo), teeM), shop({ 'PV-3': { stock: 'out' } }));
    expect(check.lines.find((l) => l.sku === 'PV-3')?.problem).toBe('sold_out');
    expect(check.canCheckout).toBe(false);
  });

  it('flags something no longer in the shop', () => {
    const check = checkCart(addItem([], { sku: 'PV-OLD', productId: 'old-bag', priceCents: 1000 }), shop());
    expect(check.lines[0]).toMatchObject({ sku: 'PV-OLD', problem: 'gone' });
    expect(check.canCheckout).toBe(false);
  });

  it("shows the chosen option's photo (KAN-73)", () => {
    const check = checkCart(addItem(addItem([], teeM), { sku: 'PV-4', productId: 'om-tee', priceCents: 2500 }), shop());
    expect(check.lines.map((l) => l.photo?.url)).toEqual(['tee.webp', 'tee-l.webp']);
  });

  it('cannot check out an empty cart', () => {
    expect(checkCart([], shop()).canCheckout).toBe(false);
  });
});

describe('merging two carts (signing in on a second device)', () => {
  it('adds quantities of the same item, capped, and keeps everything else', () => {
    const device: Cart = [{ ...leo, quantity: 7 }, { ...teeM, quantity: 1 }];
    const account: Cart = [{ ...leo, quantity: 6 }, { ...teeL, quantity: 2 }];
    expect(mergeCarts(device, account)).toEqual([
      { ...leo, quantity: MAX_QUANTITY },
      { ...teeM, quantity: 1 },
      { ...teeL, quantity: 2 },
    ]);
  });
});
