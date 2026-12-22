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
      { productId: 'leo-block-bag', url: PHOTO, altText: 'Leo bag, front', position: 1, option: null },
      { productId: 'leo-block-bag', url: 'https://media.pranaveda.app/shop/leo-block-bag-2.webp', altText: 'Leo bag, pockets', position: 2, option: null },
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

  it('takes a short .mp4 video in the Images tab, on the media host (KAN-76)', () => {
    const video = 'https://media.pranaveda.app/videos/leo-block-bag.mp4';
    const { library, errors, warnings } = parseShopLibrary(
      sheet({
        Images: [
          { product_id: 'leo-block-bag', url: PHOTO, alt_text: 'Leo bag, front', position: '1' },
          { product_id: 'leo-block-bag', url: video, alt_text: 'Leo bag, packed for class', position: '2' },
        ],
      })
    );
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(library.images.map((i) => i.url)).toEqual([PHOTO, video]);
  });

  it('refuses media the website can’t show, like a .mov video (KAN-76)', () => {
    const { errors } = parseShopLibrary(
      sheet({ Images: [{ product_id: 'leo-block-bag', url: 'https://media.pranaveda.app/videos/leo.mov', alt_text: 'Leo', position: '1' }] })
    );
    expect(errors.some((e) => e.includes('.mp4'))).toBe(true);
  });

  it('warns when a product has a video but no photo for its card (KAN-76)', () => {
    const { errors, warnings } = parseShopLibrary(
      sheet({ Images: [{ product_id: 'leo-block-bag', url: 'https://media.pranaveda.app/videos/leo.mp4', alt_text: 'Leo', position: '1' }] })
    );
    expect(errors).toEqual([]);
    expect(warnings.some((w) => w.includes('leo-block-bag') && w.includes('photo'))).toBe(true);
  });

  it('needs alt text on every photo, for screen readers', () => {
    const { errors } = parseShopLibrary(sheet({ Images: [{ product_id: 'leo-block-bag', url: PHOTO, alt_text: '', position: '1' }] }));
    expect(errors.some((e) => e.includes('alt_text'))).toBe(true);
  });

  // KAN-73: a photo can show one choice, so picking a color shows it.
  describe('photo option column', () => {
    const tee = (option: string) => ({ product_id: 'om-tee', url: 'https://media.pranaveda.app/shop/om-tee-1.webp', alt_text: 'Om T-shirt', position: '1', option });

    it('tags a photo with a choice the product has', () => {
      const { library, errors } = parseShopLibrary(sheet({ Images: [tee('L')] }));
      expect(errors).toEqual([]);
      expect(library.images[0].option).toBe('L');
    });

    it('matches one part of a combined option, like Red in "S / Red"', () => {
      const { errors } = parseShopLibrary(
        sheet({
          Variants: [variant(), variant({ sku: 'TEE-S-RED', product_id: 'om-tee', option: 'S / Red' })],
          Images: [tee('red')],
        })
      );
      expect(errors).toEqual([]);
    });

    it('refuses a color the product does not have, listing its choices', () => {
      const { errors } = parseShopLibrary(sheet({ Images: [tee('Bottle Green')] }));
      expect(errors).toContain('Images row 2: option "Bottle Green" isn\'t a choice of om-tee (choices: M, L).');
    });

    it('still imports a sheet without the option column', () => {
      const tabs = sheet();
      tabs.Images = tabs.Images.map((row) => row.slice(0, 4));
      const { library, errors } = parseShopLibrary(tabs);
      expect(errors).toEqual([]);
      expect(library.images.map((i) => i.option)).toEqual([null, null]);
    });
  });

  // KAN-77: Niral picks each product's main photo in the sheet, and the
  // dry run catches the same photo listed twice.
  describe('main photo column', () => {
    const leo = (n: number, extra: Cells = {}) => ({ product_id: 'leo-block-bag', url: `https://media.pranaveda.app/shop/leo-block-bag-${n}.webp`, alt_text: `Leo ${n}`, position: String(n), ...extra });

    it('puts the photo marked Yes first', () => {
      const { library, errors } = parseShopLibrary(sheet({ Images: [leo(1), leo(2), leo(3, { main: 'Yes' })] }));
      expect(errors).toEqual([]);
      const sorted = [...library.images].sort((x, y) => x.position - y.position).map((i) => i.altText);
      expect(sorted).toEqual(['Leo 3', 'Leo 1', 'Leo 2']);
    });

    it('takes yes in any case, and leaves the order alone when no row is marked', () => {
      expect(parseShopLibrary(sheet({ Images: [leo(1), leo(2, { main: 'yes' })] })).errors).toEqual([]);
      const { library } = parseShopLibrary(sheet({ Images: [leo(1), leo(2)] }));
      expect(library.images.map((i) => i.position)).toEqual([1, 2]);
    });

    it('refuses two main photos for one product, a video, or another word', () => {
      expect(parseShopLibrary(sheet({ Images: [leo(1, { main: 'Yes' }), leo(2, { main: 'Yes' })] })).errors).toContain(
        'Images rows 2, 3: leo-block-bag has more than one main photo. Keep Yes on one row.'
      );
      const video = { product_id: 'leo-block-bag', url: 'https://media.pranaveda.app/videos/leo.mp4', alt_text: 'Leo video', position: '2', main: 'Yes' };
      expect(parseShopLibrary(sheet({ Images: [leo(1), video] })).errors).toContain("Images row 3: a video can't be the main photo; mark a photo instead.");
      expect(parseShopLibrary(sheet({ Images: [leo(1, { main: 'first' })] })).errors).toContain('Images row 2: main "first" must be Yes or blank.');
    });

    it('still imports a sheet without the main column', () => {
      const tabs = sheet();
      tabs.Images = tabs.Images.map((row) => row.slice(0, 5));
      expect(parseShopLibrary(tabs).errors).toEqual([]);
    });

    it('reads a Google Sheets export with blank columns after the last one', () => {
      const tabs = sheet();
      tabs.Images = tabs.Images.map((row) => [...row.slice(0, 4), '', '', '', '']);
      expect(parseShopLibrary(tabs).errors).toEqual([]);
    });

    it('warns when a product lists the same photo twice', () => {
      const { warnings } = parseShopLibrary(sheet({ Images: [leo(1), { ...leo(1), position: '2' }] }));
      expect(warnings).toContain(`Images row 3: leo-block-bag already shows this photo in row 2 (${PHOTO}). Delete one of the rows.`);
    });

    // KAN-79: a thumbnail column for people, e.g. =IMAGE(B2), is skipped.
    it('skips a preview column wherever it sits', () => {
      const tabs = sheet({ Images: [leo(1), leo(2, { main: 'Yes' })] });
      const withPreview = (at: number, label: string) => tabs.Images.map((row, i) => [...row.slice(0, at), i === 0 ? label : '', ...row.slice(at)]);
      for (const [at, label] of [[2, 'preview'], [0, 'Preview'], [6, 'PREVIEW']] as const) {
        const { library, errors } = parseShopLibrary({ ...tabs, Images: withPreview(at, label) });
        expect(errors).toEqual([]);
        const first = [...library.images].sort((x, y) => x.position - y.position)[0];
        expect(first.altText).toBe('Leo 2');
        expect(first.url).toBe('https://media.pranaveda.app/shop/leo-block-bag-2.webp');
      }
    });

    it('still refuses any other extra column', () => {
      const tabs = sheet();
      tabs.Images = tabs.Images.map((row, i) => [...row.slice(0, 2), i === 0 ? 'thumbnail' : '', ...row.slice(2)]);
      expect(parseShopLibrary(tabs).errors[0]).toMatch(/^Images: columns are \[product_id, url, thumbnail/);
    });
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

// KAN-75: the dry run flags product text that breaks the Shop copy guide
// (db/shop/COPY.md). Warnings only: they never stop an import.
describe('copy guide warnings', () => {
  const warningsFor = (description: string, name = 'Leo') => {
    const { errors, warnings } = parseShopLibrary(sheet({
      Products: [{ product_id: 'leo-block-bag', name, category_id: 'bags', description, active: 'Yes', sort_order: '1' }],
      Variants: [variant()],
      Images: [],
    }));
    expect(errors).toEqual([]);
    return warnings.filter((w) => w.includes('COPY.md'));
  };
  const flags = (description: string, problem: string, name?: string) =>
    expect(warningsFor(description, name).some((w) => w.includes('leo-block-bag') && w.includes(problem))).toBe(true);

  it('flags each rule, naming the product and the problem', () => {
    flags('Soft and light.\n🛒 Add it now.', 'emoji');
    flags('A bag.', 'emoji', 'Leo 🦁');
    flags('Available in two colours.', 'UK spelling "colours"');
    flags('For the travelling yogi.', 'UK spelling "travelling"');
    flags('Weight: 350 g', 'metric "350 g" with no US unit');
    flags('Length: 2.5 m', 'metric "2.5 m" with no US unit');
    flags('Just Rs. 600 today.', 'price');
    flags('Add to your cart today.', 'call to action');
    flags('Shop now and relax.', 'call to action');
    flags('Returns: Only replacement will be done.', 'return rules');
    flags('No returns will be allowed.', 'return rules');
    flags('Actual colors may vary.', '"colors may vary"');
    flags('By SkiD O2.', 'supplier name');
    flags('Helps eliminate toxins.', 'health claim');
    flags('Soothes headaches and calms anxiety.', 'health claim');
    flags('Inspired by Minecraft.', 'trademark');
    flags('Features:\n- Bottle pouch', 'bullet');
  });

  it('passes the clean copy from the KAN-73 edit', () => {
    expect(warningsFor('A cotton yoga bag.\nFeatures:\n• Bottle pouch to keep water close\n• Fits non-foam mats from 2 mm to 10 mm thick\nMade to carry your practice anywhere.')).toEqual([]);
    expect(warningsFor('A breathable cotton T-shirt.\nDetails:\n• Colors: Red, Grey and Black\n• Fabric: 160 GSM cotton\n• Care: wash dark colors separately', 'T-shirt Om Breathe – Red (Unisex)')).toEqual([]);
  });

  it('accepts metric with a US unit beside it, and mm on its own', () => {
    expect(warningsFor('• Lightweight: just 350 g (12 oz)\n• Weight: about 3–3.5 kg (6.5–7.5 lb)\n• Length: 2.5 m (8.2 ft)\n• 6.4 mm thick')).toEqual([]);
  });
});
