// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ShopAdminLink from '../src/components/ShopAdminLink';

// KAN-58: the Profile screen's admin orders row, shown only to shop admins.
// KAN-65: named "Orders (admin)" as on the iPhone, so it can't be taken for My orders.
// The server decides who's an admin; the API is faked.

let status: number;
const calls: string[] = [];
beforeEach(() => {
  status = 200;
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(status === 200 ? { admin: true } : { error: 'not_admin' }), { status });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const user = { status: 'user', user: { id: 'u1', email: 'owner@example.com' } } as never;
const show = (auth: unknown = user) => render(createElement(ShopAdminLink, { auth: auth as never }));

describe('Orders (admin) link on the Profile screen', () => {
  it('shows an admin a link to the orders page', async () => {
    show();
    const link = await screen.findByRole('link', { name: 'Open Orders (admin)' });
    expect(link.getAttribute('href')).toBe('/admin/orders');
    expect(screen.getByText('Orders (admin)')).toBeTruthy();
    expect(screen.queryByText('Shop orders')).toBeNull();
    expect(calls).toEqual(['/api/shop/admin/me']);
  });

  it('shows nothing to a signed-in person who isn’t an admin', async () => {
    status = 403;
    const { container } = show();
    await waitFor(() => expect(calls).toEqual(['/api/shop/admin/me']));
    expect(container.textContent).toBe('');
  });

  it('shows nothing when the check fails', async () => {
    status = 503;
    const { container } = show();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container.textContent).toBe('');
  });

  it('doesn’t ask the server for a guest', async () => {
    const { container } = show({ status: 'guest', user: null });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual([]);
    expect(container.textContent).toBe('');
  });
});
