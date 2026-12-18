import { useEffect, useState } from 'react';
import Logo from './Logo';
import PranaBackground from './PranaBackground';
import ShopView from './ShopView';
import { useAuth } from '../hooks/useAuth';
import { useCart } from '../hooks/useCart';

// pranaveda.app/shop: the Shop on its own page, without the app around it, so
// it can go live before the app does. Stripe brings buyers back here
// (?shop_order= after paying, ?shop=cart after cancelling).
export default function ShopPage() {
  const auth = useAuth();
  const cart = useCart(auth);
  const [stripeReturn] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return { order: q.get('shop_order'), cart: q.get('shop') === 'cart' };
  });
  useEffect(() => {
    if (!stripeReturn.order && !stripeReturn.cart) return;
    window.history.replaceState(null, '', '/shop' + window.location.hash);
  }, [stripeReturn]);

  return (
    <div className="min-h-screen flex flex-col font-sans text-stone-900 relative">
      <PranaBackground />
      <header className="w-full max-w-7xl mx-auto px-5 sm:px-6 py-5 flex items-center justify-between z-10 relative">
        <a href="/" aria-label="PranaVeda home">
          <Logo size="md" />
        </a>
        <span className="font-mono text-[11px] font-bold tracking-[0.18em] uppercase text-stone-500">Shop</span>
      </header>
      <main className="flex-1 w-full relative">
        <ShopView cart={cart} orderSession={stripeReturn.order} startWithCartOpen={stripeReturn.cart} />
      </main>
      <footer className="w-full max-w-7xl mx-auto px-5 sm:px-6 py-6 flex flex-wrap gap-x-5 gap-y-2 justify-center text-xs text-stone-500 z-10 relative">
        <a href="/privacy" className="hover:text-stone-800 underline-offset-4 hover:underline">Privacy</a>
        <a href="/support" className="hover:text-stone-800 underline-offset-4 hover:underline">Support</a>
      </footer>
    </div>
  );
}
