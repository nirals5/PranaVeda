import { describe, expect, it } from 'vitest';
import { trimPlan, whiteBars, type Pixels } from '../db/shop/photoTrim.js';

// KAN-77: white strips baked into a photo show as white lines on its card.
// Photos are drawn here as small RGB grids: a "scene" of mid-grey noise, with
// white painted where a test says.
function photo(width: number, height: number, white: (x: number, y: number) => boolean): Pixels {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = white(x, y) ? 255 : 90 + ((x * 7 + y * 13) % 60);
      data.set([v, v, v], (y * width + x) * 3);
    }
  return { data, width, height, channels: 3 };
}

describe('white bars on shop photos', () => {
  it('finds a thin white strip down one side of a photo with a real background', () => {
    const px = photo(100, 120, (x) => x < 4);
    expect(whiteBars(px)).toEqual({ left: 4, right: 0, top: 0, bottom: 0 });
    expect(trimPlan(px)).toEqual({ crop: { left: 4, top: 0, width: 96, height: 120 }, studio: false });
  });

  it('leaves a photo with no bar alone', () => {
    expect(trimPlan(photo(80, 80, () => false))).toBeNull();
  });

  it('never cuts a wide bright band off a photo with a real background, such as a white sky', () => {
    expect(trimPlan(photo(100, 100, (_, y) => y < 20))).toBeNull();
  });

  it('trims a product on plain white and puts it on a white square', () => {
    // A 40×60 product in the middle of a 100×100 white photo.
    const plan = trimPlan(photo(100, 100, (x, y) => x < 30 || x >= 70 || y < 20 || y >= 80));
    expect(plan).toEqual({ crop: { left: 30, top: 20, width: 40, height: 60 }, studio: true, square: 67 });
  });

  it('does not count a pale wall as a bar', () => {
    const wall = photo(60, 60, () => false);
    for (let i = 0; i < wall.data.length; i++) wall.data[i] = 215 + (i % 9); // light grey, not white
    expect(trimPlan(wall)).toBeNull();
  });
});
