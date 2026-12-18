import {StrictMode, Suspense, lazy} from 'react';
import {createRoot} from 'react-dom/client';
import AlexaLinkRoute from './components/AlexaLinkRoute.tsx';
import AdminOrders from './components/AdminOrders.tsx';
import AppleSignIn from './components/AppleSignIn.tsx';
import ComingSoon from './components/ComingSoon.tsx';
import GoogleSignIn from './components/GoogleSignIn.tsx';
import ShopPage from './components/ShopPage.tsx';
import { useAuth } from './hooks/useAuth';
import { APPLE_SERVICES_ID } from './lib/auth';
import { pageFor, previewUnlocked, withoutPreviewParam } from './lib/sitePreview';
import './index.css';

// The full app is only downloaded when it's shown, so coming soon and the
// Shop page stay light.
const App = lazy(() => import('./App.tsx'));

// /admin/orders (KAN-52): the shop's orders, on their own page with sign-in.
function AdminOrdersRoute() {
  const auth = useAuth();
  return (
    <AdminOrders
      auth={auth}
      signIn={
        <div className="flex flex-col gap-2 items-start">
          <GoogleSignIn signIn={auth.signIn} />
          {APPLE_SERVICES_ID && <AppleSignIn signIn={auth.signIn} />}
        </div>
      }
    />
  );
}

let storage: Storage | null = null;
try {
  storage = window.localStorage;
} catch {}
const unlocked = previewUnlocked(import.meta.env.VITE_APP_PREVIEW_CODE, window.location.search, storage);
const cleaned = withoutPreviewParam(window.location.href);
if (cleaned !== null) window.history.replaceState(null, '', cleaned);

const page = pageFor(window.location.pathname, window.location.search, unlocked);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {page === 'alexa-link' ? (
      <AlexaLinkRoute />
    ) : page === 'admin-orders' ? (
      <AdminOrdersRoute />
    ) : page === 'shop' ? (
      <ShopPage />
    ) : page === 'coming-soon' ? (
      <ComingSoon />
    ) : (
      <Suspense fallback={null}>
        <App />
      </Suspense>
    )}
  </StrictMode>,
);
