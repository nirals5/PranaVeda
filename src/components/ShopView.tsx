import React from 'react';
import { ExternalLink } from 'lucide-react';

const SHOP_URL = 'https://skido2.com/';

// The SkiD O2 store, browsed in place. The store refuses to show its checkout
// inside another site and its cart cookies don't reach a frame, so buying goes
// through the link. Sandboxed without top navigation: the store can't take
// the person away from PranaVeda.
// Multiplied over the app's background, so the store's white page takes on the
// gradient. For that, nothing around it may be its own stacking context: App
// leaves the z-index off <main> here.
export default function ShopView() {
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
