// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MyOrders from '../src/components/MyOrders';
import type { MyOrder } from '../api/_lib/shopMyOrders';

// KAN-54: My orders on the Profile screen. The API is faked.

let orders: MyOrder[];
const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  orders = [
    {
      number: 'PV-1021',
      createdAt: '2026-12-02T18:00:00.000Z',
      status: 'shipped',
      totalCents: 6300,
      refundedCents: 0,
      items: [{ name: 'Leo bag', option: 'Blue', priceCents: 5500, quantity: 1 }],
      carrier: 'USPS',
      trackingNumber: '9400 1',
      trackingUrl: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=94001',
      returnInProgress: true,
    },
    {
      number: 'PV-1020',
      createdAt: '2026-12-01T22:33:06.000Z',
      status: 'paid',
      totalCents: 9300,
      refundedCents: 2000,
      items: [{ name: 'Daily Ayur Kit', option: null, priceCents: 4650, quantity: 2 }],
      carrier: null,
      trackingNumber: null,
      trackingUrl: null,
      returnInProgress: false,
    },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ orders }));
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const user = { status: 'user', user: { id: 'u1', email: 'buyer@example.com' } } as never;
const show = (props: Record<string, unknown> = {}) => render(createElement(MyOrders, { auth: user, onOpenShop: () => {}, ...props }));

describe('My orders', () => {
  it('lists each order with its number, date, items, total and status', async () => {
    show();
    const section = await screen.findByRole('region', { name: 'My orders' });
    const shipped = await within(section).findByRole('listitem', { name: /PV-1021/ });
    expect(shipped.textContent).toContain('Dec 2, 2026');
    expect(shipped.textContent).toContain('Leo bag · Blue × 1');
    expect(shipped.textContent).toContain('$63');
    expect(shipped.textContent).toContain('Shipped');
    const paid = within(section).getByRole('listitem', { name: /PV-1020/ });
    expect(paid.textContent).toContain('Daily Ayur Kit × 2');
    expect(paid.textContent).toContain('Being prepared');
    expect(calls).toEqual(['/api/shop/orders']);
  });

  it('links the tracking number once shipped, and shows any refund', async () => {
    show();
    const shipped = await screen.findByRole('listitem', { name: /PV-1021/ });
    const link = within(shipped).getByRole('link', { name: /Track with USPS/ });
    expect(link.getAttribute('href')).toContain('usps.com');
    expect(link.getAttribute('rel')).toContain('noopener');
    const paid = screen.getByRole('listitem', { name: /PV-1020/ });
    expect(within(paid).queryByRole('link')).toBeNull();
    expect(paid.textContent).toContain('$20 refunded');
  });

  it('says when a return has been received and its refund is on its way (KAN-63)', async () => {
    show();
    const shipped = await screen.findByRole('listitem', { name: /PV-1021/ });
    expect(shipped.textContent).toContain('Return received — refund on its way');
    expect(screen.getByRole('listitem', { name: /PV-1020/ }).textContent).not.toContain('Return received');
  });

  it('with no orders, says so and offers the Shop', async () => {
    orders = [];
    const onOpenShop = vi.fn();
    show({ onOpenShop });
    expect(await screen.findByText(/No orders yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Visit the Shop/ }));
    expect(onOpenShop).toHaveBeenCalled();
  });

  // KAN-68: while the shop takes Christmas reservations there's nothing to
  // buy, so a buyer without orders isn't shown an empty panel.
  it('hides itself in reserve mode when there are no orders', async () => {
    orders = [];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ orders, mode: 'reserve' }))));
    const { container } = show();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
  });

  it('still lists past orders in reserve mode', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ orders, mode: 'reserve' }))));
    show();
    expect(await screen.findByRole('listitem', { name: /PV-1021/ })).toBeTruthy();
  });

  it('shows nothing to a guest, and doesn’t ask', async () => {
    const { container } = show({ auth: { status: 'guest', user: null } });
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
    expect(calls).toEqual([]);
  });
});
