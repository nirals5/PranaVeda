// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TabBar from '../src/components/TabBar';
import type { AccountLink } from '../src/lib/nav';

// KAN-71: the website's main nav is Ask Amrita, Shop and one account item:
// Sign up for someone new, Sign in for someone who has signed in on this
// browser before, Profile once signed in (or where accounts are off). Dosha
// Profile, Recovery & Trends, Flows and Explore are no longer in it. The
// phone layout (one row of three) is checked by hand in the browser.

afterEach(cleanup);

const show = (account: AccountLink, current = 'coach', onSelect = vi.fn()) => {
  render(createElement(TabBar, { current, account, onSelect, amritaHint: false, onAmritaHover: () => {} }));
  return onSelect;
};
const items = () => within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('button').map((b) => b.textContent);

describe('main nav (KAN-71)', () => {
  it('shows Ask Amrita, Shop and Sign up to someone new', () => {
    show('signup');
    expect(items()).toEqual(['Ask Amrita', 'Shop', 'Sign up']);
  });

  it('shows Sign in to someone who has signed in here before', () => {
    show('signin');
    expect(items()).toEqual(['Ask Amrita', 'Shop', 'Sign in']);
  });

  it('shows Profile once signed in', () => {
    show('profile');
    expect(items()).toEqual(['Ask Amrita', 'Shop', 'Profile']);
  });

  it('has no Dosha Profile, Recovery & Trends, Flows or Explore in any state', () => {
    for (const account of ['signup', 'signin', 'profile'] as const) {
      show(account);
      for (const name of ['Dosha Profile', 'Recovery & Trends', 'Flows', 'Explore']) {
        expect(screen.queryByRole('button', { name }), `${account}: ${name}`).toBeNull();
      }
      cleanup();
    }
  });

  it('says which item was picked; Sign up and Sign in open the account view', () => {
    const onSelect = show('signup');
    fireEvent.click(screen.getByRole('button', { name: 'Shop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask Amrita' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    cleanup();
    show('signin', 'coach', onSelect);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    cleanup();
    show('profile', 'coach', onSelect);
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    expect(onSelect.mock.calls.map((c) => c[0])).toEqual(['shop', 'coach', 'account', 'account', 'profile']);
  });

  it('marks the selected item', () => {
    show('signup', 'shop');
    expect(screen.getByRole('button', { name: 'Shop' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: 'Ask Amrita' }).getAttribute('aria-current')).toBeNull();
    cleanup();
    show('signin', 'account');
    expect(screen.getByRole('button', { name: 'Sign in' }).getAttribute('aria-current')).toBe('page');
    cleanup();
    show('profile', 'profile');
    expect(screen.getByRole('button', { name: 'Profile' }).getAttribute('aria-current')).toBe('page');
  });
});
