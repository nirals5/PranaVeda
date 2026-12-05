// Local dev / self-hosted entry point.
//
// API routes live in api/*.ts (the same Express apps Vercel serves as separate
// functions), so endpoints are defined exactly once. This file only adds env
// loading, Vite middleware in dev, and static serving in production.

import 'dotenv/config';
import path from 'path';
import express from 'express';
import app from './api/index';
import authApp from './api/auth';
import syncApp from './api/sync';
import pushApp from './api/push';
import usageApp from './api/usage';

const PORT = Number(process.env.PORT) || 3000;

// Vercel routes /api/auth/*, /api/me, /api/sync/*, /api/push/* and /api/usage to their own functions
// (see vercel.json); here the same apps are mounted ahead of the page handlers.
app.use(authApp);
app.use(syncApp);
app.use(pushApp);
app.use(usageApp);

async function startServer() {
  // The privacy policy, the support page and the shop's policies (KAN-55) are
  // plain pages in public/ (as on Vercel, vercel.json).
  for (const page of ['privacy', 'support', 'terms-of-sale', 'shipping-returns']) {
    app.get(`/${page}`, (_req, res) => {
      res.sendFile(path.join(process.cwd(), process.env.NODE_ENV === 'production' ? 'dist' : 'public', `${page}.html`));
    });
  }

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    // Local shop preview (KAN-40): product photos from `npm run shop:seed`'s
    // folder, before they're on media.pranaveda.app. Only when
    // SHOP_MEDIA_BASE=/shop-media/ is set (api/_lib/shop.ts).
    if (process.env.SHOP_MEDIA_BASE === '/shop-media/') {
      app.use('/shop-media/shop', express.static(path.join(process.cwd(), 'shop-seed', 'photos')));
    }
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PranaVeda server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer();
}

export default app;
