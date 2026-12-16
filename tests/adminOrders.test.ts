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
  returnOwedCents: 0,
  returnPendingCents: 0,
});

let orders: OrderDetail[];
let status: number;
// KAN-59: what GET /api/shop/admin/refunds answers, and what a refund answers.
let refunds: Record<string, unknown>;
let refundReply: { status: number; body: Record<string, unknown> };
const calls: { url: string; method: string; body?: unknown }[] = [];

beforeEach(() => {
  orders = [order('PV-1020', 'paid'), order('PV-1013', 'shipped')];
  status = 200;
  calls.length = 0;
  refunds = {
    enabled: true,
    canRefund: true,
    you: 'owner@example.com',
    limits: { directMaxCents: 7500, maxCents: 15000, dailyCents: 30000, orderAgeDays: 90, requestDays: 7, signInMinutes: 15 },
    todayCents: 0,
    pending: [],
    week: [],
  };
  refundReply = { status: 200, body: { status: 'sent' } };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (status !== 200) return new Response(JSON.stringify({ error: 'not_admin' }), { status });
      if (url.startsWith('/api/shop/admin/orders?') || url === '/api/shop/admin/orders') {
        const q = new URL(url, 'http://x').searchParams;
        const wanted = q.get('status');
        const list = orders.filter((o) =>
          !wanted ? true : wanted === 'to_refund' ? o.returnOwedCents > 0 || o.returnPendingCents > 0 : o.status === wanted
        );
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
        for (const b of back) {
          const item = o.items.find((i) => i.sku === b.sku)!;
          item.returnedQuantity += b.quantity;
          o.returnOwedCents += item.priceCents * b.quantity;
        }
        o.history.push({ at: '2026-12-03T09:00:00.000Z', actor: 'owner@example.com', action: 'returned', detail: { items: back } });
        return new Response(JSON.stringify({ order: o }));
      }
      if (url === '/api/shop/admin/refunds') return new Response(JSON.stringify(refunds));
      if (/^\/api\/shop\/admin\/orders\/PV-\d+\/refunds$/.test(url) && method === 'POST')
        return new Response(JSON.stringify(refundReply.body), { status: refundReply.status });
      if (/^\/api\/shop\/admin\/refunds\/[^/]+\/approve$/.test(url) && method === 'POST') return new Response(JSON.stringify({ status: 'sent' }));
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
    fireEvent.click(within(detail).getByRole('button', { name: 'Process return' }));
    const save = within(detail).getByRole('button', { name: 'Record return only' }) as HTMLButtonElement;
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
    expect(within(detail).queryByRole('button', { name: 'Record return only' })).toBeNull();
  });

  it('offers no return once everything has come back', async () => {
    orders[0].items[0].returnedQuantity = 2;
    show();
    fireEvent.click(await screen.findByRole('button', { name: /PV-1020/ }));
    const detail = await screen.findByRole('region', { name: 'Order PV-1020' });
    expect(within(detail).getByText(/2 returned/)).toBeTruthy();
    expect(within(detail).queryByRole('button', { name: 'Process return' })).toBeNull();
  });

  // KAN-58
  it('links back to PranaVeda', async () => {
    show();
    await screen.findByRole('button', { name: /PV-1020/ });
    expect(screen.getByRole('link', { name: /Back to PranaVeda/ }).getAttribute('href')).toBe('/');
  });

  // KAN-60
  it('shows the PranaVeda logo, which links home', async () => {
    show();
    await screen.findByRole('button', { name: /PV-1020/ });
    const logo = screen.getByRole('img', { name: 'PranaVeda' });
    expect(logo.closest('a')?.getAttribute('href')).toBe('/');
  });

  // KAN-59: refunds from this page.
  const openOrder = async (number = 'PV-1020') => {
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(number) }));
    return screen.findByRole('region', { name: `Order ${number}` });
  };
  const refundCall = () => calls.find((c) => c.url.endsWith('/refunds') && c.method === 'POST');

  it('refunds after a confirm step that shows the buyer and the amount', async () => {
    orders[0].refundedCents = 2000;
    show();
    const detail = await openOrder();
    fireEvent.click(await within(detail).findByRole('button', { name: 'Refund' }));
    const amount = within(detail).getByLabelText('Refund amount') as HTMLInputElement;
    expect(amount.value).toBe('73.00'); // what's left
    fireEvent.change(amount, { target: { value: '20' } });
    fireEvent.change(within(detail).getByLabelText('Reason'), { target: { value: 'damaged' } });
    const review = within(detail).getByRole('button', { name: 'Review refund' }) as HTMLButtonElement;
    expect(review.disabled).toBe(true); // a note is needed
    fireEvent.change(within(detail).getByLabelText('Note'), { target: { value: 'Torn strap' } });
    fireEvent.click(review);
    expect(within(detail).getByText(/Refund \$20 to buyer@example.com/)).toBeTruthy();
    expect(within(detail).getByText(/can’t be undone/)).toBeTruthy();
    fireEvent.click(within(detail).getByRole('button', { name: 'Refund $20' }));
    await waitFor(() => expect(refundCall()?.body).toMatchObject({ amountCents: 2000, reason: 'damaged', note: 'Torn strap' }));
    expect(String((refundCall()!.body as { id: string }).id)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await within(detail).findByText(/Refund of \$20 sent/)).toBeTruthy();
  });

  it('turns a refund over $75 into a request, and says so before it’s sent', async () => {
    refundReply = { status: 200, body: { status: 'requested' } };
    show();
    const detail = await openOrder();
    fireEvent.click(await within(detail).findByRole('button', { name: 'Refund' }));
    fireEvent.change(within(detail).getByLabelText('Refund amount'), { target: { value: '93' } });
    fireEvent.change(within(detail).getByLabelText('Reason'), { target: { value: 'goodwill' } });
    fireEvent.change(within(detail).getByLabelText('Note'), { target: { value: 'Late delivery' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Review refund' }));
    expect(within(detail).getByText(/other refund admin/)).toBeTruthy();
    fireEvent.click(within(detail).getByRole('button', { name: 'Request approval for $93' }));
    expect(await within(detail).findByText(/waiting for the other refund admin/i)).toBeTruthy();
  });

  it('points refunds over $150 to Stripe’s dashboard', async () => {
    orders[0].totalCents = 20000;
    show();
    const detail = await openOrder();
    fireEvent.click(await within(detail).findByRole('button', { name: 'Refund' }));
    fireEvent.change(within(detail).getByLabelText('Refund amount'), { target: { value: '151' } });
    expect(within(detail).getByText(/Stripe’s dashboard/)).toBeTruthy();
    expect((within(detail).getByRole('button', { name: 'Review refund' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('asks for a fresh sign-in when the server wants one', async () => {
    refundReply = { status: 401, body: { error: 'sign_in_again' } };
    show();
    const detail = await openOrder();
    fireEvent.click(await within(detail).findByRole('button', { name: 'Refund' }));
    fireEvent.change(within(detail).getByLabelText('Reason'), { target: { value: 'cancelled' } });
    fireEvent.change(within(detail).getByLabelText('Note'), { target: { value: 'Asked to cancel' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Review refund' }));
    fireEvent.click(within(detail).getByRole('button', { name: /Request approval|Refund \$/ }));
    expect(await within(detail).findByText(/sign in again/i)).toBeTruthy();
    expect(within(detail).getByRole('button', { name: 'Sign in with Google' })).toBeTruthy();
  });

  it('shows no Refund button when refunds are off, or to an admin who can’t refund', async () => {
    refunds.enabled = false;
    show();
    let detail = await openOrder();
    expect(within(detail).queryByRole('button', { name: 'Refund' })).toBeNull();
    cleanup();
    refunds.enabled = true;
    refunds.canRefund = false;
    show();
    detail = await openOrder();
    await screen.findByRole('region', { name: 'Refunds' });
    expect(within(detail).queryByRole('button', { name: 'Refund' })).toBeNull();
  });

  // KAN-63: a return and its refund as one job.
  it('records a return and its refund in one step, then confirms the refund', async () => {
    show();
    const detail = await openOrder();
    fireEvent.click(within(detail).getByRole('button', { name: 'Process return' }));
    fireEvent.change(within(detail).getByLabelText('Daily Ayur Kit returned'), { target: { value: '1' } });
    expect(within(detail).getByText('Refund $46.50 for the items')).toBeTruthy();
    expect(within(detail).queryByLabelText('Refund shipping too')).toBeNull();
    fireEvent.click(within(detail).getByRole('button', { name: 'Record return and refund' }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/return'))?.body).toEqual({ items: [{ sku: 'PV-4089', quantity: 1, resellable: true }] }));
    expect(await within(detail).findByText(/Refund \$46.50 to buyer@example.com/)).toBeTruthy();
    fireEvent.click(within(detail).getByRole('button', { name: 'Refund $46.50' }));
    await waitFor(() => expect(refundCall()?.body).toMatchObject({ amountCents: 4650, reason: 'returned', note: 'Daily Ayur Kit × 1' }));
  });

  it('offers to refund shipping too only when everything has come back', async () => {
    Object.assign(orders[0], { shippingCents: 800, totalCents: 10100 });
    show();
    const detail = await openOrder();
    fireEvent.click(within(detail).getByRole('button', { name: 'Process return' }));
    fireEvent.change(within(detail).getByLabelText('Daily Ayur Kit returned'), { target: { value: '2' } });
    const shipping = within(detail).getByLabelText('Refund shipping too') as HTMLInputElement;
    expect(shipping.checked).toBe(false);
    fireEvent.click(shipping);
    expect(within(detail).getByText('Refund $101 for the items and shipping')).toBeTruthy();
  });

  it('records a return only without losing track of its refund, which waits under Returns to refund', async () => {
    show();
    let detail = await openOrder();
    fireEvent.click(within(detail).getByRole('button', { name: 'Process return' }));
    fireEvent.change(within(detail).getByLabelText('Daily Ayur Kit returned'), { target: { value: '1' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Record return only' }));
    expect(await within(detail).findByRole('button', { name: 'Refund $46.50 for returned items' })).toBeTruthy();
    expect(refundCall()).toBeUndefined();
    // Later, after a reload: it's listed, and the refund is offered from the server's figure.
    cleanup();
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Returns to refund' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /PV-1013/ })).toBeNull());
    detail = await openOrder();
    fireEvent.click(within(detail).getByRole('button', { name: 'Refund $46.50 for returned items' }));
    expect((within(detail).getByLabelText('Refund amount') as HTMLInputElement).value).toBe('46.50');
    expect((within(detail).getByLabelText('Reason') as HTMLSelectElement).value).toBe('returned');
  });

  it('says when a returned-items refund is waiting for approval', async () => {
    orders[1].returnPendingCents = 9300;
    show();
    const detail = await openOrder('PV-1013');
    expect(within(detail).getByText(/\$93 for returned items is waiting for the other refund admin/)).toBeTruthy();
  });

  it('lists requests to approve, and the week’s refunds, flagging any with no return', async () => {
    refunds.todayCents = 4500;
    refunds.pending = [
      { id: 'a1b2c3d4-0000-4000-8000-000000000001', number: 'PV-1020', amountCents: 9300, reason: 'goodwill', note: 'Late', requestedBy: 'partner@example.com', status: 'pending', approvedBy: null, createdAt: '2026-12-02T10:00:00.000Z' },
      { id: 'a1b2c3d4-0000-4000-8000-000000000002', number: 'PV-1013', amountCents: 8000, reason: 'damaged', note: 'Torn', requestedBy: 'owner@example.com', status: 'pending', approvedBy: null, createdAt: '2026-12-02T11:00:00.000Z' },
    ];
    refunds.week = [
      { number: 'PV-1013', amountCents: 4500, by: 'owner@example.com', reason: 'damaged', at: '2026-12-02T12:00:00.000Z', hasReturn: false },
      { number: 'PV-1020', amountCents: 3000, by: 'stripe', reason: null, at: '2026-12-01T12:00:00.000Z', hasReturn: true },
    ];
    show();
    const panel = await screen.findByRole('region', { name: 'Refunds' });
    expect(await within(panel).findByText(/\$45 of \$300 refunded today/)).toBeTruthy();
    const theirs = within(panel).getByRole('listitem', { name: /PV-1020 \$93/ });
    fireEvent.click(within(theirs).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/shop/admin/refunds/a1b2c3d4-0000-4000-8000-000000000001/approve')).toBe(true));
    const mine = within(panel).getByRole('listitem', { name: /PV-1013 \$80/ });
    expect(within(mine).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(panel).getByText(/No return recorded/)).toBeTruthy();
  });

  // KAN-64: a waiting request on the order itself, and no doubled "Returned".
  const request = (requestedBy: string) => ({
    id: 'a1b2c3d4-0000-4000-8000-000000000003',
    number: 'PV-1013',
    amountCents: 9300,
    reason: 'returned',
    note: 'Returned: Daily Ayur Kit × 1', // written before KAN-64
    requestedBy,
    status: 'pending',
    approvedBy: null,
    createdAt: '2026-12-03T10:00:00.000Z',
  });

  it('shows an order’s waiting request with Approve for the other refund admin', async () => {
    refunds.pending = [request('partner@example.com')];
    orders[1].returnPendingCents = 9300;
    show();
    const panel = await screen.findByRole('region', { name: 'Refunds' });
    expect(within(panel).getByRole('listitem', { name: /PV-1013 \$93/ }).textContent).toContain('Returned items: Daily Ayur Kit × 1 · asked by');
    const detail = await openOrder('PV-1013');
    expect(within(detail).getByText(/Returned items: Daily Ayur Kit × 1/)).toBeTruthy();
    expect(detail.textContent).not.toContain('Returned: ');
    expect(within(detail).getByText(/Asked for by partner@example.com/)).toBeTruthy();
    const before = calls.filter((c) => c.url === '/api/shop/admin/orders/PV-1013').length;
    fireEvent.click(within(detail).getByRole('button', { name: 'Approve $93' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/shop/admin/refunds/a1b2c3d4-0000-4000-8000-000000000003/approve')).toBe(true));
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/shop/admin/orders/PV-1013').length).toBeGreaterThan(before)); // the order reloads
  });

  it('tells the admin who asked for a refund that it waits for the other one', async () => {
    refunds.pending = [request('owner@example.com')];
    orders[1].returnPendingCents = 9300;
    show();
    await screen.findByRole('region', { name: 'Refunds' });
    const detail = await openOrder('PV-1013');
    expect(within(detail).getByText(/You asked for this; waiting for the other refund admin/)).toBeTruthy();
    expect(within(detail).queryByRole('button', { name: /Approve/ })).toBeNull();
  });

  it('shows an older “Returned: …” refund note in the history without the repeat', async () => {
    orders[1].history.push({ at: '2026-12-03T11:00:00.000Z', actor: 'owner@example.com', action: 'refund_sent', detail: { amountCents: 4650, reason: 'returned', note: 'Returned: Daily Ayur Kit × 1', approvedBy: null } });
    show();
    const detail = await openOrder('PV-1013');
    expect(within(detail).getByText(/Refund sent \(\$46.50, returned: Daily Ayur Kit × 1\)/)).toBeTruthy();
  });

  it('lists low stock', async () => {
    show();
    const low = await screen.findByRole('region', { name: /Low stock/ });
    expect(await within(low).findByText(/Rust Pyramid bag/)).toBeTruthy();
    expect(within(low).getByText(/2 left/)).toBeTruthy();
  });
});

// KAN-68: Christmas reservations on their own tab, with Done and Cancel.
describe('reservations on the admin page', () => {
  const rsv = (number: string, status = 'open') => ({
    number,
    sku: 'PV-3',
    productName: 'Om T-shirt',
    option: 'M',
    priceCents: 2500,
    quantity: 2,
    name: 'Asha Patel',
    email: 'asha@example.com',
    note: 'Gift wrap, please',
    status,
    createdAt: '2026-12-16T18:00:00.000Z',
    handledBy: null as string | null,
  });
  let list: ReturnType<typeof rsv>[];
  beforeEach(() => {
    list = [rsv('R-1002'), rsv('R-1001', 'done')];
    const orders = (globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>).bind(globalThis);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        if (url === '/api/shop/admin/reservations') {
          calls.push({ url, method });
          return new Response(JSON.stringify({ reservations: list }));
        }
        const act = url.match(/^\/api\/shop\/admin\/reservations\/(R-\d+)\/(done|cancel)$/);
        if (act && method === 'POST') {
          calls.push({ url, method });
          const r = list.find((x) => x.number === act[1])!;
          Object.assign(r, { status: act[2] === 'done' ? 'done' : 'cancelled', handledBy: 'owner@example.com' });
          return new Response(JSON.stringify({ reservation: r }));
        }
        return orders(url, init);
      })
    );
  });
  afterEach(() => window.history.replaceState(null, '', '/'));

  const openTab = async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Reservations' }));
    return screen.findByRole('region', { name: 'Reservations' });
  };

  it('lists each reservation with the item, total, shopper and note', async () => {
    const panel = await openTab();
    const row = await within(panel).findByRole('listitem', { name: /R-1002/ });
    expect(row.textContent).toContain('Om T-shirt · M × 2');
    expect(row.textContent).toContain('$50');
    expect(row.textContent).toContain('Asha Patel');
    expect(row.textContent).toContain('Gift wrap, please');
    expect(within(row).getByRole('link', { name: 'asha@example.com' }).getAttribute('href')).toBe('mailto:asha@example.com?subject=Your%20PranaVeda%20reservation%20R-1002');
    expect(within(row).getByText('Open')).toBeTruthy();
    const done = within(panel).getByRole('listitem', { name: /R-1001/ });
    expect(within(done).queryByRole('button', { name: /Done|Cancel/ })).toBeNull();
  });

  it('marks one done', async () => {
    const panel = await openTab();
    const row = await within(panel).findByRole('listitem', { name: /R-1002/ });
    fireEvent.click(within(row).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(within(row).getByText('Done')).toBeTruthy());
    expect(calls.some((c) => c.url === '/api/shop/admin/reservations/R-1002/done' && c.method === 'POST')).toBe(true);
  });

  it('cancels only after confirming, saying the stock goes back', async () => {
    const panel = await openTab();
    const row = await within(panel).findByRole('listitem', { name: /R-1002/ });
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(row.textContent).toMatch(/puts 2 back in stock/);
    expect(calls.some((c) => c.url.endsWith('/cancel'))).toBe(false);
    fireEvent.click(within(row).getByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() => expect(within(row).getByText('Cancelled')).toBeTruthy());
    expect(calls.some((c) => c.url === '/api/shop/admin/reservations/R-1002/cancel' && c.method === 'POST')).toBe(true);
  });

  it('opens on the Reservations tab from the alert email’s link', async () => {
    window.history.replaceState(null, '', '/admin/orders?tab=reservations');
    show();
    expect(await screen.findByRole('region', { name: 'Reservations' })).toBeTruthy();
  });
});
