// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CART_KEY, CART_OWNER_KEY, useCart } from '../src/hooks/useCart';
import type { CartLine } from '../src/lib/cart';

// KAN-49: the cart kept on the device, and on the account while signed in.
// /api/shop/cart is faked.

const leo = { sku: 'PV-1', productId: 'leo-bag', priceCents: 5500 };
const tee = { sku: 'PV-3', productId: 'om-tee', priceCents: 2500 };

type Auth = Parameters<typeof useCart>[0];
const guest = { status: 'guest', user: null } as unknown as Auth;
const signedIn = (id = 'user-a') => ({ status: 'user', user: { id } }) as unknown as Auth;

let account: CartLine[];

beforeEach(() => {
  localStorage.clear();
  account = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== '/api/shop/cart') return new Response('{}', { status: 404 });
      if (init?.method === 'PUT') account = JSON.parse(String(init.body)).lines;
      return new Response(JSON.stringify({ lines: account }), { status: 200 });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('the cart on this device', () => {
  it('survives a reload', () => {
    const first = renderHook(() => useCart(guest));
    act(() => first.result.current.add(leo));
    act(() => first.result.current.add(tee));
    first.unmount();
    const again = renderHook(() => useCart(guest));
    expect(again.result.current.lines.map((l) => [l.sku, l.quantity])).toEqual([
      ['PV-1', 1],
      ['PV-3', 1],
    ]);
  });

  it('starts empty from a damaged saved cart', () => {
    localStorage.setItem(CART_KEY, '{broken');
    expect(renderHook(() => useCart(guest)).result.current.lines).toEqual([]);
  });

  it('never sends a guest cart anywhere', async () => {
    const { result } = renderHook(() => useCart(guest));
    act(() => result.current.add(leo));
    await new Promise((r) => setTimeout(r, 600));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the cart on the account', () => {
  it('merges this device’s cart with the account’s when signing in', async () => {
    account = [{ ...leo, quantity: 2 }];
    const { result, rerender } = renderHook(({ auth }) => useCart(auth), { initialProps: { auth: guest } });
    act(() => result.current.add(leo));
    act(() => result.current.add(tee));
    rerender({ auth: signedIn() });
    await waitFor(() => expect(result.current.lines.find((l) => l.sku === 'PV-1')?.quantity).toBe(3));
    expect(result.current.lines.map((l) => l.sku)).toEqual(['PV-1', 'PV-3']);
    await waitFor(() =>
      expect(account.map((l) => [l.sku, l.quantity])).toEqual([
        ['PV-1', 3],
        ['PV-3', 1],
      ])
    );
    expect(localStorage.getItem(CART_OWNER_KEY)).toBe(JSON.stringify('user-a'));
  });

  it('saves each change to the account while signed in', async () => {
    const { result } = renderHook(() => useCart(signedIn()));
    await waitFor(() => expect(localStorage.getItem(CART_OWNER_KEY)).not.toBeNull());
    act(() => result.current.add(leo));
    act(() => result.current.setQuantity('PV-1', 4));
    await waitFor(() => expect(account).toEqual([{ ...leo, quantity: 4 }]));
    act(() => result.current.remove('PV-1'));
    await waitFor(() => expect(account).toEqual([]));
  });

  it('does not merge again on the next visit', async () => {
    account = [{ ...leo, quantity: 2 }];
    const first = renderHook(() => useCart(signedIn()));
    await waitFor(() => expect(first.result.current.lines[0]?.quantity).toBe(2));
    first.unmount();
    const again = renderHook(() => useCart(signedIn()));
    await waitFor(() => expect(again.result.current.lines[0]?.quantity).toBe(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(again.result.current.lines[0]?.quantity).toBe(2);
  });

  it('empties this device’s cart on signing out, leaving the account’s alone', async () => {
    const { result, rerender } = renderHook(({ auth }) => useCart(auth), { initialProps: { auth: signedIn() } });
    await waitFor(() => expect(localStorage.getItem(CART_OWNER_KEY)).not.toBeNull());
    act(() => result.current.add(leo));
    await waitFor(() => expect(account).toHaveLength(1));
    rerender({ auth: guest });
    await waitFor(() => expect(result.current.lines).toEqual([]));
    expect(localStorage.getItem(CART_OWNER_KEY)).toBeNull();
    expect(account).toHaveLength(1);
  });

  it('keeps the cart on the device when the account can’t be reached', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => new Response('{}', { status: 503 }));
    const { result } = renderHook(() => useCart(signedIn()));
    act(() => result.current.add(leo));
    await new Promise((r) => setTimeout(r, 50));
    expect(result.current.lines).toHaveLength(1);
    expect(localStorage.getItem(CART_OWNER_KEY)).toBeNull();
  });
});
