import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SHIPPING } from '../api/_lib/shopCheckout.js';

// KAN-55: the shop's Terms of sale and Shipping & returns pages, and the
// privacy policy's part about orders. They are plain pages in public/, served
// like /privacy and /support.

const root = join(import.meta.dirname, '..');
const page = (name: string) => readFileSync(join(root, 'public', `${name}.html`), 'utf8');
// The page's words, without tags, so "$8" is found however it is marked up.
const words = (name: string) => page(name).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const dollars = (cents: number) => `$${cents / 100}`;

const POLICIES = ['terms-of-sale', 'shipping-returns'] as const;

describe('the shop policy pages', () => {
  it.each(POLICIES)('/%s is a page in public/, served by Vercel and the local server', (name) => {
    expect(existsSync(join(root, 'public', `${name}.html`))).toBe(true);
    const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')) as { rewrites: { source: string; destination: string }[] };
    const rewrites = vercel.rewrites.map((r) => `${r.source} -> ${r.destination}`);
    expect(rewrites).toContain(`/${name} -> /${name}.html`);
    // Before the catch-all, or the app would answer instead.
    expect(rewrites.indexOf(`/${name} -> /${name}.html`)).toBeLessThan(rewrites.indexOf('/:path* -> /index.html'));
    expect(readFileSync(join(root, 'server.ts'), 'utf8')).toMatch(new RegExp(`\\[[^\\]]*'${name}'[^\\]]*\\]`));
  });

  it.each([...POLICIES, 'privacy'])('/%s has no decisions left to make', (name) => {
    expect(page(name)).not.toMatch(/Decide/);
  });

  it('shows the shipping prices and times the checkout charges', () => {
    const text = words('shipping-returns');
    for (const o of SHIPPING.options) {
      expect(text).toContain(o.name);
      expect(text).toContain(dollars(o.cents));
      expect(text).toContain(`${o.days[0]} to ${o.days[1]} business days`);
    }
    expect(text).toContain(`free on orders of ${dollars(SHIPPING.freeOverCents)} or more`);
  });

  it('gives the return window, and says only unused items come back, at the buyer’s cost', () => {
    const text = words('shipping-returns');
    expect(text).toMatch(/within 30 days of delivery/);
    expect(text).toMatch(/unused/i);
    expect(text).toMatch(/return postage is paid by you/i);
  });

  // KAN-73: "colors may vary" is said once here, not in every product description.
  it('says once that colors can vary from the photos', () => {
    expect(words('terms-of-sale')).toMatch(/colors can look slightly different on your screen/);
  });

  it('names the seller and links the two pages to each other', () => {
    expect(words('terms-of-sale')).toContain('PranaVeda LLC');
    expect(page('terms-of-sale')).toContain('href="/shipping-returns"');
    expect(page('shipping-returns')).toContain('href="/terms-of-sale"');
  });
});

describe('the privacy policy says who makes PranaVeda', () => {
  it('names Niral Shah and Hetan Shah', () => {
    expect(words('privacy')).toContain('It is made by Niral Shah & Hetan Shah.');
  });
});

describe('the privacy policy covers shop orders', () => {
  const text = words('privacy');

  it('says what an order keeps and who handles it', () => {
    expect(text).toMatch(/When you buy from the Shop/);
    expect(text).toMatch(/delivery address/);
    expect(text).toMatch(/Stripe/);
    expect(text).toMatch(/card (number|details)/);
    // Store alerts go out through Cloudflare Email Sending (KAN-51).
    expect(text).toMatch(/Cloudflare/);
    expect(text).not.toMatch(/Resend/);
  });

  it('keeps orders for 7 years, unlinked from a deleted account', () => {
    expect(text).toMatch(/7 years/);
    expect(text).toMatch(/no longer linked to you/);
  });

  it('links to the shop policy pages', () => {
    expect(page('privacy')).toContain('href="/terms-of-sale"');
    expect(page('privacy')).toContain('href="/shipping-returns"');
  });
});

// KAN-68: Christmas reservations collect a name, email and note.
describe('the privacy policy covers reservations', () => {
  const text = words('privacy');

  it('says what a reservation keeps, why, and for how long', () => {
    expect(text).toMatch(/When you reserve from the Shop/);
    expect(text).toMatch(/your name, email address, any note you add and what you reserved/);
    expect(text).toMatch(/arrange payment and delivery/);
    expect(text).toMatch(/deleted 30 days after/);
  });

  it('names Cloudflare as sending the reservation emails', () => {
    expect(text).toMatch(/Cloudflare.*reservations/);
  });
});
