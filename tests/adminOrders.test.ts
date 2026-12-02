// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminOrders from '../src/components/AdminOrders';
import type { OrderDetail, OrderSummary } from '../api/_lib/shopAdmin';

// KAN-52: the admin orders page. The API is faked.

const order = (number: string, status: OrderSummary['status']): OrderDetail => ({
  number,
  status,
  createdAt: '2026-12-01T22:33:06.000Z',
  email: 'buyer@example.com',
  shippingName: 'Test Buyer',
  totalCents: 9300,
  itemCount: 1,
  refundedCents: 0,
  subtotalCents: 9300,
  shippingCents: 0,
  taxCents: 0,
  shippingAddress: { line1: '1 Test Street', line2: null, city: 'Testville', state: 'TX', postal_code: '78701', country: 'US' },
  carrier: status === 'shipped' ? 'USPS' : null,
  trackingNumber: status === 'shipped' ? '9400 1' : null,
  items: [{ sku: 'PV-4089', name: 'Daily Ayur Kit', option: null, priceCents: 4650, quantity: 2, returnedQuantity: 0 }],
  history: [{ at: '2026-12-01T22:33:06.000Z', actor: 'stripe', action: 'paid', detail: null }],
});

let orders: OrderDetail[];
let status: number;
const calls: { url: string; method: string; body?: unknown }[] = [];

beforeEach(() => {
  orders = [order('PV-1020', 'paid'), order('PV-1013', 'shipped')];
  status = 200;
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (status !== 200) return new Response(JSON.stringify({ error: 'not_admin' }), { status });
      if (url.startsWith('/api/shop/admin/orders?') || url === '/api/shop/admin/orders') {
        const q = new URL(url, 'http://x').searchParams;
        const list = orders.filter((o) => !q.get('status') || o.status === q.get('status'));
        return new Response(JSON.stringify({ orders: list }));
      }
      const ship = url.match(/^\/api\/shop\/admin\/orders\/(PV-\d+)\/ship$/);
      if (ship && method === 'POST') {
        const o = orders.find((x) => x.number === ship[1])!;
        Object.assign(o, { status: 'shipped', carrier: 'USPS', trackingNumber: '9400 2' });
        o.history.push({ at: '2026-12-02T09:00:00.000Z', actor: 'owner@example.com', action: 'shipped', detail: { carrier: 'USPS', tracking: '9400 2' } });
        return new Response(JSON.stringify({ order: o }));
      }
      const ret = url.match(/^\/api\/shop\/admin\/orders\/(PV-\d+)\/return$/);
      if (ret && method === 'POST') {
        const o = orders.find((x) => x.number === ret[1])!;
        const back = JSON.parse(String(init!.body)).items as { sku: string; quantity: number; resellable: boolean }[];
        for (const b of back) o.items.find((i) => i.sku === b.sku)!.returnedQuantity += b.quantity;
        o.history.push({ at: '2026-12-03T09:00:00.000Z', actor: 'owner@example.com', action: 'returned', detail: { items: back } });
        return new Response(JSON.stringify({ order: o }));
      }
      const one = url.match(/^\/api\/shop\/admin\/orders\/(PV-\d+)$/);
      if (one) return new Response(JSON.stringify({ order: orders.find((x) => x.number === one[1]) }));
      if (url === '/api/shop/admin/low-stock')
        return new Response(JSON.stringify({ threshold: 3, variants: [{ sku: 'PV-4139', productName: 'Rust Pyramid bag', option: null, available: 2, stockOnHand: 2 }] }));
      return new Response('{}', { status: 404 });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const admin = { status: 'user', user: { id: 'u1', email: 'owner@example.com' } } as never;
const show = (props: Record<string, unknown> = {}) =>
  render(createElement(AdminOrders, { auth: admin, signIn: createElement('button', null, 'Sign in with Google'), ...props }));

describe('admin orders page', () => {
  it('asks a guest to sign in, and loads nothing', () => {
    show({ auth: { status: 'guest', user: null } });
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('tells a signed-in non-admin the page isn’t for them', async () => {
    status = 403;
    show();
    expect(await screen.findByText(/only for the shop's admins/i)).toBeTruthy();
  });

  it('opens on all orders, with All as the first button', async () => {
    show();
    const row = await screen.findByRole('button', { name: /PV-1020/ });
    expect(row.textContent).toContain('Test Buyer');
    expect(row.textContent).toContain('$93');
    expect(await screen.findByRole('button', { name: /PV-1013/ })).toBeTruthy();
    expect(calls.find((c) => c.url.startsWith('/api/shop/admin/orders'))?.url).toBe('/api/shop/admin/orders');
    const all = screen.getByRole('button', { name: 'All' });
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(all.parentElement!.firstElementChild).toBe(all);
  });

  it('shows only orders to ship under To ship', async () => {
    show();
    await screen.findByRole('button', { name: /PV-1013/ });
    fireEvent.click(screen.getByRole('button', { name: 'To ship' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /PV-1013/ })).toBeNull());
    expect(screen.getByRole('button', { name: /PV-1020/ })).toBeTruthy();
  });

  it('switches status and searches', async () => {
    show();
    await screen.findByRole('button', { name: /PV-1020/ });
    fireEvent.click(screen.getByRole('button', { name: /^Shipped/ }));
    expect(await screen.findByRole('button', { name: /PV-1013/ })).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: /search/i }), { target: { value: 'buyer@' } });
    await waitFor(() => expect(calls.some((c) => c.url.includes('q=buyer%40'))).toBe(true));
  });

  it('opens an order with its items, prices, address and history', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /PV-1020/ }));
    const detail = await screen.findByRole('region', { name: 'Order PV-1020' });
    expect(within(detail).getByText('Daily Ayur Kit')).toBeTruthy();
    expect(within(detail).getByText(/1 Test Street/)).toBeTruthy();
    expect(within(detail).getByText(/Paid/)).toBeTruthy();
  });

  it('shows when an order from before history was kept was paid', async () => {
    orders[0].history = [];
    show();
    fireEvent.click(await screen.findByRole('button', { name: /PV-1020/ }));
    const detail = await screen.findByRole('region', { name: 'Order PV-1020' });
    expect(within(detail).getByText(/Paid by Stripe/)).toBeTruthy();
  });

  it('marks an order shipped with a carrier and tracking number', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /PV-1020/ }));
    const detail = await screen.findByRole('region', { name: 'Order PV-1020' });
    const ship = within(detail).getByRole('button', { name: 'Mark shipped' }) as HTMLButtonElement;
    expect(ship.disabled).toBe(true);
    fireEvent.change(within(detail).getByLabelText('Carrier'), { target: { value: 'USPS' } });
    fireEvent.change(within(detail).getByLabelText('Tracking number'), { target: { value: '9400 2' } });
    expect(ship.disabled).toBe(false);
    fireEvent.click(ship);
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ carrier: 'USPS', tracking: '9400 2' }));
    const link = await within(detail).findByRole('link', { name: /9400 2/ });
    expect(link.getAttribute('href')).toContain('usps.com');
    expect(within(detail).queryByRole('button', { name: 'Mark shipped' })).toBeNull();
  });

  it('prints a packing slip with the items and address but no prices', async () => {
    const print = vi.fn();
    show({ print });
    fireEvent.click(await screen.findByRole('button', { name: /PV-1020/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Print packing slip' }));
    const slip = screen.getByRole('region', { name: 'Packing slip' });
    expect(within(slip).getByText('Daily Ayur Kit')).toBeTruthy();
    expect(within(slip).getByText(/Testville/)).toBeTruthy();
    expect(slip.textContent).not.toMatch(/\$/);
    expect(print).toHaveBeenCalled();
  });

  // KAN-53
  it('shows what Stripe refunded, and disputes, in the order and its history', async () => {
    orders[0].refundedCents = 2000;
    orders[0].history.push(
      { at: '2026-12-02T10:00:00.000Z', actor: 'stripe', action: 'partly_refunded', detail: { amountCents: 2000, refundedCents: 2000 } },
      { at: '2026-12-02T11:00:00.000Z', actor: 'stripe', action: 'disputed', detail: { reason: 'fraudulent', amountCents: 9300 } }
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: /PV-1020/ }));
    const detail = await screen.findByRole('region', { name: 'Order PV-1020' });
    expect(within(detail).getByText(/Refunded \$20/)).toBeTruthy();
    expect(within(detail).getByText(/Partly refunded \(\$20\) by Stripe/)).toBeTruthy();
    expect(within(detail).getByText(/Disputed \(fraudulent\) by Stripe/)).toBeTruthy();
  });

  it('records a return: how many came back and whether they go back into stock', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /PV-1020/ }));
    const detail = await screen.findByRole('region', { name: 'Order PV-1020' });
    fireEvent.click(within(detail).getByRole('button', { name: 'Return received' }));
    const save = within(detail).getByRole('button', { name: 'Save return' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const qty = within(detail).getByLabelText('Daily Ayur Kit returned') as HTMLInputElement;
    expect(qty.max).toBe('2');
    fireEvent.change(qty, { target: { value: '1' } });
    const back = within(detail).getByLabelText('Daily Ayur Kit back in stock') as HTMLInputElement;
    expect(back.checked).toBe(true);
    fireEvent.click(back); // damaged
    fireEvent.click(save);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/return'))?.body).toEqual({ items: [{ sku: 'PV-4089', quantity: 1, resellable: false }] }));
    expect(await within(detail).findByText(/1 returned/)).toBeTruthy();
    expect(within(detail).getByText(/Return received \(1 damaged\) by owner@example.com/)).toBeTruthy();
    expect(within(detail).queryByRole('button', { name: 'Save return' })).toBeNull();
  });

  it('offers no return once everything has come back', async () => {
    orders[0].items[0].returnedQuantity = 2;
    show();
    fireEvent.click(await screen.findByRole('button', { name: /PV-1020/ }));
    const detail = await screen.findByRole('region', { name: 'Order PV-1020' });
    expect(within(detail).getByText(/2 returned/)).toBeTruthy();
    expect(within(detail).queryByRole('button', { name: 'Return received' })).toBeNull();
  });

  // KAN-58
  it('links back to PranaVeda', async () => {
    show();
    await screen.findByRole('button', { name: /PV-1020/ });
    expect(screen.getByRole('link', { name: /Back to PranaVeda/ }).getAttribute('href')).toBe('/');
  });

  it('lists low stock', async () => {
    show();
    const low = await screen.findByRole('region', { name: /Low stock/ });
    expect(await within(low).findByText(/Rust Pyramid bag/)).toBeTruthy();
    expect(within(low).getByText(/2 left/)).toBeTruthy();
  });
});
