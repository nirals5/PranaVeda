// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// KAN-84: website visits. Only home, the Shop and a Shop product are sent,
// with nothing after the page, and nothing at all while counts are off.

const inject = vi.fn();
const pageview = vi.fn();
vi.mock('@vercel/analytics', () => ({ inject, pageview }));

const load = async (prod = true) => {
  vi.resetModules();
  vi.stubEnv('PROD', prod);
  return import('../src/lib/visits');
};

beforeEach(() => {
  inject.mockClear();
  pageview.mockClear();
  localStorage.clear();
});

describe('what leaves the browser', () => {
  const clean = async (url: string, on = true) => (await load()).cleanVisit({ type: 'pageview', url }, () => on)?.url ?? null;

  it('keeps the page and drops everything after it', async () => {
    expect(await clean('https://pranaveda.app/')).toBe('https://pranaveda.app/');
    expect(await clean('https://pranaveda.app/shop/?shop_order=cs_live_123#x')).toBe('https://pranaveda.app/shop');
    expect(await clean('https://pranaveda.app/shop/leo-bag?email=a@b.c')).toBe('https://pranaveda.app/shop/leo-bag');
  });

  it('drops any other page', async () => {
    expect(await clean('https://pranaveda.app/admin/orders')).toBeNull();
    expect(await clean('https://pranaveda.app/link/alexa?state=secret')).toBeNull();
    expect(await clean('https://pranaveda.app/shop/a@b.c')).toBeNull();
    expect(await clean('not a url')).toBeNull();
  });

  it('sends nothing once counts are switched off', async () => {
    expect(await clean('https://pranaveda.app/shop', false)).toBeNull();
  });
});

describe('trackVisit', () => {
  it('loads the script once, without its own address tracking, and sends each page', async () => {
    const { trackVisit, productPage } = await load();
    trackVisit('/shop');
    trackVisit(productPage('leo-bag'));
    expect(inject).toHaveBeenCalledTimes(1);
    expect(inject.mock.calls[0][0]).toMatchObject({ disableAutoTrack: true });
    expect(pageview.mock.calls.map(([v]) => v)).toEqual([{ path: '/shop' }, { path: '/shop/leo-bag' }]);
  });

  it('does not even load the script while "Share anonymous usage counts" is off', async () => {
    localStorage.setItem('pranaveda_usage_off', '1');
    (await load()).trackVisit('/shop');
    expect(inject).not.toHaveBeenCalled();
    expect(pageview).not.toHaveBeenCalled();
  });

  it('does nothing in local development', async () => {
    (await load(false)).trackVisit('/shop');
    expect(inject).not.toHaveBeenCalled();
  });
});
