import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { fetchWithSession } from '../lib/auth';
import type { Auth } from '../hooks/useAuth';

// KAN-58: the Profile screen's way to the shop's orders page. Only shop
// admins see it; the server decides who they are (SHOP_ADMIN_EMAILS), so the
// list of admins never reaches the browser. Guests aren't asked about.
export default function ShopAdminLink({ auth }: { auth: Pick<Auth, 'status' | 'user'> }) {
  const [admin, setAdmin] = useState(false);
  const userId = auth.status === 'user' ? auth.user?.id : null;

  useEffect(() => {
    setAdmin(false);
    if (!userId) return;
    let live = true;
    fetchWithSession('/api/shop/admin/me', { method: 'GET' })
      .then(({ response }) => live && setAdmin(response.ok))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [userId]);

  if (!admin) return null;
  return (
    <div className="pt-4 border-t border-stone-200/50 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
      <div className="flex-1 min-w-0 space-y-1">
        <p className="text-[17px] font-serif text-[#2D3436] leading-snug">Orders (admin)</p>
        <p className="text-[13.5px] text-stone-600 font-sans leading-relaxed">Orders to ship, returns and low stock. Only the shop’s admins see this.</p>
      </div>
      <a
        href="/admin/orders"
        aria-label="Open Orders (admin)"
        className="flex-shrink-0 self-start sm:self-center inline-flex items-center gap-1.5 py-2 px-4 rounded-full text-[11px] font-mono uppercase tracking-wider font-bold bg-[#8A79A5] hover:bg-[#72618F] text-white transition-all"
      >
        Open <ArrowRight className="w-3 h-3" aria-hidden="true" />
      </a>
    </div>
  );
}
