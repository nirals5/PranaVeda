import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import AlexaLinkRoute from './components/AlexaLinkRoute.tsx';
import AdminOrders from './components/AdminOrders.tsx';
import AppleSignIn from './components/AppleSignIn.tsx';
import GoogleSignIn from './components/GoogleSignIn.tsx';
import { useAuth } from './hooks/useAuth';
import { APPLE_SERVICES_ID } from './lib/auth';
import './index.css';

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

const path = window.location.pathname.replace(/\/$/, '');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {path === '/link/alexa' ? <AlexaLinkRoute /> : path === '/admin/orders' ? <AdminOrdersRoute /> : <App />}
  </StrictMode>,
);
