import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ExternalLink, Minus, Plus, ShoppingBag, X } from 'lucide-react';
import type { PublicProduct, PublicShop, PublicVariant } from '../../api/_lib/shop';
import type { CartApi } from '../hooks/useCart';
import { cartCount, checkCart, MAX_QUANTITY } from '../lib/cart';

// The Shop tab (KAN-40): PranaVeda's own products from /api/shop, as cards
// that open in place. Until any product is live, the embedded skido2.com
// store (KAN-37) is shown instead; KAN-41 removes it.

const SHOP_URL = 'https://skido2.com/';

export function formatPrice(cents: number): string {
  const dollars = cents / 100;
  return `$${dollars.toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

// Cards use the 600px copy the seed makes next to each photo (KAN-48):
// shop/leo-1.webp → shop/leo-1-600.webp. A photo added without one falls
// back to the full size.
const cardPhoto = (url: string) => url.replace(/\.webp$/, '-600.webp');

function Photo({ url, alt, className }: { url: string; alt: string; className: string }) {
  const [src, setSrc] = useState(cardPhoto(url));
  return <img src={src} alt={alt} loading="lazy" className={className} onError={() => src !== url && setSrc(url)} />;
}

function PriceLine({ product }: { product: PublicProduct }) {
  const prices = product.variants.map((v) => v.priceCents);
  if (!prices.length) return null;
  const low = Math.min(...prices);
  if (Math.max(...prices) !== low) return <span className="text-[15px] font-sans font-semibold text-[#2D3436]">From {formatPrice(low)}</span>;
  const compareAt = product.variants[0].compareAtCents;
  return (
    <span className="flex items-baseline gap-2">
      <span className="text-[15px] font-sans font-semibold text-[#2D3436]">{formatPrice(low)}</span>
      {compareAt && <s className="text-[13px] font-sans text-stone-400">{formatPrice(compareAt)}</s>}
    </span>
  );
}

function StockNote({ stock }: { stock: PublicProduct['stock'] }) {
  if (stock === 'out')
    return <span className="inline-block py-0.5 px-2 rounded-full text-[10.5px] font-mono uppercase tracking-wider font-bold bg-stone-100 text-stone-500">Out of stock</span>;
  if (stock === 'low')
    return <span className="inline-block py-0.5 px-2 rounded-full text-[10.5px] font-mono uppercase tracking-wider font-bold bg-[#FBEDE9] text-[#7E4F41]">Only a few left</span>;
  return null;
}

interface CardProps {
  product: PublicProduct;
  open: boolean;
  onToggle: () => void;
  onAddToCart?: (product: PublicProduct, variant: PublicVariant) => void;
}

function ProductCard({ product, open, onToggle, onAddToCart }: CardProps) {
  const hasOptions = product.variants.length > 1 || !!product.variants[0]?.option;
  const [chosen, setChosen] = useState<string | null>(null);
  const variant = hasOptions ? product.variants.find((v) => v.sku === chosen) : product.variants[0];
  const canAdd = !!variant && variant.stock !== 'out';
  const [first] = product.images;

  return (
    <div className={`bg-white/60 backdrop-blur-lg border border-white/80 rounded-[24px] shadow-[0_12px_32px_rgba(138,121,165,0.12)] overflow-hidden ${open ? 'col-span-2 lg:col-span-3 xl:col-span-4' : ''}`}>
      {/* The name comes first in the markup, so screen readers announce the
          product before its photo; the photo is moved to the top visually. */}
      {/* Open, the card spans the row; its photo shrinks to sit beside the name. */}
      <button
        onClick={onToggle}
        aria-expanded={open}
        className={`w-full flex text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#8A79A5] ${open ? 'flex-row items-center' : 'flex-col'}`}
      >
        <span className="block flex-1 min-w-0 p-4 space-y-1.5">
          <span className={`block font-serif text-[#2D3436] leading-snug ${open ? 'text-[20px] sm:text-[24px]' : 'text-[15px] sm:text-[16px]'}`}>{product.name}</span>
          <PriceLine product={product} />
          <StockNote stock={product.stock} />
        </span>
        <span className={`block relative order-first aspect-square overflow-hidden bg-[#F5F3EF] ${open ? 'w-24 sm:w-32 flex-shrink-0 m-3 mr-0 rounded-2xl' : ''}`}>
          {first ? (
            <Photo url={first.url} alt={first.alt} className="absolute inset-0 w-full h-full object-cover" />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center text-stone-300" aria-hidden="true">
              <ShoppingBag className="w-10 h-10" />
            </span>
          )}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="px-4 sm:px-5 pb-6 pt-4 space-y-5 border-t border-stone-200/50">
              {product.images.length > 0 && (
                <div className="flex gap-3 overflow-x-auto pb-1 -mx-1 px-1">
                  {product.images.map((image) => (
                    <Photo key={image.url} url={image.url} alt={image.alt} className="h-44 sm:h-56 w-auto flex-shrink-0 rounded-2xl object-cover bg-[#F5F3EF]" />
                  ))}
                </div>
              )}
              {product.description && <p className="text-[14.5px] text-stone-700 font-sans leading-relaxed whitespace-pre-line max-w-2xl">{product.description}</p>}

              {hasOptions && (
                <div className="space-y-2">
                  <span className="block text-xs text-stone-500 uppercase font-mono tracking-wider font-bold">Choose</span>
                  <div className="flex flex-wrap gap-2">
                    {product.variants.map((v) => (
                      <button
                        key={v.sku}
                        onClick={() => setChosen(v.sku)}
                        disabled={v.stock === 'out'}
                        aria-pressed={chosen === v.sku}
                        className={`py-1.5 px-3.5 rounded-full text-[13px] font-sans border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:line-through ${
                          chosen === v.sku ? 'bg-[#8A79A5] border-[#8A79A5] text-white' : 'bg-white/70 border-stone-200 text-stone-700 hover:border-[#8A79A5]'
                        }`}
                      >
                        {v.option ?? v.sku}
                        {v.stock === 'out' ? ' (sold out)' : ''}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {hasOptions && variant && (
                <p className="text-[15px] font-sans font-semibold text-[#2D3436]">
                  {formatPrice(variant.priceCents)}
                  {variant.compareAtCents && <s className="ml-2 text-[13px] font-normal text-stone-400">{formatPrice(variant.compareAtCents)}</s>}
                </p>
              )}

              {onAddToCart && (
                <button
                  onClick={() => variant && onAddToCart(product, variant)}
                  disabled={!canAdd}
                  className="py-2.5 px-6 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold shadow-sm hover:bg-[#8A79A5] transition-colors cursor-pointer disabled:cursor-not-allowed disabled:bg-stone-300"
                >
                  Add to cart
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// The shop's policies (KAN-55): plain pages, like /privacy.
function PolicyLinks() {
  const link = 'underline underline-offset-2 hover:text-[#71608E]';
  return (
    <p className="text-[12px] font-sans text-stone-500">
      <a href="/terms-of-sale" className={link}>
        Terms of sale
      </a>
      <span aria-hidden="true"> · </span>
      <a href="/shipping-returns" className={link}>
        Shipping &amp; returns
      </a>
    </p>
  );
}

// The cart (KAN-49), opened in place at the top of the Shop tab. Prices and
// stock are checked against what the shop sells now. Checkout is KAN-50.
interface CartPanelProps {
  cart: CartApi;
  shop: PublicShop;
  onQuantity: (sku: string, name: string, q: number) => void;
  onRemove: (sku: string, name: string) => void;
  onCheckout: () => void;
  busy: boolean;
  problem: string | null;
}

function CartPanel({ cart, shop, onQuantity, onRemove, onCheckout, busy, problem }: CartPanelProps) {
  const check = checkCart(cart.lines, shop);
  return (
    <section aria-label="Your cart" className="bg-white/70 backdrop-blur-lg border border-white/80 rounded-[24px] shadow-[0_12px_32px_rgba(138,121,165,0.12)] p-4 sm:p-6 space-y-4">
      <h2 className="text-xl font-serif text-[#2D3436]">Your cart</h2>
      {check.lines.length === 0 && <p className="text-[14px] text-stone-500 font-sans">Your cart is empty.</p>}
      {check.lines.length > 0 && (
        <ul className="divide-y divide-stone-200/60">
          {check.lines.map((line) => {
            const blocked = line.problem === 'sold_out' || line.problem === 'gone';
            return (
              <li key={line.sku} className="flex gap-3 py-3 items-start">
                <span className="w-16 h-16 flex-shrink-0 rounded-xl overflow-hidden bg-[#F5F3EF] relative">
                  {line.photo && <img src={line.photo.url.replace(/\.webp$/, '-600.webp')} alt="" className="absolute inset-0 w-full h-full object-cover" />}
                </span>
                <span className="flex-1 min-w-0 space-y-1">
                  <span className={`block text-[15px] font-serif leading-snug ${blocked ? 'text-stone-400' : 'text-[#2D3436]'}`}>{line.name}</span>
                  {line.option && <span className="block text-[12.5px] font-sans text-stone-500">{line.option}</span>}
                  {line.problem === 'sold_out' && <span className="block text-[12.5px] font-sans font-semibold text-[#7E4F41]">Sold out. Remove it to check out.</span>}
                  {line.problem === 'gone' && <span className="block text-[12.5px] font-sans font-semibold text-[#7E4F41]">No longer in the shop. Remove it to check out.</span>}
                  {line.problem === 'price_changed' && line.priceWasCents !== undefined && (
                    <span className="block text-[12.5px] font-sans text-[#7E4F41]">Price changed from {formatPrice(line.priceWasCents)}</span>
                  )}
                  <span className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => onQuantity(line.sku, line.name, line.quantity - 1)}
                      disabled={line.quantity <= 1 || blocked}
                      aria-label={`One fewer ${line.name}`}
                      className="w-7 h-7 rounded-full border border-stone-200 bg-white/80 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-6 text-center text-[14px] font-sans" aria-label={`Quantity ${line.quantity}`}>{line.quantity}</span>
                    <button
                      onClick={() => onQuantity(line.sku, line.name, line.quantity + 1)}
                      disabled={line.quantity >= MAX_QUANTITY || blocked}
                      aria-label={`One more ${line.name}`}
                      className="w-7 h-7 rounded-full border border-stone-200 bg-white/80 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </span>
                </span>
                <span className="flex flex-col items-end gap-2">
                  <span className="text-[14px] font-sans font-semibold text-[#2D3436]">{blocked ? '' : formatPrice(line.priceCents * line.quantity)}</span>
                  <button onClick={() => onRemove(line.sku, line.name)} aria-label={`Remove ${line.name}`} className="text-stone-400 hover:text-[#7E4F41] cursor-pointer p-1">
                    <X className="w-4 h-4" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {check.lines.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-200/60">
          <p className="text-[15px] font-sans text-[#2D3436]">
            <span className="text-stone-500 mr-2">Subtotal</span>
            <span className="font-semibold">{formatPrice(check.subtotalCents)}</span>
          </p>
          <button
            onClick={onCheckout}
            disabled={!check.canCheckout || busy}
            className="py-2.5 px-6 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold shadow-sm hover:bg-[#8A79A5] transition-colors cursor-pointer disabled:bg-stone-300 disabled:cursor-not-allowed"
          >
            {busy ? 'Opening checkout…' : 'Checkout'}
          </button>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-[13.5px] font-sans font-semibold text-[#7E4F41]">
          {problem}
        </p>
      )}
      {check.lines.length > 0 && <p className="text-[12px] font-sans text-stone-500">Payment is on Stripe's secure page. Shipping is added there.</p>}
      <PolicyLinks />
    </section>
  );
}

// After paying, Stripe sends the buyer back with ?shop_order=<session>. The
// order exists once Stripe has told the server (the webhook), usually within
// seconds, so this asks until it does.
const CONFIRM_TRIES = 15;

function OrderConfirmation({ session, everyMs, onConfirmed }: { session: string; everyMs: number; onConfirmed: () => void }) {
  const [order, setOrder] = useState<{ number: string; totalCents: number } | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let live = true;
    let tries = 0;
    const ask = async () => {
      tries += 1;
      try {
        const res = await fetch(`/api/shop/order?session=${encodeURIComponent(session)}`);
        if (res.ok) {
          const found = (await res.json()) as { number: string; totalCents: number };
          if (!live) return;
          setOrder(found);
          onConfirmed();
          return;
        }
      } catch {}
      if (!live) return;
      if (tries >= CONFIRM_TRIES) setGaveUp(true);
      else setTimeout(ask, everyMs);
    };
    ask();
    return () => {
      live = false;
    };
    // Runs once per session; onConfirmed is read when the order is found.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, everyMs]);

  return (
    <section aria-label="Your order" aria-live="polite" className="bg-white/70 backdrop-blur-lg border border-white/80 rounded-[24px] shadow-[0_12px_32px_rgba(138,121,165,0.12)] p-5 sm:p-6 space-y-1.5">
      {order ? (
        <>
          <h2 className="text-xl font-serif text-[#2D3436]">Thank you. Your order {order.number} is confirmed.</h2>
          <p className="text-[14px] font-sans text-stone-600">
            Total {formatPrice(order.totalCents)}. Keep the order number for any questions about it.
          </p>
        </>
      ) : gaveUp ? (
        <p className="text-[14px] font-sans text-stone-600">
          Your payment went through, and your order is still being recorded. Refresh this page in a minute to see its number.
        </p>
      ) : (
        <p className="text-[14px] font-sans text-stone-600">Confirming your payment…</p>
      )}
    </section>
  );
}

// The stopgap from KAN-37: skido2.com browsed in place. Its checkout refuses
// to load inside another site, so buying goes through the link. Sandboxed
// without top navigation, so the store can't take the person away.
function EmbeddedStore() {
  return (
    <div className="w-full space-y-3">
      <div className="flex justify-end w-full max-w-7xl mx-auto px-5 sm:px-6">
        <a
          href={SHOP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-[12px] font-sans text-[#72618F] hover:text-[#8A79A5] underline decoration-[#8A79A5]/50 underline-offset-2 transition-colors"
        >
          Ready to buy? Order at skido2.com <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
      <iframe
        src={SHOP_URL}
        title="SkiD O2 shop"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
        className="block w-full h-[82vh] min-h-[480px] border-0 mix-blend-multiply [mask-image:linear-gradient(to_bottom,transparent,black_20px,black_calc(100%-20px),transparent)]"
      />
    </div>
  );
}

interface ShopViewProps {
  cart?: CartApi;
  onAddToCart?: (product: PublicProduct, variant: PublicVariant) => void;
  // Back from Stripe: the session to confirm (?shop_order=), or the cart to reopen (?shop=cart).
  orderSession?: string | null;
  startWithCartOpen?: boolean;
  navigate?: (url: string) => void; // tests replace leaving the page
  confirmEveryMs?: number;
}

const leavePage = (url: string) => window.location.assign(url);

export default function ShopView({ cart, onAddToCart, orderSession, startWithCartOpen = false, navigate = leavePage, confirmEveryMs = 2000 }: ShopViewProps = {}) {
  const [shop, setShop] = useState<PublicShop | null>(null);
  const [cartOpen, setCartOpen] = useState(startWithCartOpen);
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutProblem, setCheckoutProblem] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [failed, setFailed] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/shop')
      .then((res) => {
        if (!res.ok) throw new Error(`shop ${res.status}`);
        return res.json() as Promise<PublicShop>;
      })
      .then((data) => live && setShop(data))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  if (shop && shop.products.length === 0) return <EmbeddedStore />;

  const add =
    onAddToCart ??
    (cart &&
      ((product: PublicProduct, variant: PublicVariant) => {
        cart.add({ sku: variant.sku, productId: product.id, priceCents: variant.priceCents });
        setAnnounce(`Added ${product.name}${variant.option ? `, ${variant.option}` : ''} to your cart.`);
      }));
  const count = cart ? cartCount(cart.lines) : 0;

  // KAN-50: the server prices the cart and opens Stripe's page. Only SKUs and
  // quantities are sent.
  const checkout = async () => {
    if (!cart || checkingOut) return;
    setCheckingOut(true);
    setCheckoutProblem(null);
    const nameOf = (sku?: string) => shop?.products.find((p) => p.variants.some((v) => v.sku === sku))?.name;
    try {
      const res = await fetch('/api/shop/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines: cart.lines.map((l) => ({ sku: l.sku, quantity: l.quantity })) }),
      });
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string; sku?: string };
      if (res.ok && body.url) {
        navigate(body.url);
        return;
      }
      const name = nameOf(body.sku);
      setCheckoutProblem(
        body.error === 'out_of_stock'
          ? `${name ?? 'Something in your cart'} just sold out. Remove it or lower the quantity to check out.`
          : body.error === 'unknown'
            ? `${name ?? 'Something in your cart'} is no longer in the shop. Remove it to check out.`
            : "Checkout couldn't be opened just now. Please try again in a moment."
      );
    } catch {
      setCheckoutProblem("Checkout couldn't be opened just now. Please try again in a moment.");
    }
    setCheckingOut(false);
  };

  const products = shop?.products.filter((p) => !category || p.category === category) ?? [];
  const chip = (active: boolean) =>
    `flex-shrink-0 py-1.5 px-4 rounded-full text-[13px] font-sans border transition-colors cursor-pointer ${
      active ? 'bg-[#8A79A5] border-[#8A79A5] text-white' : 'bg-white/60 border-white/80 text-stone-700 hover:border-[#8A79A5]'
    }`;

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pb-12 space-y-5">
      <div className="flex items-start justify-between gap-4 px-1">
        <div className="space-y-1.5">
          <h1 className="text-3xl sm:text-4xl font-serif text-[#2D3436]">Shop</h1>
          <p className="text-[14px] text-stone-600 font-sans">Yoga bags, accessories and clothes, chosen for your practice.</p>
        </div>
        {cart && (
          <button
            onClick={() => setCartOpen(!cartOpen)}
            aria-expanded={cartOpen}
            aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}
            className={`flex-shrink-0 inline-flex items-center gap-2 py-2 px-4 rounded-full border text-[14px] font-sans transition-colors cursor-pointer ${
              cartOpen ? 'bg-[#8A79A5] border-[#8A79A5] text-white' : 'bg-white/70 border-white/80 text-stone-700 hover:border-[#8A79A5]'
            }`}
          >
            <ShoppingBag className="w-4 h-4" aria-hidden="true" />
            Cart
            <span className={`min-w-5 h-5 px-1.5 rounded-full text-[11.5px] font-semibold flex items-center justify-center ${cartOpen ? 'bg-white/25' : 'bg-[#E8E1F2] text-[#71608E]'}`}>{count}</span>
          </button>
        )}
      </div>
      <p role="status" className="sr-only">
        {announce}
      </p>

      {orderSession && <OrderConfirmation session={orderSession} everyMs={confirmEveryMs} onConfirmed={() => cart?.clear()} />}

      {cart && cartOpen && shop && (
        <CartPanel
          cart={cart}
          shop={shop}
          onCheckout={checkout}
          busy={checkingOut}
          problem={checkoutProblem}
          onQuantity={(sku, name, quantity) => {
            cart.setQuantity(sku, quantity);
            setAnnounce(`${name}: ${Math.max(1, Math.min(MAX_QUANTITY, quantity))} in your cart.`);
          }}
          onRemove={(sku, name) => {
            cart.remove(sku);
            setAnnounce(`Removed ${name} from your cart.`);
          }}
        />
      )}

      {failed && <p className="text-center text-[14px] text-stone-500 font-sans py-10">The shop couldn't be loaded just now. Please try again later.</p>}

      {!failed && shop && shop.categories.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0" role="group" aria-label="Categories">
          <button onClick={() => setCategory(null)} aria-pressed={category === null} className={chip(category === null)}>
            All
          </button>
          {shop.categories.map((c) => (
            <button key={c.id} onClick={() => setCategory(c.id)} aria-pressed={category === c.id} className={chip(category === c.id)}>
              {c.name}
            </button>
          ))}
        </div>
      )}

      {!failed && (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 grid-flow-row-dense gap-3 sm:gap-4 items-start" aria-busy={!shop}>
          {!shop &&
            Array.from({ length: 8 }, (_, i) => (
              <div key={i} data-testid="shop-placeholder" className="rounded-[24px] bg-white/40 border border-white/60 overflow-hidden animate-pulse">
                <div className="aspect-square bg-stone-100/70" />
                <div className="p-4 space-y-2">
                  <div className="h-4 rounded bg-stone-100/80 w-4/5" />
                  <div className="h-4 rounded bg-stone-100/80 w-1/3" />
                </div>
              </div>
            ))}
          {products.map((p) => (
            <ProductCard key={p.id} product={p} open={openId === p.id} onToggle={() => setOpenId(openId === p.id ? null : p.id)} onAddToCart={add} />
          ))}
        </div>
      )}

      {!failed && shop && (
        <div className="flex justify-center pt-2">
          <PolicyLinks />
        </div>
      )}
    </div>
  );
}
