import { describe, expect, it } from 'vitest';
import { HEADERS, nextStock, parsePrice, parseShopLibrary, type Tabs } from '../db/shop/parse.js';

// KAN-39: the Shop Library sheet → rows for the shop tables. A tiny sheet in
// the real layout; each test changes only what it is about.
type Cells = Record<string, string>;
const grid = (headers: readonly string[], rows: Cells[]) => [[...headers], ...rows.map((r) => headers.map((h) => r[h] ?? ''))];

const PHOTO = 'https://media.pranaveda.app/shop/leo-block-bag-1.webp';

const variant = (overrides: Cells = {}): Cells => ({
  sku: 'YB3LEO',
  product_id: 'leo-block-bag',
  price: '$52',
  stock: '4',
  active: 'Yes',
  ...overrides,
});

function sheet(over: Partial<Record<keyof typeof HEADERS, Cells[]>> = {}): Tabs {
  const rows: Record<keyof typeof HEADERS, Cells[]> = {
    Categories: [
      { category_id: 'bags', name: 'Yoga bags', sort_order: '1' },
      { category_id: 'clothes', name: 'Clothes', sort_order: '2' },
    ],
    Products: [
      { product_id: 'leo-block-bag', name: 'Leo – Block Style Yoga Bag', category_id: 'bags', description: 'Three pockets.', active: 'Yes', sort_order: '1' },
      { product_id: 'om-tee', name: 'Om T-shirt', category_id: 'clothes', description: '', active: 'Yes', sort_order: '2' },
    ],
    Variants: [
      variant({ cost: '22.50', supplier_sku: 'SK-YB3LEO', weight_grams: '450' }),
      variant({ sku: 'TEE-OM-M', product_id: 'om-tee', option: 'M', price: '25.00', compare_at_price: '30', stock: '0' }),
      variant({ sku: 'TEE-OM-L', product_id: 'om-tee', option: 'L', price: '25', stock: '2' }),
    ],
    Images: [
      { product_id: 'leo-block-bag', url: PHOTO, alt_text: 'Leo bag, front', position: '1' },
      { product_id: 'leo-block-bag', url: 'https://media.pranaveda.app/shop/leo-block-bag-2.webp', alt_text: 'Leo bag, pockets', position: '2' },
    ],
    ...over,
  };
  return Object.fromEntries(Object.entries(rows).map(([tab, r]) => [tab, grid(HEADERS[tab as keyof typeof HEADERS], r)]));
}

describe('Shop Library import', () => {
  it('reads a clean sheet into products, variants, images and categories', () => {
    const { library, errors } = parseShopLibrary(sheet());
    expect(errors).toEqual([]);
    expect(library.categories).toEqual([
      { id: 'bags', name: 'Yoga bags', sortOrder: 1 },
      { id: 'clothes', name: 'Clothes', sortOrder: 2 },
    ]);
    expect(library.products[0]).toEqual({
      id: 'leo-block-bag',
      name: 'Leo – Block Style Yoga Bag',
      categoryId: 'bags',
      description: 'Three pockets.',
      active: true,
      sortOrder: 1,
    });
    expect(library.products[1].description).toBeNull();
    expect(library.variants).toEqual([
      { sku: 'YB3LEO', productId: 'leo-block-bag', option: null, priceCents: 5200, compareAtCents: null, sheetStock: 4, costCents: 2250, supplierSku: 'SK-YB3LEO', weightGrams: 450, active: true, position: 1 },
      { sku: 'TEE-OM-M', productId: 'om-tee', option: 'M', priceCents: 2500, compareAtCents: 3000, sheetStock: 0, costCents: null, supplierSku: null, weightGrams: null, active: true, position: 2 },
      { sku: 'TEE-OM-L', productId: 'om-tee', option: 'L', priceCents: 2500, compareAtCents: null, sheetStock: 2, costCents: null, supplierSku: null, weightGrams: null, active: true, position: 3 },
    ]);
    expect(library.images).toEqual([
      { productId: 'leo-block-bag', url: PHOTO, altText: 'Leo bag, front', position: 1 },
      { productId: 'leo-block-bag', url: 'https://media.pranaveda.app/shop/leo-block-bag-2.webp', altText: 'Leo bag, pockets', position: 2 },
    ]);
  });

  it('stops at a missing tab or a changed column, naming it', () => {
    const tabs = sheet();
    delete tabs.Images;
    tabs.Variants[0][3] = 'price_usd';
    const { errors } = parseShopLibrary(tabs);
    expect(errors).toContain('Tab "Images" is missing.');
    expect(errors.some((e) => e.startsWith('Variants: columns are'))).toBe(true);
  });

  it('lists every problem at once instead of importing part of the sheet', () => {
    const { errors } = parseShopLibrary(
      sheet({
        Products: [
          { product_id: 'leo-block-bag', name: 'Leo', category_id: 'mats', active: 'Yes' },
          { product_id: 'leo-block-bag', name: 'Leo again', category_id: 'bags', active: 'Yes' },
          { product_id: 'Has Spaces', name: 'Bad id', category_id: 'bags', active: 'Maybe' },
        ],
        Variants: [
          variant({ sku: '' }),
          variant({ sku: 'DUP' }),
          variant({ sku: 'DUP' }),
          variant({ sku: 'NEG', price: '-5' }),
          variant({ sku: 'WORDS', price: 'fifty' }),
          variant({ sku: 'ORPHAN', product_id: 'no-such-product' }),
          variant({ sku: 'FRACTION', stock: '2.5' }),
        ],
        Images: [{ product_id: 'leo-block-bag', url: 'https://skido2.com/wp-content/uploads/leo.jpg', alt_text: 'Leo', position: '1' }],
      })
    );
    const has = (text: string) => expect(errors.some((e) => e.includes(text)), `expected an error mentioning "${text}" in:\n${errors.join('\n')}`).toBe(true);
    has('unknown category "mats"');
    has('product_id "leo-block-bag" is used twice');
    has('product_id "Has Spaces"');
    has('unknown active "Maybe"');
    has('sku is required');
    has('sku "DUP" is used twice');
    has('price "-5"');
    has('price "fifty"');
    has('unknown product "no-such-product"');
    has('stock "2.5"');
    has('media.pranaveda.app');
  });

  it('needs alt text on every photo, for screen readers', () => {
    const { errors } = parseShopLibrary(sheet({ Images: [{ product_id: 'leo-block-bag', url: PHOTO, alt_text: '', position: '1' }] }));
    expect(errors.some((e) => e.includes('alt_text'))).toBe(true);
  });

  it('refuses a sale price that is not below the old price', () => {
    for (const compare of ['20', '25']) {
      const { errors } = parseShopLibrary(sheet({ Variants: [variant({ sku: 'TEE', product_id: 'om-tee', price: '25', compare_at_price: compare })] }));
      expect(errors.some((e) => e.includes('compare_at_price')), compare).toBe(true);
    }
  });

  it('warns about an active product nobody can buy', () => {
    const { errors, warnings } = parseShopLibrary(sheet({ Variants: [variant()] }));
    expect(errors).toEqual([]);
    expect(warnings.some((w) => w.includes('om-tee') && w.includes('no active variant'))).toBe(true);
  });

  it('keeps an inactive product in the import, marked inactive', () => {
    const tabs = sheet({
      Products: [
        { product_id: 'leo-block-bag', name: 'Leo', category_id: 'bags', active: 'No' },
        { product_id: 'om-tee', name: 'Om T-shirt', category_id: 'clothes', active: 'Yes' },
      ],
    });
    const { library, errors } = parseShopLibrary(tabs);
    expect(errors).toEqual([]);
    expect(library.products.find((p) => p.id === 'leo-block-bag')?.active).toBe(false);
  });
});

describe('prices', () => {
  it('reads dollars into cents', () => {
    expect(parsePrice('$52')).toBe(5200);
    expect(parsePrice('52.00')).toBe(5200);
    expect(parsePrice('52')).toBe(5200);
    expect(parsePrice('52.5')).toBe(5250);
    expect(parsePrice('$1,234.56')).toBe(123456);
    expect(parsePrice(' 0.99 ')).toBe(99);
  });

  it('refuses anything that is not a plain amount', () => {
    for (const bad of ['', '-5', 'fifty', '52.123', '$', '5 2', '1e3', '0']) expect(parsePrice(bad), bad).toBeNull();
  });
});

describe('stock between imports', () => {
  it('sets stock from the sheet the first time', () => {
    expect(nextStock(undefined, 10)).toBe(10);
  });

  it('keeps sales made since the last import when the sheet cell has not changed', () => {
    // Imported 10, three sold, sheet still says 10.
    expect(nextStock({ sheetStock: 10, stockOnHand: 7 }, 10)).toBe(7);
  });

  it('takes the new number when the sheet cell changed (a delivery or a recount)', () => {
    expect(nextStock({ sheetStock: 10, stockOnHand: 7 }, 20)).toBe(20);
    expect(nextStock({ sheetStock: 10, stockOnHand: 7 }, 5)).toBe(5);
  });
});

// KAN-73: feature bullets show as plain round bullets (•) on every product,
// whatever emoji the sheet used.
describe('product description bullets', () => {
  const describedAs = (description: string) =>
    parseShopLibrary(sheet({
      Products: [{ product_id: 'leo-block-bag', name: 'Leo', category_id: 'bags', description, active: 'Yes', sort_order: '1' }],
      Variants: [variant()],
      Images: [],
    })).library.products[0].description;

  it('drops an emoji after a round bullet', () => {
    expect(describedAs('Features:\n• 🧱 Fits 2 blocks\n• 🧘 Fits 4mm–10mm mats')).toBe('Features:\n• Fits 2 blocks\n• Fits 4mm–10mm mats');
  });

  it('turns a list of emoji-led lines into round bullets, emojis with a variation selector too', () => {
    expect(describedAs('Why You’ll Love It:\n🧴 Bottle Pouch – Stay hydrated\n🔒 Zipper Pocket – Keys\n🛡️ Injury Prevention – Balance\n⚖️ Weight: 350 gm\nActual colours may vary.*')).toBe(
      'Why You’ll Love It:\n• Bottle Pouch – Stay hydrated\n• Zipper Pocket – Keys\n• Injury Prevention – Balance\n• Weight: 350 gm\nActual colours may vary.*',
    );
  });

  it('leaves a single emoji line that is not a list alone', () => {
    expect(describedAs('Soft and light.\n🛒 Add to cart now.\nActual colours may vary.*')).toBe('Soft and light.\n🛒 Add to cart now.\nActual colours may vary.*');
  });

  it('leaves plain bullets and text without emojis unchanged', () => {
    const plain = 'Block Style offers\n• Bottle pouch\n• Zipper pocket\nFits 2mm–10mm mats';
    expect(describedAs(plain)).toBe(plain);
  });
});
