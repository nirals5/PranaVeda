// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import ShopView from '../src/components/ShopView';

describe('Shop tab', () => {
  afterEach(cleanup);

  it('shows the store in place, unable to take the page away', () => {
    render(createElement(ShopView));
    const frame = screen.getByTitle('SkiD O2 shop');
    expect(frame.getAttribute('src')).toBe('https://skido2.com/');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-top-navigation');
  });

  it('links to the store itself for buying, which it does not allow in a frame', () => {
    render(createElement(ShopView));
    const link = screen.getByRole('link', { name: /order at skido2\.com/i });
    expect(link.getAttribute('href')).toBe('https://skido2.com/');
    expect(link.getAttribute('target')).toBe('_blank');
  });
});
