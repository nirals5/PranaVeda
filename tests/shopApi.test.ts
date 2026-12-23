import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOW_STOCK, publicShop, registerShopRoute, stockState, type ShopRows } from '../api/_lib/shop.js';

// KAN-39: GET /api/shop, what the Shop tab reads. The database is faked.

const product = (id: string, over: Partial<ShopRows['products'][number]> = {}): ShopRows['products'][number] => ({
  id,
  name: id,
  categoryId: 'bags',
  description: null,
  active: true,
  sortOrder: 1,
  ...over,
});
const variant = (sku: string, productId: string, over: Partial<ShopRows['variants'][number]> = {}): ShopRows['variants'][number] => ({
  sku,
  productId,
  option: null,
  priceCents: 5200,
  compareAtCents: null,
  stockOnHand: 10,
  costCents: 2200,
  supplierSku: 'SK-1',
  active: true,
  position: 1,
  ...over,
});

const rows = (): ShopRows => ({
  categories: [
    { id: 'clothes', name: 'Clothes', sortOrder: 2 },
    { id: 'bags', name: 'Yoga bags', sortOrder: 1 },
    { id: 'empty', name: 'Nothing here', sortOrder: 3 },
  ],
  products: [
    product('om-tee', { categoryId: 'clothes', sortOrder: 2, description: 'Soft cotton.' }),
    product('leo-bag', { sortOrder: 1 }),
    product('old-bag', { active: false }),
    product('sold-out-bag', { sortOrder: 3 }),
  ],
  variants: [
    variant('TEE-M', 'om-tee', { option: 'M', priceCents: 2500, compareAtCents: 3000, stockOnHand: 2, position: 1 }),
    variant('TEE-L', 'om-tee', { option: 'L', priceCents: 2500, compareAtCents: 3000, stockOnHand: 0, position: 2 }),
    variant('TEE-XL', 'om-tee', { option: 'XL', active: false, position: 3 }),
    variant('LEO', 'leo-bag'),
    variant('OLD', 'old-bag'),
    variant('GONE', 'sold-out-bag', { stockOnHand: 0 }),
  ],
  images: [
    { productId: 'leo-bag', position: 2, url: 'https://media.pranaveda.app/shop/leo-2.webp', altText: 'Leo, side', option: null },
    { productId: 'leo-bag', position: 1, url: 'https://media.pranaveda.app/shop/leo-1.webp', altText: 'Leo, front', option: null },
    { productId: 'om-tee', position: 1, url: 'https://media.pranaveda.app/shop/om-tee-l.webp', altText: 'Om T-shirt, size L', option: 'L' },
  ],
});

describe('stock state', () => {
  it('says in stock, low or out, never the exact count', () => {
    expect(stockState(0)).toBe('out');
    expect(stockState(-1)).toBe('out');
    expect(stockState(1)).toBe('low');
    expect(stockState(LOW_STOCK)).toBe('low');
    expect(stockState(LOW_STOCK + 1)).toBe('in');
  });
});

describe('the public shop', () => {
  it('lists only active products, in sheet order, with their photos in order', () => {
    const shop = publicShop(rows());
    expect(shop.products.map((p) => p.id)).toEqual(['leo-bag', 'om-tee', 'sold-out-bag']);
    expect(shop.products[0].images).toEqual([
      { url: 'https://media.pranaveda.app/shop/leo-1.webp', alt: 'Leo, front', option: null },
      { url: 'https://media.pranaveda.app/shop/leo-2.webp', alt: 'Leo, side', option: null },
    ]);
  });

  it('says which choice a photo shows (KAN-73)', () => {
    const tee = publicShop(rows()).products.find((p) => p.id === 'om-tee')!;
    expect(tee.images).toEqual([{ url: 'https://media.pranaveda.app/shop/om-tee-l.webp', alt: 'Om T-shirt, size L', option: 'L' }]);
  });

  it('sends videos apart from photos, with their poster and place in the strip (KAN-76)', () => {
    const r = rows();
    r.images = [
      { productId: 'leo-bag', position: 1, url: 'https://media.pranaveda.app/shop/leo-1.webp', altText: 'Leo, front', option: null },
      { productId: 'leo-bag', position: 2, url: 'https://media.pranaveda.app/videos/leo.mp4', altText: 'Leo, packed for class', option: null },
      { productId: 'leo-bag', position: 3, url: 'https://media.pranaveda.app/shop/leo-2.webp', altText: 'Leo, side', option: null },
    ];
    const leo = publicShop(r).products[0];
    expect(leo.images).toEqual([
      { url: 'https://media.pranaveda.app/shop/leo-1.webp', alt: 'Leo, front', option: null },
      { url: 'https://media.pranaveda.app/shop/leo-2.webp', alt: 'Leo, side', option: null },
    ]);
    expect(leo.videos).toEqual([
      { url: 'https://media.pranaveda.app/videos/leo.mp4', alt: 'Leo, packed for class', poster: 'https://media.pranaveda.app/videos/leo-poster.webp', at: 1, option: null },
    ]);
    // KAN-81: a video says which choice it shows, like a photo.
    r.images[1].option = 'Grey';
    expect(publicShop(r).products[0].videos![0].option).toBe('Grey');
    expect(publicShop(r).products.find((p) => p.id === 'om-tee')!.videos).toEqual([]);
    vi.stubEnv('SHOP_MEDIA_BASE', '/shop-media/');
    try {
      expect(publicShop(r).products[0].videos![0]).toMatchObject({ url: '/shop-media/videos/leo.mp4', poster: '/shop-media/videos/leo-poster.webp' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('gives prices in cents, sale prices, and options in order, leaving out inactive ones', () => {
    const tee = publicShop(rows()).products.find((p) => p.id === 'om-tee')!;
    expect(tee.description).toBe('Soft cotton.');
    expect(tee.variants).toEqual([
      { sku: 'TEE-M', option: 'M', priceCents: 2500, compareAtCents: 3000, stock: 'low' },
      { sku: 'TEE-L', option: 'L', priceCents: 2500, compareAtCents: 3000, stock: 'out' },
    ]);
    expect(tee.stock).toBe('low');
  });

  it('doesn’t count units held by someone’s open checkout (KAN-50)', () => {
    const r = rows();
    r.variants = r.variants.map((v) => (v.sku === 'LEO' ? { ...v, stockOnHand: 3, heldQuantity: 3 } : v));
    expect(publicShop(r).products.find((p) => p.id === 'leo-bag')!.stock).toBe('out');
  });

  it('marks a product out of stock when no option can be bought', () => {
    expect(publicShop(rows()).products.find((p) => p.id === 'sold-out-bag')!.stock).toBe('out');
  });

  it('never sends cost, supplier codes or exact stock', () => {
    const json = JSON.stringify(publicShop(rows()));
    for (const secret of ['cost', 'supplier', 'SK-1', 'stockOnHand', '2200']) expect(json).not.toContain(secret);
  });

  it('serves photos from a local folder only when SHOP_MEDIA_BASE is set (local preview)', () => {
    const leo = () => publicShop(rows()).products[0].images[0].url;
    expect(leo()).toBe('https://media.pranaveda.app/shop/leo-1.webp');
    vi.stubEnv('SHOP_MEDIA_BASE', '/shop-media/');
    try {
      expect(leo()).toBe('/shop-media/shop/leo-1.webp');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('lists only categories that have something in them, in order', () => {
    expect(publicShop(rows()).categories).toEqual([
      { id: 'bags', name: 'Yoga bags' },
      { id: 'clothes', name: 'Clothes' },
    ]);
  });
});

describe('GET /api/shop', () => {
  const appWith = (load: () => Promise<ShopRows>, now?: () => number) => {
    const app = express();
    registerShopRoute(app, load, now);
    return app;
  };

  it('serves the shop with a short public cache', async () => {
    const res = await request(appWith(async () => rows())).get('/api/shop');
    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(3);
    expect(res.headers['cache-control']).toMatch(/public/);
    expect(res.headers['cache-control']).toMatch(/max-age=\d+/);
  });

  it('reads the database at most once a minute', async () => {
    let t = 0;
    const load = vi.fn(async () => rows());
    const app = appWith(load, () => t);
    await request(app).get('/api/shop');
    t += 30_000;
    await request(app).get('/api/shop');
    expect(load).toHaveBeenCalledTimes(1);
    t += 31_000;
    await request(app).get('/api/shop');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps serving the last good copy when the database fails', async () => {
    let t = 0;
    let fail = false;
    const app = appWith(async () => {
      if (fail) throw new Error('database down');
      return rows();
    }, () => t);
    await request(app).get('/api/shop');
    fail = true;
    t += 120_000;
    const res = await request(app).get('/api/shop');
    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(3);
  });

  it('answers 503 without a copy, and tries again on the next request', async () => {
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error('database down');
      return rows();
    });
    const app = appWith(load);
    const res = await request(app).get('/api/shop');
    expect(res.status).toBe(503);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.body.error).toBeTruthy();
    fail = false;
    expect((await request(app).get('/api/shop')).status).toBe(200);
  });
});

// KAN-68: Christmas reservations. In reserve mode only the website, which
// asks for ?view=web, gets the products; the apps' plain request gets none,
// so their Shop tab stays hidden.
describe('GET /api/shop in reserve mode', () => {
  afterEach(() => vi.unstubAllEnvs());
  const appWith = (now = () => Date.parse('2026-12-16T18:00:00Z')) => {
    const app = express();
    registerShopRoute(app, async () => rows(), now);
    return app;
  };

  it('gives the apps no products', async () => {
    vi.stubEnv('SHOP_MODE', 'reserve');
    const res = await request(appWith()).get('/api/shop');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ categories: [], products: [] });
  });

  it('gives the website the products, the mode and the last day', async () => {
    vi.stubEnv('SHOP_MODE', 'reserve');
    vi.stubEnv('SHOP_RESERVE_UNTIL', '2026-12-20');
    const res = await request(appWith()).get('/api/shop?view=web');
    expect(res.body.products).toHaveLength(3);
    expect(res.body).toMatchObject({ mode: 'reserve', reserveUntil: '2026-12-20', reservationsOpen: true });
    const late = await request(appWith(() => Date.parse('2026-12-21T09:00:00Z'))).get('/api/shop?view=web');
    expect(late.body.reservationsOpen).toBe(false);
  });

  it('is today’s shop for everyone with the switch off', async () => {
    vi.stubEnv('SHOP_MODE', '');
    const app = appWith();
    const plain = await request(app).get('/api/shop');
    const web = await request(app).get('/api/shop?view=web');
    expect(plain.body.products).toHaveLength(3);
    expect(web.body).toEqual(plain.body);
    expect(web.body.mode).toBeUndefined();
  });

  // KAN-70: while reservations are on, the website must see stock as it is
  // now, so a reserved item shows as sold out straight away.
  describe('live stock for the website (KAN-70)', () => {
    const liveApp = (load: () => Promise<ShopRows>) => {
      let t = Date.parse('2026-12-16T18:00:00Z');
      const app = express();
      registerShopRoute(app, load, () => (t += 1000));
      return app;
    };

    it('is never cached', async () => {
      vi.stubEnv('SHOP_MODE', 'reserve');
      const res = await request(liveApp(async () => rows())).get('/api/shop?view=web');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toMatch(/no-store/);
      expect(res.headers['cache-control']).not.toMatch(/public|max-age/);
    });

    it('reads the database on every request, so a reservation shows at once', async () => {
      vi.stubEnv('SHOP_MODE', 'reserve');
      let leo = 1;
      const load = vi.fn(async () => {
        const r = rows();
        r.variants = r.variants.map((v) => (v.sku === 'LEO' ? { ...v, stockOnHand: leo } : v));
        return r;
      });
      const app = liveApp(load);
      const before = await request(app).get('/api/shop?view=web');
      expect(before.body.products.find((p: { id: string }) => p.id === 'leo-bag').stock).not.toBe('out');
      leo = 0;
      const after = await request(app).get('/api/shop?view=web');
      expect(load).toHaveBeenCalledTimes(2);
      expect(after.body.products.find((p: { id: string }) => p.id === 'leo-bag').stock).toBe('out');
    });

    it('falls back to the last good copy when the database fails, or 503 with none', async () => {
      vi.stubEnv('SHOP_MODE', 'reserve');
      let fail = false;
      const app = liveApp(async () => {
        if (fail) throw new Error('database down');
        return rows();
      });
      await request(app).get('/api/shop?view=web');
      fail = true;
      const old = await request(app).get('/api/shop?view=web');
      expect(old.status).toBe(200);
      expect(old.body.products).toHaveLength(3);
      expect(old.headers['cache-control']).toMatch(/no-store/);

      const empty = await request(
        liveApp(async () => {
          throw new Error('database down');
        })
      ).get('/api/shop?view=web');
      expect(empty.status).toBe(503);
    });

    it('keeps the short cache for the apps’ plain request', async () => {
      vi.stubEnv('SHOP_MODE', 'reserve');
      const res = await request(liveApp(async () => rows())).get('/api/shop');
      expect(res.headers['cache-control']).toMatch(/public/);
      expect(res.headers['cache-control']).toMatch(/max-age=\d+/);
    });
  });
});
