// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ShopView, { formatPrice } from '../src/components/ShopView';
import type { PublicShop } from '../api/_lib/shop';
import { useCart } from '../src/hooks/useCart';

// KAN-40: the Shop tab shows PranaVeda's own products as cards. /api/shop is
// faked. Until any product is live, the embedded skido2.com store (KAN-37)
// stays as a stopgap; KAN-41 removes it.

const photo = (id: string, n: number, option: string | null = null) => ({ url: `https://media.pranaveda.app/shop/${id}-${n}.webp`, alt: `${id} photo ${n}`, option });

const shop = (): PublicShop => ({
  categories: [
    { id: 'bags', name: 'Yoga bags' },
    { id: 'clothes', name: 'Clothes' },
  ],
  products: [
    {
      id: 'leo-bag',
      name: 'Leo – Block Style Yoga Bag',
      category: 'bags',
      description: 'Three pockets.\n• Bottle pouch',
      images: [photo('leo-bag', 1), photo('leo-bag', 2)],
      variants: [{ sku: 'PV-1', option: null, priceCents: 5500, compareAtCents: null, stock: 'in' }],
      stock: 'in',
    },
    {
      id: 'earth-bag',
      name: 'Earth Yoga Bag',
      category: 'bags',
      description: null,
      images: [photo('earth-bag', 1)],
      variants: [{ sku: 'PV-2', option: null, priceCents: 5200, compareAtCents: 6000, stock: 'low' }],
      stock: 'low',
    },
    {
      id: 'om-tee',
      name: 'Om T-shirt',
      category: 'clothes',
      description: 'Soft cotton.',
      images: [photo('om-tee', 1)],
      variants: [
        { sku: 'PV-3', option: 'M', priceCents: 2500, compareAtCents: null, stock: 'in' },
        { sku: 'PV-4', option: 'L', priceCents: 2750, compareAtCents: null, stock: 'out' },
      ],
      stock: 'in',
    },
    {
      id: 'matt-pack',
      name: 'Matt Pack Bag',
      category: 'bags',
      description: 'Spacious and sturdy.',
      images: [photo('matt-pack', 1), photo('matt-pack', 2, 'Bottle Green'), photo('matt-pack', 3, 'Grey')],
      variants: [
        { sku: 'PV-6-green', option: 'Bottle Green', priceCents: 13500, compareAtCents: null, stock: 'in' },
        { sku: 'PV-6-grey', option: 'Grey', priceCents: 13500, compareAtCents: null, stock: 'in' },
      ],
      stock: 'in',
    },
    {
      id: 'gone-bag',
      name: 'Sold-out Bag',
      category: 'bags',
      description: null,
      images: [],
      variants: [{ sku: 'PV-5', option: null, priceCents: 4000, compareAtCents: null, stock: 'out' }],
      stock: 'out',
    },
  ],
});

let respond: () => Promise<Response>;
const ok = (body: unknown) => () => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

beforeEach(() => {
  respond = ok(shop());
  vi.stubGlobal('fetch', vi.fn(() => respond()));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/'); // an open product puts ?product= in the link (KAN-77)
});

const show = async (props: Parameters<typeof ShopView>[0] = {}) => {
  render(createElement(ShopView, props));
  await screen.findByText('Leo – Block Style Yoga Bag');
};
const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('prices', () => {
  it('formats cents as dollars, dropping .00', () => {
    expect(formatPrice(5200)).toBe('$52');
    expect(formatPrice(5250)).toBe('$52.50');
    expect(formatPrice(99)).toBe('$0.99');
    expect(formatPrice(123456)).toBe('$1,234.56');
  });
});

describe('Shop tab', () => {
  it('shows placeholders while the products load', async () => {
    let release!: () => void;
    respond = () => new Promise((r) => (release = () => r(new Response(JSON.stringify(shop())))));
    render(createElement(ShopView));
    expect(screen.getAllByTestId('shop-placeholder').length).toBeGreaterThan(0);
    expect(screen.queryByText('Leo – Block Style Yoga Bag')).toBeNull();
    await act(async () => release());
    expect(await screen.findByText('Leo – Block Style Yoga Bag')).toBeTruthy();
    expect(screen.queryAllByTestId('shop-placeholder')).toHaveLength(0);
  });

  it('shows each product with its photo, name and price, and no embedded store', async () => {
    await show();
    const leo = card('Leo');
    expect(within(leo).getByText('$55')).toBeTruthy();
    const img = within(leo).getByRole('img') as HTMLImageElement;
    expect(img.alt).toBe('leo-bag photo 1');
    expect(img.src).toBe('https://media.pranaveda.app/shop/leo-bag-1-600.webp');
    expect(document.querySelector('iframe')).toBeNull();
  });

  // KAN-80: arrows at the ends of the thumbnail strip show that it scrolls.
  it('shows arrows on the thumbnail strip only where there are more thumbnails', async () => {
    const left = new WeakMap<Element, number>();
    const strip = (el: Element) => el.getAttribute('aria-label') === 'Photos';
    const restore = [
      ['scrollWidth', { get(this: Element) { return strip(this) ? 600 : 0; } }],
      ['clientWidth', { get(this: Element) { return strip(this) ? 300 : 0; } }],
      ['scrollLeft', { get(this: Element) { return left.get(this) ?? 0; }, set(this: Element, v: number) { left.set(this, Math.max(0, Math.min(300, v))); } }],
    ].map(([key, desc]) => {
      const before = Object.getOwnPropertyDescriptor(Element.prototype, key as string);
      Object.defineProperty(Element.prototype, key as string, { configurable: true, ...(desc as PropertyDescriptor) });
      return () => (before ? Object.defineProperty(Element.prototype, key as string, before) : delete (Element.prototype as unknown as Record<string, unknown>)[key as string]);
    });
    try {
      await show();
      fireEvent.click(card('Leo'));
      const dialog = screen.getByRole('dialog');
      const group = within(dialog).getByRole('group', { name: 'Photos' });
      expect(within(dialog).getByRole('button', { name: 'More photos' })).toBeTruthy();
      expect(within(dialog).queryByRole('button', { name: 'Earlier photos' })).toBeNull();
      expect(within(group).queryByRole('button', { name: 'More photos' })).toBeNull();

      fireEvent.click(within(dialog).getByRole('button', { name: 'More photos' }));
      expect(group.scrollLeft).toBe(240);
      fireEvent.scroll(group);
      expect(within(dialog).getByRole('button', { name: 'Earlier photos' })).toBeTruthy();
      expect(within(dialog).getByRole('button', { name: 'More photos' })).toBeTruthy();

      fireEvent.click(within(dialog).getByRole('button', { name: 'More photos' }));
      fireEvent.scroll(group);
      expect(group.scrollLeft).toBe(300);
      expect(within(dialog).queryByRole('button', { name: 'More photos' })).toBeNull();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Earlier photos' }));
      fireEvent.scroll(group);
      expect(group.scrollLeft).toBe(60);
    } finally {
      restore.forEach((undo) => undo());
    }
  });

  it('shows no strip arrows when every thumbnail fits', async () => {
    await show();
    fireEvent.click(card('Leo'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'More photos' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Earlier photos' })).toBeNull();
  });

  it('plays a product’s video muted in the open product, in its place among the photos (KAN-76)', async () => {
    const withVideo = shop();
    withVideo.products[0].videos = [
      { url: 'https://media.pranaveda.app/videos/leo-bag.mp4', alt: 'Leo bag, packed for class', poster: 'https://media.pranaveda.app/videos/leo-bag-poster.webp', at: 1 },
    ];
    respond = ok(withVideo);
    await show();
    expect(within(card('Leo')).queryByLabelText('Leo bag, packed for class')).toBeNull();
    fireEvent.click(card('Leo'));
    const thumbs = within(screen.getByRole('group', { name: 'Photos' })).getAllByRole('button');
    expect(thumbs.map((b) => b.getAttribute('aria-label'))).toEqual(['Show photo 1 of 3', 'Show video: Leo bag, packed for class', 'Show photo 3 of 3']);
    fireEvent.click(thumbs[1]);
    const video = (await screen.findByLabelText('Leo bag, packed for class')) as HTMLVideoElement;
    expect(video.tagName).toBe('VIDEO');
    expect(video.getAttribute('src')).toBe('https://media.pranaveda.app/videos/leo-bag.mp4');
    expect(video.getAttribute('poster')).toBe('https://media.pranaveda.app/videos/leo-bag-poster.webp');
    expect(video.muted).toBe(true);
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect(video.hasAttribute('controls')).toBe(true);
    expect(video.hasAttribute('autoplay')).toBe(false);
  });

  it('falls back to the full-size photo if the card size is missing', async () => {
    await show();
    const img = within(card('Leo')).getByRole('img') as HTMLImageElement;
    fireEvent.error(img);
    expect(img.src).toBe('https://media.pranaveda.app/shop/leo-bag-1.webp');
  });

  it('shows a sale with the old price crossed out', async () => {
    await show();
    const earth = card('Earth');
    expect(within(earth).getByText('$52')).toBeTruthy();
    expect(within(earth).getByText('$60').closest('s')).toBeTruthy();
    expect(within(card('Leo')).queryByText('$60')).toBeNull();
  });

  it('says when stock is low or gone', async () => {
    await show();
    expect(within(card('Earth')).getByText('Only a few left')).toBeTruthy();
    expect(within(card('Sold-out')).getByText('Out of stock')).toBeTruthy();
    expect(within(card('Leo')).queryByText(/left|out of stock/i)).toBeNull();
  });

  it('shows "from" the lowest price when options cost different amounts', async () => {
    await show();
    expect(within(card('Om T-shirt')).getByText('From $25')).toBeTruthy();
  });

  it('filters by category, All first', async () => {
    await show();
    const all = screen.getByRole('button', { name: 'All' });
    expect(all.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Clothes' }));
    expect(screen.queryByText('Leo – Block Style Yoga Bag')).toBeNull();
    expect(screen.getByText('Om T-shirt')).toBeTruthy();
    fireEvent.click(all);
    expect(screen.getByText('Leo – Block Style Yoga Bag')).toBeTruthy();
  });

  // KAN-77: Niral's review before the HikeQueen announcement.
  it('opens a product in a pop-up over the grid, with its description and photos, and a close button', async () => {
    await show();
    const grid = card('Leo').parentElement!;
    const order = () => Array.from(grid.children).map((el) => el.getAttribute('data-product'));
    const before = order();
    fireEvent.click(card('Leo'));
    const dialog = screen.getByRole('dialog', { name: 'Leo – Block Style Yoga Bag' });
    expect(within(dialog).getByText('Three pockets.', { exact: false })).toBeTruthy();
    expect(within(dialog).getByAltText('leo-bag photo 1')).toBeTruthy();
    // The grid behind it keeps its order and shape.
    expect(order()).toEqual(before);
    expect(grid.className).not.toMatch(/dense/);
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes the product with Esc or a tap outside it', async () => {
    await show();
    fireEvent.click(card('Leo'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(card('Om T-shirt'));
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives an open product its own link, and the back button closes it', async () => {
    window.history.replaceState(null, '', '/shop');
    await show();
    fireEvent.click(card('Leo'));
    expect(new URL(window.location.href).searchParams.get('product')).toBe('leo-bag');
    act(() => {
      window.history.replaceState(null, '', '/shop');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the product a link names', async () => {
    window.history.replaceState(null, '', '/shop?product=om-tee');
    await show();
    expect(await screen.findByRole('dialog', { name: 'Om T-shirt' })).toBeTruthy();
    window.history.replaceState(null, '', '/shop');
  });

  it('keeps the same room for every name and stock note, so the tiles line up', async () => {
    await show();
    for (const name of ['Leo', 'Earth', 'Sold-out']) {
      const tile = card(name);
      expect(tile.querySelector('.line-clamp-2.min-h-\\[44px\\]')).toBeTruthy();
      expect(tile.querySelector('.h-\\[22px\\]')).toBeTruthy();
    }
  });

  it('enlarges a photo when tapped, steps through the photos, and Esc closes the photo first', async () => {
    await show();
    fireEvent.click(card('Leo'));
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge photo: leo-bag photo 1' }));
    const viewer = screen.getByRole('dialog', { name: 'Photo viewer' });
    expect(within(viewer).getByText('1 of 2')).toBeTruthy();
    expect((within(viewer).getByRole('img') as HTMLImageElement).src).toBe('https://media.pranaveda.app/shop/leo-bag-1.webp');
    fireEvent.click(within(viewer).getByRole('button', { name: 'Next photo' }));
    expect(within(viewer).getByText('2 of 2')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(within(viewer).getByText('1 of 2')).toBeTruthy();
    expect(document.activeElement).toBe(within(viewer).getByRole('button', { name: 'Close photo' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Photo viewer' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Leo – Block Style Yoga Bag' })).toBeTruthy();
  });

  it('shows one photo only once in the open product', async () => {
    await show();
    fireEvent.click(card('Leo'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByAltText(/leo-bag photo/)).toHaveLength(1); // the large photo; thumbnails are decorative
    expect(within(dialog).getAllByRole('button', { name: /^Show photo/ })).toHaveLength(2);
  });

  // KAN-73: Niral's change request on the Matt Pack Bag.
  it('shows the choices before the description', async () => {
    await show();
    fireEvent.click(card('Matt Pack Bag'));
    const choice = screen.getByRole('button', { name: 'Bottle Green' });
    const description = screen.getByText('Spacious and sturdy.');
    expect(choice.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the chosen color in the photos', async () => {
    await show();
    fireEvent.click(card('Matt Pack Bag'));
    const dialog = screen.getByRole('dialog');
    const large = () => within(dialog).getByRole('button', { name: /^Enlarge photo/ }).getAttribute('aria-label');
    const count = () => within(dialog).getAllByRole('button', { name: /^Show photo/ }).length;
    // KAN-78: it starts on the first color, Bottle Green: the green photo
    // first, then the one for every color; no grey.
    expect(screen.getByRole('button', { name: 'Bottle Green' }).getAttribute('aria-pressed')).toBe('true');
    expect(large()).toBe('Enlarge photo: matt-pack photo 2');
    expect(count()).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Grey' }));
    expect(large()).toBe('Enlarge photo: matt-pack photo 3');
    expect(count()).toBe(2);
  });

  it('shows only the chosen color’s video, in its place among that color’s photos (KAN-81)', async () => {
    const s = shop();
    const bag = s.products.find((p) => p.id === 'matt-pack')!;
    bag.images = [photo('matt-pack', 1, 'Grey'), photo('matt-pack', 2, 'Grey'), photo('matt-pack', 3, 'Bottle Green'), photo('matt-pack', 4, 'Bottle Green')];
    const video = (name: string, at: number, option: string) => ({ url: `https://media.pranaveda.app/videos/${name}.mp4`, alt: `The bag in ${option}`, poster: `https://media.pranaveda.app/videos/${name}-poster.webp`, at, option });
    bag.videos = [video('grey', 1, 'Grey'), video('green', 3, 'Bottle Green')];
    respond = ok(s);
    await show();
    fireEvent.click(card('Matt Pack Bag'));
    const thumbs = () => within(screen.getByRole('group', { name: 'Photos' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(thumbs()).toEqual(['Show photo 1 of 3', 'Show video: The bag in Bottle Green', 'Show photo 3 of 3']);
    fireEvent.click(screen.getByRole('button', { name: 'Grey' }));
    expect(thumbs()).toEqual(['Show photo 1 of 3', 'Show video: The bag in Grey', 'Show photo 3 of 3']);
  });

  it('starts on the first size in stock, so Add to cart works straight away, and never a sold-out one (KAN-78)', async () => {
    const onAddToCart = vi.fn();
    await show({ onAddToCart });
    fireEvent.click(card('Om T-shirt'));
    expect(screen.getByRole('button', { name: 'M' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('button', { name: 'L (sold out)' }) as HTMLButtonElement).disabled).toBe(true);
    const add = screen.getByRole('button', { name: 'Add to cart' }) as HTMLButtonElement;
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    expect(onAddToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'om-tee' }), expect.objectContaining({ sku: 'PV-3' }));
  });

  it('skips a sold-out first option when it starts (KAN-78)', async () => {
    const s = shop();
    const tee = s.products.find((p) => p.id === 'om-tee')!;
    tee.variants = [...tee.variants].reverse(); // L (sold out) before M
    respond = ok(s);
    await show({ onAddToCart: vi.fn() });
    fireEvent.click(card('Om T-shirt'));
    expect(screen.getByRole('button', { name: 'M' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'L (sold out)' }).getAttribute('aria-pressed')).toBe('false');
    expect(within(screen.getByRole('dialog')).getByText('$25')).toBeTruthy();
  });

  it('starts with nothing chosen when every option is sold out (KAN-78)', async () => {
    const s = shop();
    const tee = s.products.find((p) => p.id === 'om-tee')!;
    tee.variants = tee.variants.map((v) => ({ ...v, stock: 'out' }));
    tee.stock = 'out';
    respond = ok(s);
    await show({ onAddToCart: vi.fn() });
    fireEvent.click(card('Om T-shirt'));
    for (const name of ['M (sold out)', 'L (sold out)']) {
      expect(screen.getByRole('button', { name }).getAttribute('aria-pressed')).toBe('false');
    }
    expect((within(screen.getByRole('dialog')).getByRole('button', { name: 'Add to cart' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('adds a product without options straight away, but not one that is sold out', async () => {
    const onAddToCart = vi.fn();
    await show({ onAddToCart });
    fireEvent.click(card('Leo'));
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(onAddToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'leo-bag' }), expect.objectContaining({ sku: 'PV-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(card('Sold-out'));
    expect((within(screen.getByRole('dialog')).getByRole('button', { name: 'Add to cart' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('has no Add to cart until the cart exists', async () => {
    await show();
    fireEvent.click(card('Leo'));
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
  });

  it('says so when the products cannot be loaded', async () => {
    respond = () => Promise.resolve(new Response('{}', { status: 503 }));
    render(createElement(ShopView));
    expect(await screen.findByText(/couldn't be loaded/i)).toBeTruthy();
    expect(screen.queryAllByTestId('shop-placeholder')).toHaveLength(0);
  });

  it('links to the terms of sale and shipping & returns (KAN-55)', async () => {
    await show();
    expect(screen.getByRole('link', { name: 'Terms of sale' }).getAttribute('href')).toBe('/terms-of-sale');
    expect(screen.getByRole('link', { name: 'Shipping & returns' }).getAttribute('href')).toBe('/shipping-returns');
  });

  describe('with the cart (KAN-49)', () => {
    const guest = { status: 'guest', user: null } as never;
    function WithCart() {
      return createElement(ShopView, { cart: useCart(guest) });
    }
    const showWithCart = async () => {
      localStorage.clear();
      render(createElement(WithCart));
      await screen.findByText('Leo – Block Style Yoga Bag');
    };
    const cartButton = () => screen.getByRole('button', { name: /^Cart/ });

    it('adds from a product card and counts the items', async () => {
      await showWithCart();
      expect(cartButton().textContent).toContain('0');
      fireEvent.click(card('Leo'));
      fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
      expect(cartButton().textContent).toContain('1');
      expect(screen.getByRole('status').textContent).toMatch(/added/i);
    });

    it('links to the terms of sale and shipping & returns from the cart (KAN-55)', async () => {
      await showWithCart();
      fireEvent.click(cartButton());
      const cart = screen.getByRole('region', { name: 'Your cart' });
      expect(within(cart).getByRole('link', { name: 'Terms of sale' }).getAttribute('href')).toBe('/terms-of-sale');
      expect(within(cart).getByRole('link', { name: 'Shipping & returns' }).getAttribute('href')).toBe('/shipping-returns');
    });

    it('opens the cart in place, with quantities, remove and the subtotal', async () => {
      await showWithCart();
      fireEvent.click(card('Leo'));
      fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
      fireEvent.click(cartButton());
      const cart = screen.getByRole('region', { name: 'Your cart' });
      expect(cartButton().getAttribute('aria-expanded')).toBe('true');
      expect(within(cart).getByText('Leo – Block Style Yoga Bag')).toBeTruthy();
      fireEvent.click(within(cart).getByRole('button', { name: 'One more Leo – Block Style Yoga Bag' }));
      expect(within(cart).getByText('Subtotal').parentElement?.textContent).toContain('$110');
      expect(screen.getByRole('status').textContent).toMatch(/2/);
      fireEvent.click(within(cart).getByRole('button', { name: 'Remove Leo – Block Style Yoga Bag' }));
      expect(within(cart).getByText(/cart is empty/i)).toBeTruthy();
    });

    it('flags a sold-out item and holds checkout until it is removed', async () => {
      localStorage.clear();
      localStorage.setItem('pranaveda_cart', JSON.stringify([{ sku: 'PV-5', productId: 'gone-bag', priceCents: 4000, quantity: 1 }]));
      render(createElement(WithCart));
      await screen.findByText('Leo – Block Style Yoga Bag');
      fireEvent.click(cartButton());
      const cart = screen.getByRole('region', { name: 'Your cart' });
      expect(within(cart).getByText(/sold out/i)).toBeTruthy();
      expect((within(cart).getByRole('button', { name: /checkout/i }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('checks out with SKUs and quantities only, then goes to Stripe (KAN-50)', async () => {
      const posts: unknown[] = [];
      const shopFetch = respond;
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init?: RequestInit) => {
          if (url === '/api/shop/checkout') {
            posts.push(JSON.parse(String(init?.body)));
            return Promise.resolve(new Response(JSON.stringify({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' })));
          }
          return shopFetch();
        })
      );
      const navigate = vi.fn();
      localStorage.clear();
      localStorage.setItem('pranaveda_cart', JSON.stringify([{ sku: 'PV-1', productId: 'leo-bag', priceCents: 1, quantity: 2 }]));
      function WithCartNav() {
        return createElement(ShopView, { cart: useCart(guest), navigate });
      }
      render(createElement(WithCartNav));
      await screen.findByText('Leo – Block Style Yoga Bag');
      fireEvent.click(cartButton());
      fireEvent.click(within(screen.getByRole('region', { name: 'Your cart' })).getByRole('button', { name: 'Checkout' }));
      await waitFor(() => expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'));
      expect(posts).toEqual([{ lines: [{ sku: 'PV-1', quantity: 2 }] }]);
    });

    it('stays and says so when something sold out just before checkout', async () => {
      const shopFetch = respond;
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) =>
          url === '/api/shop/checkout'
            ? Promise.resolve(new Response(JSON.stringify({ error: 'out_of_stock', sku: 'PV-1' }), { status: 409 }))
            : shopFetch()
        )
      );
      const navigate = vi.fn();
      localStorage.clear();
      localStorage.setItem('pranaveda_cart', JSON.stringify([{ sku: 'PV-1', productId: 'leo-bag', priceCents: 5500, quantity: 1 }]));
      function WithCartNav() {
        return createElement(ShopView, { cart: useCart(guest), navigate });
      }
      render(createElement(WithCartNav));
      await screen.findByText('Leo – Block Style Yoga Bag');
      fireEvent.click(cartButton());
      fireEvent.click(within(screen.getByRole('region', { name: 'Your cart' })).getByRole('button', { name: 'Checkout' }));
      expect(await screen.findByText(/Leo – Block Style Yoga Bag just sold out/i)).toBeTruthy();
      expect(navigate).not.toHaveBeenCalled();
    });

    it('thanks the buyer with the order number once Stripe confirms, and empties the cart', async () => {
      let lookups = 0;
      const shopFetch = respond;
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) => {
          if (url.startsWith('/api/shop/order?session=cs_test_1')) {
            lookups += 1;
            return Promise.resolve(
              lookups < 2 ? new Response('{}', { status: 404 }) : new Response(JSON.stringify({ number: 'PV-1001', totalCents: 6300 }))
            );
          }
          return shopFetch();
        })
      );
      localStorage.clear();
      localStorage.setItem('pranaveda_cart', JSON.stringify([{ sku: 'PV-1', productId: 'leo-bag', priceCents: 5500, quantity: 1 }]));
      function Returning() {
        return createElement(ShopView, { cart: useCart(guest), orderSession: 'cs_test_1', confirmEveryMs: 10 });
      }
      render(createElement(Returning));
      expect(await screen.findByText(/confirming your payment/i)).toBeTruthy();
      expect(await screen.findByText(/PV-1001/)).toBeTruthy();
      expect(screen.getByText(/\$63/)).toBeTruthy();
      await waitFor(() => expect(cartButton().textContent).toContain('0'));
    });

    it('says when a price has changed since it was added', async () => {
      localStorage.clear();
      localStorage.setItem('pranaveda_cart', JSON.stringify([{ sku: 'PV-1', productId: 'leo-bag', priceCents: 5000, quantity: 1 }]));
      render(createElement(WithCart));
      await screen.findByText('Leo – Block Style Yoga Bag');
      fireEvent.click(cartButton());
      const cart = screen.getByRole('region', { name: 'Your cart' });
      expect(within(cart).getByText(/price changed from \$50/i)).toBeTruthy();
      expect(within(cart).getByText('Subtotal').parentElement?.textContent).toContain('$55');
    });
  });

  it('keeps the embedded skido2.com store while no product is live yet', async () => {
    respond = ok({ categories: [], products: [] });
    render(createElement(ShopView));
    const frame = await screen.findByTitle('SkiD O2 shop');
    expect(frame.getAttribute('src')).toBe('https://skido2.com/');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-top-navigation');
    const link = screen.getByRole('link', { name: /order at skido2\.com/i });
    expect(link.getAttribute('target')).toBe('_blank');
  });
});

// KAN-68: Christmas reservations. With mode 'reserve' the website shows the
// products with Reserve in place of Add to cart, and nothing about payment.
describe('Shop tab in reserve mode', () => {
  const reserveShop = (open = true) => ({ ...shop(), mode: 'reserve', reserveUntil: '2026-12-20', reservationsOpen: open });
  const guest = { status: 'guest', user: null } as never;
  let posts: Record<string, unknown>[];
  let answer: () => Response;

  beforeEach(() => {
    posts = [];
    answer = () => new Response(JSON.stringify({ reservation: { number: 'R-1001', productName: 'Om T-shirt', option: 'M', quantity: 2, priceCents: 2500, totalCents: 5000 } }));
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (url === '/api/shop/reserve') {
          posts.push(JSON.parse(String(init?.body)));
          return Promise.resolve(answer());
        }
        return Promise.resolve(new Response(JSON.stringify(reserveShop())));
      })
    );
  });

  function WithCart() {
    return createElement(ShopView, { cart: useCart(guest) });
  }
  const showReserve = async () => {
    localStorage.clear();
    render(createElement(WithCart));
    await screen.findByText('Leo – Block Style Yoga Bag');
  };
  const fill = (form: HTMLElement) => {
    fireEvent.change(within(form).getByLabelText(/Your name/), { target: { value: 'Asha Patel' } });
    fireEvent.change(within(form).getByLabelText(/Email/), { target: { value: 'asha@example.com' } });
  };

  it('asks for the website’s view of the shop', async () => {
    await showReserve();
    expect((fetch as unknown as { mock: { calls: string[][] } }).mock.calls[0][0]).toBe('/api/shop?view=web');
  });

  it('shows no cart, checkout or payment policies, and says when reservations close', async () => {
    await showReserve();
    expect(screen.queryByRole('button', { name: /^Cart/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Terms of sale' })).toBeNull();
    expect(screen.getByText(/^Reserve until Sunday, December 20\. You won’t pay on the site/)).toBeTruthy();
    fireEvent.click(card('Leo'));
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reserve' })).toBeTruthy();
  });

  it('opens the form in place, waiting on the intent box, with the item and total in the wording', async () => {
    await showReserve();
    fireEvent.click(card('Om T-shirt'));
    fireEvent.click(screen.getByRole('button', { name: 'M' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
    const form = screen.getByRole('form', { name: /Reserve Om T-shirt/ });
    fireEvent.click(within(form).getByRole('button', { name: 'One more' }));
    fill(form);
    expect(form.textContent).toMatch(/you intend to buy Om T-shirt \(M\) × 2 at \$50/);
    expect(form.textContent).toMatch(/You won’t be charged now/);
    const submit = within(form).getByRole('button', { name: 'Reserve to buy' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(within(form).getByRole('checkbox', { name: /I intend to buy/ }));
    expect(submit.disabled).toBe(false);
  });

  it('sends the reservation and shows its number', async () => {
    await showReserve();
    fireEvent.click(card('Om T-shirt'));
    fireEvent.click(screen.getByRole('button', { name: 'M' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
    const form = screen.getByRole('form', { name: /Reserve Om T-shirt/ });
    fireEvent.click(within(form).getByRole('button', { name: 'One more' }));
    fill(form);
    fireEvent.change(within(form).getByLabelText(/Gift note/), { target: { value: 'For Mum' } });
    fireEvent.click(within(form).getByRole('checkbox', { name: /I intend to buy/ }));
    fireEvent.click(within(form).getByRole('button', { name: 'Reserve to buy' }));
    expect(await screen.findByText(/Reservation R-1001/)).toBeTruthy();
    expect(screen.getByText(/Om T-shirt \(M\) × 2, \$50/)).toBeTruthy();
    expect(posts).toEqual([{ sku: 'PV-3', quantity: 2, name: 'Asha Patel', email: 'asha@example.com', note: 'For Mum', intent: true, website: '' }]);
  });

  it('says so when the item just sold out', async () => {
    answer = () => new Response(JSON.stringify({ error: 'sold_out' }), { status: 409 });
    await showReserve();
    fireEvent.click(card('Leo'));
    fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
    const form = screen.getByRole('form', { name: /Reserve Leo/ });
    fill(form);
    fireEvent.click(within(form).getByRole('checkbox', { name: /I intend to buy/ }));
    fireEvent.click(within(form).getByRole('button', { name: 'Reserve to buy' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/just been reserved by someone else/);
  });

  // KAN-70: after reserving, the list is read again (uncached) so the item
  // shows its new stock straight away.
  describe('fresh stock after reserving (KAN-70)', () => {
    const leoOut = () => {
      const s = reserveShop();
      s.products = s.products.map((p) => (p.id === 'leo-bag' ? { ...p, stock: 'out', variants: p.variants.map((v) => ({ ...v, stock: 'out' })) } : p));
      return s;
    };
    let reads: (RequestInit | undefined)[];
    const stubFetch = (reply: () => Response) => {
      reads = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init?: RequestInit) => {
          if (url === '/api/shop/reserve') return Promise.resolve(reply());
          reads.push(init);
          return Promise.resolve(new Response(JSON.stringify(reads.length === 1 ? reserveShop() : leoOut())));
        })
      );
    };
    const reserveLeo = async () => {
      await showReserve();
      fireEvent.click(card('Leo'));
      fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
      const form = screen.getByRole('form', { name: /Reserve Leo/ });
      fill(form);
      fireEvent.click(within(form).getByRole('checkbox', { name: /I intend to buy/ }));
      fireEvent.click(within(form).getByRole('button', { name: 'Reserve to buy' }));
    };

    it('reads the list again and shows the reserved item as out of stock', async () => {
      stubFetch(() => new Response(JSON.stringify({ reservation: { number: 'R-1001', productName: 'Leo – Block Style Yoga Bag', option: null, quantity: 1, priceCents: 5500, totalCents: 5500 } })));
      await reserveLeo();
      expect(await screen.findByText(/Reservation R-1001/)).toBeTruthy();
      await waitFor(() => expect(reads).toHaveLength(2));
      expect(reads[1]).toMatchObject({ cache: 'no-store' });
      await waitFor(() => expect(within(card('Leo')).getByText('Out of stock')).toBeTruthy());
      expect(screen.getByText(/Reservation R-1001/)).toBeTruthy();
    });

    it('reads the list again after a sold-out refusal and keeps the message', async () => {
      stubFetch(() => new Response(JSON.stringify({ error: 'sold_out' }), { status: 409 }));
      await reserveLeo();
      await waitFor(() => expect(reads).toHaveLength(2));
      expect(reads[1]).toMatchObject({ cache: 'no-store' });
      await waitFor(() => expect(within(card('Leo')).getByText('Out of stock')).toBeTruthy());
      expect(screen.getByRole('alert').textContent).toMatch(/just been reserved by someone else/);
      expect((screen.getByRole('button', { name: 'Reserve' }) as HTMLButtonElement).disabled).toBe(true);
    });
  });

  it('turns Reserve off after the last day', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(reserveShop(false))))));
    await showReserve();
    expect(screen.getByText(/^Reservations have closed\./)).toBeTruthy();
    fireEvent.click(card('Leo'));
    expect((screen.getByRole('button', { name: 'Reserve' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
