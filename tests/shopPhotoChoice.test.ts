import { describe, expect, it } from 'vitest';
import { photoMatchesOption, photosFor } from '../db/shop/photoChoice.js';

// KAN-73: picking a color shows that color's photos. iOS (ShopTests.swift)
// and Android (ShopTest.kt) test the same cases.
const p = (n: number, option: string | null = null) => ({ url: `${n}.webp`, option });
const photos = [p(1), p(2, 'Bottle Green'), p(3, 'Grey'), p(4)];

describe('photos for a choice', () => {
  it('shows every photo when nothing is chosen', () => {
    expect(photosFor(photos, null)).toEqual(photos);
  });

  it("shows the choice's photos first, then the shared ones, and none of the other colors", () => {
    expect(photosFor(photos, 'Bottle Green').map((x) => x.url)).toEqual(['2.webp', '1.webp', '4.webp']);
  });

  it('shows every photo when the choice has none of its own', () => {
    expect(photosFor(photos, 'Black')).toEqual(photos);
  });

  it('matches the whole option or one part of it, ignoring case and spaces', () => {
    expect(photoMatchesOption('Bottle Green', 'Bottle Green')).toBe(true);
    expect(photoMatchesOption('red', 'S / Red')).toBe(true);
    expect(photoMatchesOption(' bottle  green', 'Bottle Green')).toBe(true);
    expect(photoMatchesOption('Green', 'Bottle Green')).toBe(false);
    expect(photoMatchesOption('S', 'S / Red')).toBe(true);
  });
});
