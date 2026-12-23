import { describe, expect, it } from 'vitest';
import { photoMatchesOption, photosFor, videosFor } from '../db/shop/photoChoice.js';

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

// KAN-81: videos follow the choice too. `at` is how many photos come before
// the video: all the product's photos going in, the ones showing coming out.
describe('videos for a choice', () => {
  const v = (name: string, at: number, option?: string | null) => ({ url: `${name}.mp4`, at, option });
  const bag = [p(1, 'Grey'), p(2, 'Grey'), p(3, 'Grey'), p(4, 'Bottle Green'), p(5, 'Bottle Green'), p(6, 'Bottle Green')];
  const both = [v('grey', 2, 'Grey'), v('green', 5, 'Bottle Green')];
  const pick = (videos: ReturnType<typeof v>[], option: string | null, all = bag) =>
    videosFor(videos, all, photosFor(all, option), option).map((x) => [x.url, x.at]);

  it("shows only the choice's video, in its place among the photos showing", () => {
    expect(pick(both, 'Grey')).toEqual([['grey.mp4', 2]]);
    expect(pick(both, 'Bottle Green')).toEqual([['green.mp4', 2]]);
  });

  it('keeps a video that fits every choice, with a blank or missing option', () => {
    expect(pick([v('blank', 6, null), v('missing', 0)], 'Bottle Green')).toEqual([['blank.mp4', 3], ['missing.mp4', 0]]);
  });

  it("never shows another choice's video, even when the choice has none of its own", () => {
    expect(pick([v('grey', 2, 'Grey')], 'Bottle Green')).toEqual([]);
    expect(pick([v('grey', 2, 'Grey')], 'Black')).toEqual([]);
  });

  it('shows every video in its place when nothing is chosen', () => {
    expect(pick(both, null)).toEqual([['grey.mp4', 2], ['green.mp4', 5]]);
  });

  it('is empty for a product with no videos', () => {
    expect(videosFor(undefined, bag, bag, 'Grey')).toEqual([]);
  });
});
