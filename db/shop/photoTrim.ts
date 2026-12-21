// KAN-77: some shop photos have white strips baked into the file, which show
// as white lines at the sides of a card. This finds them, from raw RGB(A)
// pixels, so `npm run shop:photos` can trim them.
//
// A "bar" is a run of near-white rows or columns at an edge (each line at
// least 95% within a few shades of its own middle color, and that color near
// white). Two kinds of photo come out of it:
// - A photo with a real background (a wall, the sea) keeps everything but a
//   thin bar: at most 8% of the width or height on each side, so a bright sky
//   is never cut.
// - A product shot on plain white (white on two or more sides, each over 4%)
//   is trimmed to the product and then placed in the middle of a white square
//   with a small margin, so it fills the card without being cropped.

export interface Pixels {
  data: Uint8Array | Uint8ClampedArray; // row by row, `channels` bytes a pixel
  width: number;
  height: number;
  channels: number; // 3 (RGB) or 4 (RGBA)
}

export interface TrimPlan {
  crop: { left: number; top: number; width: number; height: number };
  studio: boolean; // a product on plain white: pad to a white square
  square?: number; // the white square's side, for a studio shot
}

const NEAR = 10; // shades from the line's middle color
const WHITE = 248; // the middle color's average must be at least this

type Side = 'left' | 'right' | 'top' | 'bottom';

function lineIsWhiteBar(px: Pixels, side: Side, n: number): boolean {
  const { data, width, height, channels } = px;
  const count = side === 'left' || side === 'right' ? height : width;
  const at = (i: number) => {
    const x = side === 'left' ? n : side === 'right' ? width - 1 - n : i;
    const y = side === 'top' ? n : side === 'bottom' ? height - 1 - n : i;
    const o = (y * width + x) * channels;
    return [data[o], data[o + 1], data[o + 2]];
  };
  const median = [0, 1, 2].map((c) => {
    const values = Array.from({ length: count }, (_, i) => at(i)[c]).sort((a, b) => a - b);
    return values[count >> 1];
  });
  if ((median[0] + median[1] + median[2]) / 3 < WHITE) return false;
  let near = 0;
  for (let i = 0; i < count; i++) {
    const p = at(i);
    if (Math.abs(p[0] - median[0]) <= NEAR && Math.abs(p[1] - median[1]) <= NEAR && Math.abs(p[2] - median[2]) <= NEAR) near++;
  }
  return near / count >= 0.95;
}

export function whiteBars(px: Pixels): Record<Side, number> {
  const bars = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const side of Object.keys(bars) as Side[]) {
    const limit = Math.floor((side === 'left' || side === 'right' ? px.width : px.height) / 2);
    let n = 0;
    while (n < limit && lineIsWhiteBar(px, side, n)) n++;
    bars[side] = n;
  }
  return bars;
}

// What to do with a photo, or null when it has no bar worth trimming.
export function trimPlan(px: Pixels): TrimPlan | null {
  const { width, height } = px;
  let bars = whiteBars(px);
  const studio = Object.values(bars).filter((n) => n > 0.04 * Math.min(width, height)).length >= 2;
  if (!studio) {
    const keep = (n: number, size: number) => (n <= 0.08 * size ? n : 0);
    bars = { left: keep(bars.left, width), right: keep(bars.right, width), top: keep(bars.top, height), bottom: keep(bars.bottom, height) };
  }
  if (Math.max(...Object.values(bars)) < 3) return null;
  const crop = { left: bars.left, top: bars.top, width: width - bars.left - bars.right, height: height - bars.top - bars.bottom };
  if (crop.width <= 0 || crop.height <= 0) return null; // all white
  return studio ? { crop, studio, square: Math.round(Math.max(crop.width, crop.height) * 1.12) } : { crop, studio };
}
