import type { Express } from 'express';
import { asc, eq, inArray } from 'drizzle-orm';
import { getDb, schema } from './db.js';
import { IMAGE_ORIGIN, isVideoUrl } from '../../db/shop/parse.js';
import { reservationsOpen, reserveMode, reserveUntil } from './shopMode.js';

// PranaVeda's own store (KAN-38). GET /api/shop serves the active products
// from the shop tables, which `npm run shop:import` fills from the Shop
// Library sheet. Customers see prices and whether something is in stock,
// never cost, supplier codes or exact stock counts.

// At or under this many left, a variant shows as "Only a few left".
export const LOW_STOCK = 3;

// Read at most this often per server instance.
const TTL_MS = 60 * 1000;

export type StockState = 'in' | 'low' | 'out';

export const stockState = (onHand: number): StockState => (onHand <= 0 ? 'out' : onHand <= LOW_STOCK ? 'low' : 'in');

export interface ShopRows {
  categories: Pick<typeof schema.shopCategories.$inferSelect, 'id' | 'name' | 'sortOrder'>[];
  products: Pick<typeof schema.shopProducts.$inferSelect, 'id' | 'name' | 'categoryId' | 'description' | 'active' | 'sortOrder'>[];
  variants: (Pick<
    typeof schema.shopVariants.$inferSelect,
    'sku' | 'productId' | 'option' | 'priceCents' | 'compareAtCents' | 'stockOnHand' | 'costCents' | 'supplierSku' | 'active' | 'position'
  > & { heldQuantity?: number })[];
  images: Pick<typeof schema.shopProductImages.$inferSelect, 'productId' | 'position' | 'url' | 'altText' | 'option'>[];
}

export interface PublicVariant {
  sku: string;
  option: string | null;
  priceCents: number;
  compareAtCents: number | null;
  stock: StockState;
}

export interface PublicProduct {
  id: string;
  name: string;
  category: string;
  description: string | null;
  // option: the choice the photo shows (KAN-73), null for every choice.
  images: { url: string; alt: string; option: string | null }[]; // photos only: the cart and the apps use these
  videos?: PublicVideo[]; // KAN-76: the website's Shop tab only
  variants: PublicVariant[];
  stock: StockState; // the best of its variants
}

// A short product video (KAN-76). `at` is how many photos come before it in
// the product's strip; `poster` is its still frame (<name>-poster.webp).
export interface PublicVideo {
  url: string;
  alt: string;
  poster: string;
  at: number;
  option?: string | null; // KAN-81: the choice it shows, as for photos
}

export interface PublicShop {
  categories: { id: string; name: string }[];
  products: PublicProduct[];
}

// What the website gets (?view=web): in reserve mode (KAN-68) also the mode,
// the last day to reserve, and whether reservations are still open.
export interface WebShop extends PublicShop {
  mode?: 'reserve';
  reserveUntil?: string | null;
  reservationsOpen?: boolean;
}

const RANK: Record<StockState, number> = { in: 2, low: 1, out: 0 };

// Local preview only: with SHOP_MEDIA_BASE set (e.g. "/shop-media/"), photos
// are served from the dev server instead of media.pranaveda.app, so products
// can be looked at before their photos are uploaded (server.ts). Never set in
// production.
function mediaUrl(url: string): string {
  const base = process.env.SHOP_MEDIA_BASE;
  return base && url.startsWith(IMAGE_ORIGIN) ? base + url.slice(IMAGE_ORIGIN.length) : url;
}

// Only what the Shop tab shows, picked field by field so nothing private
// rides along.
export function publicShop(rows: ShopRows): PublicShop {
  const products = rows.products
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
    .map((p): PublicProduct => {
      const variants = rows.variants
        .filter((v) => v.productId === p.id && v.active)
        .sort((a, b) => a.position - b.position)
        .map((v) => ({ sku: v.sku, option: v.option, priceCents: v.priceCents, compareAtCents: v.compareAtCents, stock: stockState(v.stockOnHand - (v.heldQuantity ?? 0)) }));
      const images: PublicProduct['images'] = [];
      const videos: PublicVideo[] = [];
      for (const i of rows.images.filter((i) => i.productId === p.id).sort((a, b) => a.position - b.position)) {
        if (isVideoUrl(i.url)) videos.push({ url: mediaUrl(i.url), alt: i.altText, poster: mediaUrl(i.url.replace(/\.mp4$/i, '-poster.webp')), at: images.length, option: i.option ?? null });
        else images.push({ url: mediaUrl(i.url), alt: i.altText, option: i.option ?? null });
      }
      const stock = variants.reduce<StockState>((best, v) => (RANK[v.stock] > RANK[best] ? v.stock : best), 'out');
      return { id: p.id, name: p.name, category: p.categoryId, description: p.description, images, videos, variants, stock };
    });
  const used = new Set(products.map((p) => p.category));
  const categories = rows.categories
    .filter((c) => used.has(c.id))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((c) => ({ id: c.id, name: c.name }));
  return { categories, products };
}

// Active products and everything they need, in four small reads.
export async function loadShopRows(): Promise<ShopRows> {
  const db = getDb();
  const { shopCategories, shopProducts, shopVariants, shopProductImages } = schema;
  const products = await db
    .select({
      id: shopProducts.id,
      name: shopProducts.name,
      categoryId: shopProducts.categoryId,
      description: shopProducts.description,
      active: shopProducts.active,
      sortOrder: shopProducts.sortOrder,
    })
    .from(shopProducts)
    .where(eq(shopProducts.active, true))
    .orderBy(asc(shopProducts.sortOrder));
  const ids = products.map((p) => p.id);
  if (!ids.length) return { categories: [], products, variants: [], images: [] };
  const [categories, variants, images] = await Promise.all([
    db.select({ id: shopCategories.id, name: shopCategories.name, sortOrder: shopCategories.sortOrder }).from(shopCategories),
    db
      .select({
        sku: shopVariants.sku,
        productId: shopVariants.productId,
        option: shopVariants.option,
        priceCents: shopVariants.priceCents,
        compareAtCents: shopVariants.compareAtCents,
        stockOnHand: shopVariants.stockOnHand,
        heldQuantity: shopVariants.heldQuantity,
        costCents: shopVariants.costCents,
        supplierSku: shopVariants.supplierSku,
        active: shopVariants.active,
        position: shopVariants.position,
      })
      .from(shopVariants)
      .where(inArray(shopVariants.productId, ids)),
    db
      .select({ productId: shopProductImages.productId, position: shopProductImages.position, url: shopProductImages.url, altText: shopProductImages.altText, option: shopProductImages.option })
      .from(shopProductImages)
      .where(inArray(shopProductImages.productId, ids)),
  ]);
  return { categories, products, variants, images };
}

// GET /api/shop. A read is reused for a minute. When the database fails, the
// last good copy is served; with no copy yet the answer is 503 and the next
// request tries again.
export function registerShopRoute(app: Express, load: () => Promise<ShopRows> = loadShopRows, now: () => number = Date.now) {
  let copy: { shop: PublicShop; at: number } | undefined;
  app.get('/api/shop', async (req, res) => {
    // KAN-70: while reservations are on, the website reads stock as it is now
    // and nothing caches it, so a reserved item shows as sold out at once.
    const live = reserveMode() && req.query.view === 'web';
    if (live || !copy || now() - copy.at >= TTL_MS) {
      try {
        copy = { shop: publicShop(await load()), at: now() };
      } catch (err) {
        console.error('[shop] could not read the shop tables', err);
        if (!copy) {
          res.setHeader('Cache-Control', 'no-store');
          res.status(503).json({ error: 'The shop is unavailable right now. Please try again shortly.' });
          return;
        }
        // Serve the old copy and wait another minute before asking again.
        copy = { ...copy, at: now() };
      }
    }
    res.setHeader('Cache-Control', live ? 'no-store' : 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
    // KAN-68: in reserve mode only the website (?view=web) gets the products,
    // with the mode and last day; the apps get none, so their Shop tab hides.
    if (!reserveMode()) return void res.json(copy.shop);
    if (req.query.view !== 'web') return void res.json({ categories: [], products: [] });
    const until = reserveUntil();
    res.json({ ...copy.shop, mode: 'reserve', reserveUntil: until, reservationsOpen: reservationsOpen(new Date(now()), until) });
  });
}
