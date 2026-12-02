import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import ExcelJS from 'exceljs';
import { parseShopLibrary } from './parse.js';
import { preparePhotos, thumbKey, type PhotoDeps } from './photos.js';
import { buildSeed, type StoreProduct, type StoreVariation } from './seed.js';

// npm run shop:seed -- [--out <folder>] [--upload]
//
// KAN-48, run once: builds the first Shop Library from skido2.com's public
// product list. Writes <out>/shop-library.xlsx (Categories, Products,
// Variants, Images, plus a Review tab of prices and gaps to check) and turns
// every product photo into WebP under <out>/photos/. With --upload the photos
// also go to R2 (bucket pranaveda-media, served at media.pranaveda.app) via
// Wrangler's login; photos already there are skipped.
//
// macOS only for the photos: `sips` reads every format skido2.com uses (AVIF
// included) and `cwebp` (brew install webp) writes WebP.

const STORE = 'https://skido2.com/wp-json/wc/store/v1';
const MEDIA = 'https://media.pranaveda.app/';
const BUCKET = 'pranaveda-media';
const FULL_PX = 1600;
const THUMB_PX = 600;

const run = promisify(execFile);

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'PranaVeda shop seed' } });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return (await res.json()) as T;
}

async function storeProducts(): Promise<StoreProduct[]> {
  const all: StoreProduct[] = [];
  for (let page = 1; ; page++) {
    const batch = await getJson<StoreProduct[]>(`${STORE}/products?per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

async function storeVariations(products: StoreProduct[]): Promise<Record<number, StoreVariation>> {
  const out: Record<number, StoreVariation> = {};
  for (const v of products.flatMap((p) => (p.type === 'variable' ? p.variations : []))) {
    try {
      out[v.id] = await getJson<StoreVariation>(`${STORE}/products/${v.id}`);
    } catch (err) {
      console.warn(`  option ${v.id}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return out;
}

async function writeWorkbook(tabs: Record<string, string[][]>, file: string) {
  const workbook = new ExcelJS.Workbook();
  for (const [name, grid] of Object.entries(tabs)) {
    const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    grid.forEach((row) => sheet.addRow(row));
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((col) => (col.width = 18));
  }
  await workbook.xlsx.writeFile(file);
}

function photoDeps(out: string): PhotoDeps {
  const sources = join(out, 'sources');
  const photos = join(out, 'photos');
  return {
    async exists(key) {
      const res = await fetch(MEDIA + key, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
      return res.ok;
    },
    async download(url) {
      await mkdir(sources, { recursive: true });
      const file = join(sources, basename(new URL(url).pathname));
      if (existsSync(file)) return file;
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'User-Agent': 'PranaVeda shop seed' } });
      if (!res.ok) throw new Error(`download ${res.status}`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      return file;
    },
    async convert(file, key) {
      await mkdir(photos, { recursive: true });
      const full = join(photos, basename(key));
      const thumb = join(photos, basename(thumbKey(key)));
      if (existsSync(full) && existsSync(thumb)) return [full, thumb];
      const png = `${full}.png`;
      await run('sips', ['-s', 'format', 'png', '-Z', String(FULL_PX), file, '--out', png]);
      await run('cwebp', ['-quiet', '-q', '80', '-metadata', 'none', png, '-o', full]);
      await run('cwebp', ['-quiet', '-q', '78', '-metadata', 'none', '-resize', String(THUMB_PX), '0', png, '-o', thumb]);
      await run('rm', ['-f', png]);
      return [full, thumb];
    },
    async upload(file, key) {
      await run('npx', [
        'wrangler@4', 'r2', 'object', 'put', `${BUCKET}/${key}`, '--file', file, '--content-type', 'image/webp',
        '--cache-control', 'public, max-age=86400', '--remote',
      ]);
    },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const upload = args.includes('--upload');
  const outAt = args.indexOf('--out');
  const out = resolve(outAt >= 0 ? args[outAt + 1] : 'shop-seed');
  await mkdir(out, { recursive: true });

  console.log('Reading skido2.com…');
  const products = await storeProducts();
  const variations = await storeVariations(products);
  const seed = buildSeed(products, variations);
  const { errors, library } = parseShopLibrary(seed.tabs);
  if (errors.length) {
    console.error('The seeded sheet would not import:\n' + errors.map((e) => `  - ${e}`).join('\n'));
    process.exit(1);
  }
  const workbook = join(out, 'shop-library.xlsx');
  await writeWorkbook(seed.tabs, workbook);
  console.log(
    `Wrote ${workbook}: ${library.products.length} products (all hidden, stock 0), ${library.variants.length} variants, ` +
      `${library.images.length} photos, ${seed.review.length} items on the Review tab.`
  );

  console.log(`\nPhotos (${seed.photos.length})${upload ? ', uploading to R2' : ', local only'}…`);
  const report = await preparePhotos(seed.photos, photoDeps(out), { upload });
  console.log(`  done ${report.done.length}, already on R2 ${report.skipped.length}, failed ${report.failed.length}`);
  for (const f of report.failed) console.log(`  - ${f.key} (${f.source}): ${f.error}`);
  if (!upload) console.log(`\nPhotos are in ${join(out, 'photos')}. Run again with --upload to put them on media.pranaveda.app.`);
  if (report.failed.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
