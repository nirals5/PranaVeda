import Logo from './Logo';
import PranaBackground from './PranaBackground';
import BreathingBloom from './BreathingBloom';

// pranaveda.app while the app is still on its way (src/lib/sitePreview.ts):
// a minute of breathing, and the way to the Shop.
export default function ComingSoon() {
  return (
    <div className="min-h-screen flex flex-col font-sans text-stone-900 relative">
      <PranaBackground />
      <header className="w-full max-w-7xl mx-auto px-5 sm:px-6 py-5 flex items-center justify-center z-10 relative">
        <Logo size="lg" />
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-5 sm:px-6 py-6 flex flex-col items-center gap-10 z-10 relative">
        <div className="text-center flex flex-col gap-3">
          <p className="font-mono text-[11px] font-bold tracking-[0.18em] uppercase text-[#8A79A5]">Coming soon</p>
          <h1 className="font-serif font-light text-[clamp(2.25rem,6vw,3rem)] leading-[1.1] tracking-[-0.02em] text-[#2D3436]">
            Your daily ritual, precisely composed.
          </h1>
          <p className="text-stone-600 max-w-xl mx-auto">
            PranaVeda is an Ayurvedic wellness coach for yoga, breathwork and daily rhythm. It's almost ready. Until then, take a minute to breathe with us.
          </p>
        </div>

        <BreathingBloom />

        <a
          href="/shop"
          className="inline-flex items-center gap-2 rounded-full bg-[#71608E] px-7 py-3 text-white font-medium shadow-sm hover:bg-[#5f4f7a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8A79A5] focus-visible:ring-offset-2"
        >
          Visit the PranaVeda Shop
        </a>
      </main>

      <footer className="w-full max-w-7xl mx-auto px-5 sm:px-6 py-6 flex flex-wrap gap-x-5 gap-y-2 justify-center text-xs text-stone-500 z-10 relative">
        <a href="/privacy" className="hover:text-stone-800 underline-offset-4 hover:underline">Privacy</a>
        <a href="/support" className="hover:text-stone-800 underline-offset-4 hover:underline">Support</a>
      </footer>
    </div>
  );
}
