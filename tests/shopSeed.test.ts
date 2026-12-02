import { describe, expect, it, vi } from 'vitest';
import { parseShopLibrary } from '../db/shop/parse.js';
import { buildSeed, decodeEntities, plainText, type StoreProduct, type StoreVariation } from '../db/shop/seed.js';
import { preparePhotos, type PhotoJob } from '../db/shop/photos.js';

// KAN-48: the first Shop Library, built from skido2.com's public product
// list. skido2.com and R2 are faked here, never called.

const img = (n: number, ext = 'jpg') => ({ src: `https://skido2.com/wp-content/uploads/photo-${n}.${ext}`, alt: n === 1 ? 'Front' : '' });
const prices = (price: string, regular = price) => ({ price, regular_price: regular, sale_price: price, currency_minor_unit: 0 });

const product = (over: Partial<StoreProduct> = {}): StoreProduct => ({
  id: 4127,
  name: 'Leo &#8211; Block Style Yoga Bag',
  slug: 'leo-block-style-yoga-bag',
  type: 'simple',
  sku: '',
  description: '<p>Uniquely designed cotton yoga bag.</p>\n<ul>\n<li>Bottle pouch</li>\n<li>Zipper pocket</li>\n</ul>',
  short_description: '',
  prices: prices('55'),
  images: [img(1), img(2)],
  categories: [{ name: 'Block Yoga Bag' }, { name: 'YOGA BAGS' }],
  attributes: [],
  variations: [],
  ...over,
});

const tee = product({
  id: 2426,
  name: 'T-shirt Om Breathe &#8211; Black (Unisex)',
  slug: 't-shirt-om-breathe-black-unisex',
  type: 'variable',
  prices: prices('800'),
  images: [img(3)],
  categories: [{ name: 'CLOTHES' }, { name: 'T-Shirts' }],
  attributes: [
    { name: 'Size', terms: [{ name: 'M', slug: 'medium' }, { name: 'L', slug: 'large' }] },
    { name: 'Colour', terms: [{ name: 'Black', slug: 'black' }] },
  ],
  variations: [
    { id: 3961, attributes: [{ name: 'Size', value: 'medium' }, { name: 'Colour', value: 'black' }] },
    { id: 3962, attributes: [{ name: 'Size', value: 'large' }, { name: 'Colour', value: 'black' }] },
  ],
});

const variations: Record<number, StoreVariation> = {
  3961: { id: 3961, sku: 'TEE-OM-M', prices: prices('25'), is_in_stock: true },
  3962: { id: 3962, sku: '', prices: prices('800'), is_in_stock: false },
};

const seed = (products: StoreProduct[] = [product(), tee]) => buildSeed(products, variations);
const tab = (name: string, s = seed()) => {
  const [header, ...rows] = s.tabs[name];
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
};

describe('reading skido2.com text', () => {
  it('decodes HTML entities', () => {
    expect(decodeEntities('Leo &#8211; Block &amp; Co &#8217;s &quot;bag&quot; 1.5&#8243; &nbsp;x')).toBe('Leo – Block & Co ’s "bag" 1.5″  x');
  });

  it('turns a description into plain lines', () => {
    expect(plainText(product().description)).toBe('Uniquely designed cotton yoga bag.\n• Bottle pouch\n• Zipper pocket');
    expect(plainText('<p>A <strong>bold</strong> <a href="x">link</a>.<br/>Next</p><script>alert(1)</script>')).toBe('A bold link.\nNext');
  });
});

describe('the seeded Shop Library', () => {
  it('makes one product and one variant from a simple product', () => {
    const [leo] = tab('Products');
    expect(leo).toMatchObject({ product_id: 'leo-block-style-yoga-bag', name: 'Leo – Block Style Yoga Bag', category_id: 'bags', active: 'No' });
    expect(leo.description).toBe('Uniquely designed cotton yoga bag.\n• Bottle pouch\n• Zipper pocket');
    expect(tab('Variants').filter((v) => v.product_id === 'leo-block-style-yoga-bag')).toEqual([
      { sku: 'PV-4127', product_id: 'leo-block-style-yoga-bag', option: '', price: '55', compare_at_price: '', stock: '0', cost: '', supplier_sku: '', weight_grams: '', active: 'Yes' },
    ]);
  });

  it('makes one variant per size, named from the store, with our SKU and theirs', () => {
    const rows = tab('Variants').filter((v) => v.product_id === 't-shirt-om-breathe-black-unisex');
    expect(rows.map((r) => [r.sku, r.option, r.price, r.supplier_sku])).toEqual([
      ['PV-3961', 'M / Black', '25', 'TEE-OM-M'],
      ['PV-3962', 'L / Black', '800', ''],
    ]);
  });

  it('makes options from sizes or colours listed on a simple product', () => {
    // skido2.com lists sizes on some products without setting them up as
    // options; each size still needs to be choosable.
    const karma = product({
      id: 4310,
      name: 'T-Shirt Karma',
      slug: 't-shirt-karma',
      sku: 'TEE-KARMA',
      prices: prices('24'),
      categories: [{ name: 'CLOTHES' }],
      attributes: [
        { name: 'Size', has_variations: true, terms: ['2XL', '3XL', 'L', 'M', 'S', 'XL'].map((n) => ({ name: n, slug: n.toLowerCase() })) },
        { name: 'Colour', has_variations: true, terms: [{ name: 'Black', slug: 'black' }] },
        { name: 'Material', has_variations: false, terms: [{ name: 'Cotton', slug: 'cotton' }, { name: 'Linen', slug: 'linen' }] },
      ],
    });
    const rows = tab('Variants', seed([karma]));
    expect(rows.map((r) => [r.sku, r.option, r.price, r.supplier_sku])).toEqual([
      ['PV-4310-s', 'S', '24', 'TEE-KARMA'],
      ['PV-4310-m', 'M', '24', 'TEE-KARMA'],
      ['PV-4310-l', 'L', '24', 'TEE-KARMA'],
      ['PV-4310-xl', 'XL', '24', 'TEE-KARMA'],
      ['PV-4310-2xl', '2XL', '24', 'TEE-KARMA'],
      ['PV-4310-3xl', '3XL', '24', 'TEE-KARMA'],
    ]);
    expect(seed([karma]).review.some((r) => r.product_id === 't-shirt-karma' && r.issue.includes('6 options'))).toBe(true);
  });

  it('makes one option per combination when two lists have choices', () => {
    const bag = product({
      id: 77,
      slug: 'travel-bag',
      attributes: [
        { name: 'Colour', has_variations: true, terms: [{ name: 'Bottle Green', slug: 'bottle-green' }, { name: 'Grey', slug: 'grey' }] },
        { name: 'Size', has_variations: true, terms: [{ name: 'S', slug: 's' }, { name: 'L', slug: 'l' }] },
      ],
    });
    expect(tab('Variants', seed([bag])).map((r) => [r.sku, r.option])).toEqual([
      ['PV-77-bottle-green-s', 'Bottle Green / S'],
      ['PV-77-bottle-green-l', 'Bottle Green / L'],
      ['PV-77-grey-s', 'Grey / S'],
      ['PV-77-grey-l', 'Grey / L'],
    ]);
  });

  it('keeps a sale as price and crossed-out price', () => {
    const rows = tab('Variants', seed([product({ prices: prices('2376', '2640') })]));
    expect(rows[0]).toMatchObject({ price: '2376', compare_at_price: '2640' });
  });

  it('starts every product hidden with no stock, so nothing sells before it is checked', () => {
    expect(tab('Products').every((p) => p.active === 'No')).toBe(true);
    expect(tab('Variants').every((v) => v.stock === '0')).toBe(true);
  });

  it('maps the store categories to ours', () => {
    const cat = (names: string[]) => tab('Products', seed([product({ categories: names.map((name) => ({ name })) })]))[0].category_id;
    expect(cat(['For Travellers', 'YOGA BAGS'])).toBe('bags');
    expect(cat(['Rain Covers for Yoga Bags', 'YOGA ACCESSORIES'])).toBe('accessories');
    expect(cat(['YOGA ACCESSORIES', 'Eye Pillows'])).toBe('accessories');
    expect(cat(['CLOTHES', 'T-Shirts'])).toBe('clothes');
    expect(cat(['Ayurveda', 'DAILY AYUR KIT'])).toBe('ayurveda');
    expect(tab('Categories').map((c) => c.category_id)).toEqual(['bags', 'accessories', 'clothes', 'ayurveda']);
  });

  it('reports a category it cannot map instead of guessing', () => {
    const s = seed([product({ categories: [{ name: 'Gift Cards' }] })]);
    expect(s.tabs.Products.length).toBe(1); // header only
    expect(s.review.some((r) => r.issue.includes('Gift Cards'))).toBe(true);
  });

  it('lists prices to check: none, and amounts that look like rupees', () => {
    const s = seed([product(), product({ id: 1, slug: 'free-bag', prices: prices('0') }), tee]);
    expect(tab('Variants', s).some((v) => v.product_id === 'free-bag')).toBe(false);
    const issues = s.review.map((r) => `${r.sku ?? r.product_id}: ${r.issue}`);
    expect(s.review.some((r) => r.product_id === 'free-bag' && r.sku === 'PV-1' && r.issue.startsWith('No price'))).toBe(true);
    expect(issues.some((i) => i.startsWith('PV-3962:') && i.includes('800'))).toBe(true);
    expect(issues.some((i) => i.startsWith('PV-4127:'))).toBe(false);
  });

  it('points every photo at media.pranaveda.app, in order, with alt text', () => {
    const photos = tab('Images');
    expect(photos).toEqual([
      { product_id: 'leo-block-style-yoga-bag', url: 'https://media.pranaveda.app/shop/leo-block-style-yoga-bag-1.webp', alt_text: 'Front', position: '1' },
      { product_id: 'leo-block-style-yoga-bag', url: 'https://media.pranaveda.app/shop/leo-block-style-yoga-bag-2.webp', alt_text: 'Leo – Block Style Yoga Bag, photo 2', position: '2' },
      { product_id: 't-shirt-om-breathe-black-unisex', url: 'https://media.pranaveda.app/shop/t-shirt-om-breathe-black-unisex-1.webp', alt_text: 'T-shirt Om Breathe – Black (Unisex)', position: '1' },
    ]);
    expect(seed().photos.map((p) => [p.source, p.key])).toContainEqual(['https://skido2.com/wp-content/uploads/photo-1.jpg', 'shop/leo-block-style-yoga-bag-1.webp']);
  });

  it('keeps at most 8 photos per product', () => {
    const many = product({ images: Array.from({ length: 12 }, (_, i) => img(i + 1)) });
    expect(tab('Images', seed([many]))).toHaveLength(8);
  });

  it('passes the importer with no errors', () => {
    const { errors } = parseShopLibrary(seed([product(), tee, product({ id: 1, slug: 'free-bag', prices: prices('0') })]).tabs);
    expect(errors).toEqual([]);
  });
});

describe('preparing photos', () => {
  const jobs: PhotoJob[] = [
    { source: 'https://skido2.com/a.jpg', key: 'shop/leo-1.webp' },
    { source: 'https://skido2.com/b.avif', key: 'shop/leo-2.webp' },
  ];
  const deps = (over = {}) => ({
    exists: vi.fn(async () => false),
    download: vi.fn(async (url: string) => `/tmp/${url.split('/').pop()}`),
    convert: vi.fn(async (_file: string, key: string): Promise<[string, string]> => [`/out/${key}`, `/out/${key.replace('.webp', '-600.webp')}`]),
    upload: vi.fn(async (_file: string, _key: string) => {}),
    ...over,
  });

  it('converts each photo to a full-size and a 600px WebP', async () => {
    const d = deps();
    const report = await preparePhotos(jobs, d, { upload: false });
    expect(d.convert).toHaveBeenCalledTimes(2);
    expect(d.upload).not.toHaveBeenCalled();
    expect(report.failed).toEqual([]);
  });

  it('uploads both sizes only when asked', async () => {
    const d = deps();
    await preparePhotos(jobs, d, { upload: true });
    expect(d.upload.mock.calls.map((c) => c[1])).toEqual(['shop/leo-1.webp', 'shop/leo-1-600.webp', 'shop/leo-2.webp', 'shop/leo-2-600.webp']);
  });

  it('skips a photo already on R2', async () => {
    const d = deps({ exists: vi.fn(async (key: string) => key === 'shop/leo-1.webp') });
    const report = await preparePhotos(jobs, d, { upload: true });
    expect(d.download).toHaveBeenCalledTimes(1);
    expect(report.skipped).toEqual(['shop/leo-1.webp']);
  });

  it('reports a photo that fails and carries on', async () => {
    const d = deps({
      download: vi.fn(async (url: string) => {
        if (url.endsWith('a.jpg')) throw new Error('404');
        return '/tmp/b.avif';
      }),
    });
    const report = await preparePhotos(jobs, d, { upload: true });
    expect(report.failed).toEqual([{ key: 'shop/leo-1.webp', source: 'https://skido2.com/a.jpg', error: '404' }]);
    expect(report.done).toEqual(['shop/leo-2.webp']);
  });
});
