// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TabBar, { ProfileButton, TABS } from '../src/components/TabBar';

// KAN-43: the app's top tabs. Every tab and the profile button must stay;
// at phone width the tabs wrap into a grid and the profile button sits by
// the logo (that layout is checked by hand in the browser).

afterEach(cleanup);

const show = (current = 'coach', onSelect = vi.fn()) => {
  render(createElement(TabBar, { current, onSelect, amritaHint: false, onAmritaHover: () => {} }));
  return onSelect;
};

describe('tab bar', () => {
  it('has every tab and the profile button', () => {
    show();
    for (const name of ['Ask Amrita', 'Dosha Profile', 'Recovery & Trends', 'Flows', 'Explore', 'Shop']) {
      expect(screen.getByRole('button', { name }), name).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Profile and connectors' })).toBeTruthy();
    expect(TABS.map((t) => t.view)).toEqual(['coach', 'dosha', 'recovery', 'flows', 'explore', 'shop']);
  });

  it('marks the selected tab, Shop included', () => {
    show('shop');
    expect(screen.getByRole('button', { name: 'Shop' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: 'Flows' }).getAttribute('aria-current')).toBeNull();
  });

  it('says which tab was picked', () => {
    const onSelect = show();
    fireEvent.click(screen.getByRole('button', { name: 'Shop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Profile and connectors' }));
    expect(onSelect.mock.calls.map((c) => c[0])).toEqual(['shop', 'profile']);
  });

  it('has a profile button for beside the logo on phones', () => {
    const onSelect = vi.fn();
    render(createElement(ProfileButton, { current: 'profile', onSelect, className: 'sm:hidden' }));
    const button = screen.getByRole('button', { name: 'Profile and connectors' });
    expect(button.getAttribute('aria-current')).toBe('page');
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledWith('profile');
  });
});
