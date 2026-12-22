// Turns the Shop Library sheet (one string grid per tab) into rows for the
// shop tables, checking everything first. Errors block the import; warnings
// are recorded with it. Pure: no files, no database.

import { copyProblems } from './copy.js';
import { photoMatchesOption } from './photoChoice.js';

export type Tabs = Record<string, string[][]>;

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
}

export interface Product {
  id: string;
  name: string;
  categoryId: string;
  description: string | null;
  active: boolean;
  sortOrder: number;
}

export interface Variant {
  sku: string;
  productId: string;
  option: string | null;
  priceCents: number;
  compareAtCents: number | null;
  sheetStock: number; // the sheet's number; see nextStock for what is on hand
  costCents: number | null;
  supplierSku: string | null;
  weightGrams: number | null;
  active: boolean;
  position: number;
}

export interface Image {
  productId: string;
  url: string;
  altText: string;
  position: number;
  option: string | null; // KAN-73: the color (or other choice) the photo shows; null for every choice
}

export interface ShopLibrary {
  categories: Category[];
  products: Product[];
  variants: Variant[];
  images: Image[];
}

export interface ParseResult {
  library: ShopLibrary;
  errors: string[];
  warnings: string[];
}

// The exact headers each tab must have, in order. A renamed or added column
// stops the import until this file is updated, rather than being dropped.
export const HEADERS = {
  Categories: ['category_id', 'name', 'sort_order'],
  Products: ['product_id', 'name', 'category_id', 'description', 'active', 'sort_order'],
  Variants: ['sku', 'product_id', 'option', 'price', 'compare_at_price', 'stock', 'cost', 'supplier_sku', 'weight_grams', 'active'],
  Images: ['product_id', 'url', 'alt_text', 'position', 'option', 'main'],
} as const;

// Columns added later, at the end, that a sheet may still leave out (blank in
// every row): option (KAN-73), then main (KAN-77). A sheet can stop after any
// of them.
const OPTIONAL_LAST: Partial<Record<keyof typeof HEADERS, number>> = { Images: 2 };

// Any tab may have a column headed "preview" (any case) that the import skips.
const PREVIEW = /^preview$/i;

type Tab = keyof typeof HEADERS;
type Row<T extends Tab> = Record<(typeof HEADERS)[T][number], string> & { line: number };

// Photos are served from PranaVeda's own media host, never hot-linked.
export const IMAGE_ORIGIN = 'https://media.pranaveda.app/';

// A row in the Images tab is a photo, or a short .mp4 video (KAN-76) whose
// still frame sits next to it as <name>-poster.webp.
const MEDIA_FILE = /\.(webp|jpe?g|png|mp4)$/i;
export const isVideoUrl = (url: string) => /\.mp4$/i.test(url);

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const YES_NO: Record<string, boolean> = { Yes: true, No: false };

const blank = (s: string) => (s.trim() === '' ? null : s.trim());

// "$52", "52", "52.5", "$1,234.56" → cents. Anything else, zero or negative → null.
export function parsePrice(value: string): number | null {
  const s = value.trim().replace(/^\$/, '');
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ''] = s.replace(/,/g, '').split('.');
  const cents = parseInt(whole, 10) * 100 + parseInt(fraction.padEnd(2, '0'), 10);
  return cents > 0 ? cents : null;
}

const wholeNumber = (value: string): number | null => (/^\d+(\.0+)?$/.test(value.trim()) ? parseInt(value, 10) : null);

// What stock an import leaves on hand. The sheet's number is only applied
// when it changed since the last import (a delivery or a recount), so units
// sold between imports aren't put back.
export function nextStock(existing: { sheetStock: number; stockOnHand: number } | undefined, sheetStock: number): number {
  if (!existing || existing.sheetStock !== sheetStock) return sheetStock;
  return existing.stockOnHand;
}

// KAN-73: feature bullets are plain round bullets (•) on every product. A
// line like "• 🧱 Fits 2 blocks" loses its emoji, and a run of two or more
// lines that each start with an emoji ("🧴 Bottle Pouch – …") becomes round
// bullets. A single emoji line on its own ("🛒 Add to cart now") isn't a list,
// so it's left alone.
const LEADING_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200D|\uFE0F)+\s*/u;

export function roundBullets(description: string): string {
  const lines = description.split('\n');
  const emojiLed = lines.map((line) => LEADING_EMOJI.test(line.trim()));
  return lines
    .map((line, i) => {
      const bullet = line.match(/^(\s*)•\s*(.*)$/);
      if (bullet) return `${bullet[1]}• ${bullet[2].replace(LEADING_EMOJI, '')}`;
      if (emojiLed[i] && (emojiLed[i - 1] || emojiLed[i + 1])) return `• ${line.trim().replace(LEADING_EMOJI, '')}`;
      return line;
    })
    .join('\n');
}

const roundBulletsOrNull = (description: string | null) => (description === null ? null : roundBullets(description));

export function parseShopLibrary(tabs: Tabs): ParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const library: ShopLibrary = { categories: [], products: [], variants: [], images: [] };

  const rows = <T extends Tab>(tab: T): Row<T>[] => {
    const grid = tabs[tab];
    if (!grid) {
      errors.push(`Tab "${tab}" is missing.`);
      return [];
    }
    const expected = HEADERS[tab] as readonly string[];
    // A "preview" column (KAN-79) is only for people looking at the sheet,
    // e.g. =IMAGE(B2) thumbnails, so it can sit anywhere and is skipped.
    const raw = (grid[0] ?? []).map((h) => h.trim());
    const keep = raw.map((_, i) => i).filter((i) => !PREVIEW.test(raw[i]));
    const header = keep.map((i) => raw[i]);
    while (header.length && header[header.length - 1] === '') header.pop(); // blank cells after the last column
    const allowed = Array.from({ length: (OPTIONAL_LAST[tab] ?? 0) + 1 }, (_, k) => expected.slice(0, expected.length - k).join('|'));
    if (!allowed.includes(header.join('|'))) {
      errors.push(`${tab}: columns are [${header.join(', ')}], expected [${expected.join(', ')}].`);
      return [];
    }
    return grid
      .map((cells, i) => ({ cells, line: i + 1 }))
      .slice(1)
      .filter(({ cells }) => cells.some((c) => c.trim() !== ''))
      .map(({ cells, line }) => {
        const row = { line } as Row<T>;
        expected.forEach((h, i) => ((row as Record<string, unknown>)[h] = (cells[keep[i]] ?? '').trim()));
        return row;
      });
  };

  const yesNo = (value: string, where: string): boolean | undefined => {
    if (Object.hasOwn(YES_NO, value)) return YES_NO[value];
    errors.push(`${where}: unknown active "${value}" (expected Yes or No).`);
    return undefined;
  };
  const order = (value: string, where: string, what: string, fallback: number): number => {
    if (value === '') return fallback;
    const n = wholeNumber(value);
    if (n === null) errors.push(`${where}: ${what} "${value}" is not a whole number.`);
    return n ?? fallback;
  };
  const id = (value: string, where: string, what: string, seen: Set<string>): boolean => {
    if (!value) {
      errors.push(`${where}: ${what} is required.`);
      return false;
    }
    if (!ID.test(value)) {
      errors.push(`${where}: ${what} "${value}" must be lower-case letters, digits and single dashes (e.g. leo-block-bag).`);
      return false;
    }
    if (seen.has(value)) {
      errors.push(`${where}: ${what} "${value}" is used twice.`);
      return false;
    }
    seen.add(value);
    return true;
  };

  // Categories
  const categoryIds = new Set<string>();
  for (const r of rows('Categories')) {
    const where = `Categories row ${r.line}`;
    if (!id(r.category_id, where, 'category_id', categoryIds)) continue;
    if (!r.name) errors.push(`${where}: name is required.`);
    library.categories.push({ id: r.category_id, name: r.name, sortOrder: order(r.sort_order, where, 'sort_order', r.line) });
  }

  // Products
  const productIds = new Set<string>();
  for (const r of rows('Products')) {
    const where = `Products row ${r.line}`;
    // Every field is checked even when the id is bad, so one run lists all problems.
    const idOk = id(r.product_id, where, 'product_id', productIds);
    if (!r.name) errors.push(`${where}: name is required.`);
    if (tabs.Categories && !categoryIds.has(r.category_id)) errors.push(`${where}: unknown category "${r.category_id}" (add it to the Categories tab).`);
    const active = yesNo(r.active, where);
    if (!idOk || active === undefined) continue;
    library.products.push({
      id: r.product_id,
      name: r.name,
      categoryId: r.category_id,
      description: roundBulletsOrNull(blank(r.description)),
      active,
      sortOrder: order(r.sort_order, where, 'sort_order', r.line),
    });
  }

  // Variants
  const skus = new Set<string>();
  rows('Variants').forEach((r, i) => {
    const where = `Variants row ${r.line}`;
    if (!r.sku) {
      errors.push(`${where}: sku is required.`);
      return;
    }
    if (skus.has(r.sku)) {
      errors.push(`${where}: sku "${r.sku}" is used twice.`);
      return;
    }
    skus.add(r.sku);
    if (tabs.Products && !productIds.has(r.product_id)) errors.push(`${where}: unknown product "${r.product_id}".`);
    const priceCents = parsePrice(r.price);
    if (priceCents === null) errors.push(`${where}: price "${r.price}" must be an amount above zero, like 52 or 52.50.`);
    let compareAtCents: number | null = null;
    if (r.compare_at_price) {
      compareAtCents = parsePrice(r.compare_at_price);
      if (compareAtCents === null) errors.push(`${where}: compare_at_price "${r.compare_at_price}" must be an amount, like 60.`);
      else if (priceCents !== null && compareAtCents <= priceCents)
        errors.push(`${where}: compare_at_price ${r.compare_at_price} must be more than the price ${r.price} (it's the crossed-out price during a sale).`);
    }
    const sheetStock = wholeNumber(r.stock);
    if (sheetStock === null) errors.push(`${where}: stock "${r.stock}" must be a whole number, 0 or more.`);
    let costCents: number | null = null;
    if (r.cost) {
      costCents = parsePrice(r.cost);
      if (costCents === null) errors.push(`${where}: cost "${r.cost}" must be an amount, like 22.50.`);
    }
    let weightGrams: number | null = null;
    if (r.weight_grams) {
      weightGrams = wholeNumber(r.weight_grams);
      if (weightGrams === null) errors.push(`${where}: weight_grams "${r.weight_grams}" must be a whole number.`);
    }
    const active = yesNo(r.active, where);
    if (priceCents === null || sheetStock === null || active === undefined) return;
    library.variants.push({
      sku: r.sku,
      productId: r.product_id,
      option: blank(r.option),
      priceCents,
      compareAtCents,
      sheetStock,
      costCents,
      supplierSku: blank(r.supplier_sku),
      weightGrams,
      active,
      position: i + 1,
    });
  });

  // Images
  const imageKeys = new Set<string>();
  const seenUrls = new Map<string, number>(); // product#url → first row
  const mains = new Map<string, { line: number; image: Image }[]>(); // product → rows marked main
  for (const r of rows('Images')) {
    const where = `Images row ${r.line}`;
    if (tabs.Products && !productIds.has(r.product_id)) errors.push(`${where}: unknown product "${r.product_id}".`);
    if (!r.url.startsWith(IMAGE_ORIGIN) || /\s/.test(r.url)) errors.push(`${where}: url must be a photo on ${IMAGE_ORIGIN} (got "${r.url}").`);
    else if (!MEDIA_FILE.test(r.url)) errors.push(`${where}: url must end in .webp, .jpg, .png or (for a video) .mp4 (got "${r.url}").`);
    if (!r.alt_text) errors.push(`${where}: alt_text is required (it's what screen readers say).`);
    const position = wholeNumber(r.position);
    if (position === null) {
      errors.push(`${where}: position "${r.position}" must be a whole number.`);
      continue;
    }
    const key = `${r.product_id}#${position}`;
    if (imageKeys.has(key)) errors.push(`${where}: ${r.product_id} already has a photo at position ${position}.`);
    imageKeys.add(key);
    // KAN-73: a photo can belong to one choice, so picking "Bottle Green"
    // shows the green bag. It must name a choice the product has: the whole
    // option ("Bottle Green") or one part of it ("Red" in "S / Red").
    const option = blank(r.option);
    if (option && tabs.Variants) {
      const choices = library.variants.filter((v) => v.productId === r.product_id && v.option).map((v) => v.option as string);
      if (!choices.some((c) => photoMatchesOption(option, c))) {
        errors.push(`${where}: option "${option}" isn't a choice of ${r.product_id} (choices: ${choices.length ? [...new Set(choices)].join(', ') : 'none'}).`);
      }
    }
    // KAN-77: the same file twice shows the same photo twice.
    const urlKey = `${r.product_id}#${r.url}`;
    if (seenUrls.has(urlKey)) warnings.push(`${where}: ${r.product_id} already shows this photo in row ${seenUrls.get(urlKey)} (${r.url}). Delete one of the rows.`);
    else seenUrls.set(urlKey, r.line);
    // KAN-77: "Yes" in main picks the photo the product's card shows.
    const image: Image = { productId: r.product_id, url: r.url, altText: r.alt_text, position, option };
    const main = r.main.trim();
    if (main && !/^yes$/i.test(main)) errors.push(`${where}: main "${main}" must be Yes or blank.`);
    else if (main && isVideoUrl(r.url)) errors.push(`${where}: a video can't be the main photo; mark a photo instead.`);
    else if (main) mains.set(r.product_id, [...(mains.get(r.product_id) ?? []), { line: r.line, image }]);
    library.images.push(image);
  }

  // The main photo goes first: before the lowest position of its product.
  for (const [productId, marked] of mains) {
    if (marked.length > 1) {
      errors.push(`Images rows ${marked.map((m) => m.line).join(', ')}: ${productId} has more than one main photo. Keep Yes on one row.`);
      continue;
    }
    const own = library.images.filter((i) => i.productId === productId);
    marked[0].image.position = Math.min(...own.map((i) => i.position)) - 1;
  }

  // A video can't stand in for the card's photo.
  const withPhoto = new Set(library.images.filter((i) => !isVideoUrl(i.url)).map((i) => i.productId));
  for (const id of new Set(library.images.filter((i) => isVideoUrl(i.url)).map((i) => i.productId))) {
    if (!withPhoto.has(id)) warnings.push(`Product "${id}" has a video but no photo, so its card shows no picture.`);
  }

  // An active product nobody can buy.
  for (const p of library.products) {
    if (p.active && !library.variants.some((v) => v.productId === p.id && v.active)) {
      warnings.push(`Product "${p.id}" is active but has no active variant, so it shows as unavailable.`);
    }
  }

  // KAN-75: product text that breaks the Shop copy guide.
  for (const p of library.products) {
    for (const problem of copyProblems(p.name, p.description)) {
      warnings.push(`Product "${p.id}": the name or description has ${problem}. See db/shop/COPY.md.`);
    }
  }

  return { library, errors, warnings };
}
