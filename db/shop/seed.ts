import { HEADERS, IMAGE_ORIGIN, type Tabs } from './parse.js';

// KAN-48: the first "PranaVeda – Shop Library", built once from skido2.com's
// public product list (WooCommerce Store API) so 38 products aren't typed by
// hand. After that the sheet is the source of truth and this isn't run again.
// Pure: the fetching, photos and file writing are in seed-from-skido2.ts.
//
// skido2.com's prices can't be trusted as they are: some are $0 and some are
// rupee amounts labelled as dollars. So every product starts hidden with no
// stock, each price is copied as listed, and a Review tab lists what to check
// before a product is switched on.

export interface StorePrices {
  price: string;
  regular_price: string;
  sale_price: string;
  currency_minor_unit: number;
}

export interface StoreProduct {
  id: number;
  name: string;
  slug: string;
  type: string; // simple, variable…
  sku: string;
  description: string;
  short_description: string;
  prices: StorePrices;
  images: { src: string; alt: string }[];
  categories: { name: string }[];
  // has_variations: the list is something to choose from (Size, Colour), not a fact (Material).
  attributes: { name: string; has_variations?: boolean; terms: { name: string; slug: string }[] }[];
  variations: { id: number; attributes: { name: string; value: string }[] }[];
}

export interface StoreVariation {
  id: number;
  sku: string;
  prices: StorePrices;
  is_in_stock: boolean;
}

export interface PhotoJob {
  source: string; // on skido2.com
  key: string; // R2 key, e.g. shop/leo-block-style-yoga-bag-1.webp
}

export interface ReviewRow {
  product_id: string;
  sku?: string;
  issue: string;
}

export interface Seed {
  tabs: Tabs; // Categories, Products, Variants, Images, Review
  photos: PhotoJob[];
  review: ReviewRow[];
}

export const MAX_PHOTOS = 8;

// Above this a price is almost certainly rupees, not dollars.
const PRICE_TO_CHECK = 250;

export const CATEGORIES = [
  { id: 'bags', name: 'Yoga bags' },
  { id: 'accessories', name: 'Accessories' },
  { id: 'clothes', name: 'Clothes' },
  { id: 'ayurveda', name: 'Ayurveda' },
] as const;
type CategoryId = (typeof CATEGORIES)[number]['id'];

// skido2.com's categories → ours. When a product maps to more than one, the
// earlier one in PRIORITY wins (a rain cover is in Yoga bags and Accessories).
const STORE_CATEGORIES: Record<string, CategoryId> = {
  'yoga bags': 'bags',
  'block yoga bag': 'bags',
  'basic yoga bags': 'bags',
  'double block bag': 'bags',
  'for travellers': 'bags',
  'yoga accessories': 'accessories',
  'rain covers for yoga bags': 'accessories',
  'eye pillows': 'accessories',
  'yoga bolster': 'accessories',
  'yoga mats': 'accessories',
  'yoga block': 'accessories',
  'yoga belt': 'accessories',
  'yoga journals': 'accessories',
  clothes: 'clothes',
  't-shirts': 'clothes',
  ayurveda: 'ayurveda',
  'daily ayur kit': 'ayurveda',
};
const PRIORITY: CategoryId[] = ['ayurveda', 'clothes', 'accessories', 'bags'];

// Clothing sizes in wearing order; skido2.com lists them alphabetically
// (and sometimes as 2L / 3L for 2XL / 3XL).
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '2L', 'XXL', '3XL', '3L', 'XXXL', '4XL'];
const sizeRank = (name: string) => {
  const i = SIZE_ORDER.indexOf(name.trim().toUpperCase());
  return i < 0 ? SIZE_ORDER.length : i;
};

// Lists on a product without real options that are still choices: two or
// more terms, marked as variations. One option per combination, in order.
function listedChoices(p: StoreProduct): { label: string; key: string }[] {
  const lists = p.attributes
    .filter((a) => a.has_variations && a.terms.length > 1)
    .map((a) => [...a.terms].sort((x, y) => sizeRank(decodeEntities(x.name)) - sizeRank(decodeEntities(y.name))));
  if (!lists.length) return [];
  return lists.reduce<{ label: string; key: string }[]>(
    (combos, terms) =>
      combos.flatMap((c) =>
        terms.map((t) => {
          const name = decodeEntities(t.name).trim();
          const slug = productId(t.slug || name);
          return { label: c.label ? `${c.label} / ${name}` : name, key: c.key ? `${c.key}-${slug}` : slug };
        })
      ),
    [{ label: '', key: '' }]
  );
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', hellip: '…', prime: '′', Prime: '″', times: '×', deg: '°', bull: '•',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return NAMED[code] ?? whole;
  });
}

// A WooCommerce description → plain lines, list items as "• ".
export function plainText(html: string): string {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|ul|ol|div|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(text)
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .filter((line) => line && line !== '•')
    .join('\n');
}

const productId = (slug: string) =>
  decodeURIComponent(slug)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// A store amount (in its minor units) → what the sheet's price column takes.
function dollars(amount: string, minorUnit: number): number {
  const n = Number(amount);
  return Number.isFinite(n) ? n / 10 ** minorUnit : 0;
}
const asCell = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function categoryOf(p: StoreProduct): { id?: CategoryId; unknown: string[] } {
  const names = p.categories.map((c) => decodeEntities(c.name));
  const mapped = new Set(names.map((n) => STORE_CATEGORIES[n.toLowerCase()]).filter(Boolean));
  const unknown = names.filter((n) => !STORE_CATEGORIES[n.toLowerCase()]);
  return { id: PRIORITY.find((c) => mapped.has(c)), unknown };
}

export function buildSeed(products: StoreProduct[], variations: Record<number, StoreVariation>): Seed {
  const rows = { Products: [] as string[][], Variants: [] as string[][], Images: [] as string[][] };
  const review: ReviewRow[] = [];
  const photos: PhotoJob[] = [];
  const usedIds = new Set<string>();

  products.forEach((p, index) => {
    const name = decodeEntities(p.name).trim();
    let id = productId(p.slug) || `product-${p.id}`;
    if (usedIds.has(id)) id = `${id}-${p.id}`;

    const category = categoryOf(p);
    if (!category.id) {
      review.push({ product_id: id, issue: `Left out: no PranaVeda category for skido2.com's ${category.unknown.join(', ') || 'missing'} category.` });
      return;
    }
    usedIds.add(id);
    rows.Products.push([id, name, category.id, plainText(p.description || p.short_description), 'No', String(index + 1)]);

    const variant = (sku: string, option: string, supplierSku: string, prices: StorePrices) => {
      const price = dollars(prices.price, prices.currency_minor_unit);
      const regular = dollars(prices.regular_price, prices.currency_minor_unit);
      if (price <= 0) {
        review.push({ product_id: id, sku, issue: `No price on skido2.com${option ? ` for ${option}` : ''}: add a Variants row with our price.` });
        return;
      }
      if (price > PRICE_TO_CHECK) review.push({ product_id: id, sku, issue: `Price ${asCell(price)} looks like rupees, not dollars: set our price.` });
      const compareAt = regular > price ? asCell(regular) : '';
      rows.Variants.push([sku, id, option, asCell(price), compareAt, '0', '', supplierSku.trim(), '', 'Yes']);
    };

    if (p.type === 'variable' && p.variations.length) {
      for (const v of p.variations) {
        const detail = variations[v.id];
        const option = v.attributes
          .map((a) => p.attributes.find((pa) => pa.name === a.name)?.terms.find((t) => t.slug === a.value)?.name ?? a.value)
          .filter(Boolean)
          .join(' / ');
        if (!detail) {
          review.push({ product_id: id, sku: `PV-${v.id}`, issue: `Couldn't read option ${option} from skido2.com.` });
          continue;
        }
        variant(`PV-${v.id}`, option, detail.sku, detail.prices);
      }
    } else {
      const choices = listedChoices(p);
      if (choices.length) {
        for (const c of choices) variant(`PV-${p.id}-${c.key}`, c.label, p.sku, p.prices);
        review.push({ product_id: id, issue: `skido2.com lists choices without setting them up as options; made ${choices.length} options at the same price.` });
      } else {
        variant(`PV-${p.id}`, '', p.sku, p.prices);
      }
    }

    if (p.images.length > MAX_PHOTOS) review.push({ product_id: id, issue: `Kept the first ${MAX_PHOTOS} of ${p.images.length} photos.` });
    if (!p.images.length) review.push({ product_id: id, issue: 'No photo on skido2.com.' });
    p.images.slice(0, MAX_PHOTOS).forEach((image, i) => {
      const key = `shop/${id}-${i + 1}.webp`;
      const alt = decodeEntities(image.alt ?? '').trim() || (i === 0 ? name : `${name}, photo ${i + 1}`);
      photos.push({ source: image.src, key });
      rows.Images.push([id, `${IMAGE_ORIGIN}${key}`, alt, String(i + 1)]);
    });
  });

  const tabs: Tabs = {
    Categories: [[...HEADERS.Categories], ...CATEGORIES.map((c, i) => [c.id, c.name, String(i + 1)])],
    Products: [[...HEADERS.Products], ...rows.Products],
    Variants: [[...HEADERS.Variants], ...rows.Variants],
    Images: [[...HEADERS.Images], ...rows.Images],
    Review: [['product_id', 'sku', 'issue'], ...review.map((r) => [r.product_id, r.sku ?? '', r.issue])],
  };
  return { tabs, photos, review };
}
