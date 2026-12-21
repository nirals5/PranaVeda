import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { readWorkbook } from '../food/workbook.js';
import { IMAGE_ORIGIN, isVideoUrl, parseShopLibrary } from './parse.js';
import { trimPlan } from './photoTrim.js';

// npm run shop:photos -- <export.xlsx> [--out <dir>]
//
// KAN-77: checks every photo in the Shop Library's Images tab, as served from
// media.pranaveda.app:
// - the same picture listed twice for one product (by file content, so two
//   names for one file count too), and
// - white strips baked into the file, which show as white lines on a card.
// With --out, it writes a trimmed copy of each photo with strips (full size
// and the 600px card copy, at the same path as on R2), and prints the
// commands to upload them. Nothing on R2 or in the sheet changes by itself.

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--out');
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args[outAt + 1] : null;
  if (!file || (outAt >= 0 && !out)) {
    console.error('Usage: npm run shop:photos -- <export.xlsx> [--out <dir>]');
    process.exit(1);
  }
  const { library, errors } = parseShopLibrary(await readWorkbook(file));
  if (errors.length) {
    console.error(`The sheet has ${errors.length} error(s); run the import dry run first.`);
    process.exit(1);
  }

  const duplicates: string[] = [];
  const trimmed: { key: string; note: string }[] = [];
  const failed: string[] = [];
  const byProduct = new Map<string, typeof library.images>();
  for (const i of library.images) if (!isVideoUrl(i.url)) byProduct.set(i.productId, [...(byProduct.get(i.productId) ?? []), i]);

  for (const [productId, images] of byProduct) {
    const seen = new Map<string, string>(); // sha256 → first url
    for (const image of images.sort((a, b) => a.position - b.position)) {
      let bytes: Buffer;
      try {
        const res = await fetch(image.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        bytes = Buffer.from(await res.arrayBuffer());
      } catch (err) {
        failed.push(`${image.url}: ${err instanceof Error ? err.message : err}`);
        continue;
      }
      const sha = createHash('sha256').update(bytes).digest('hex');
      if (seen.has(sha)) duplicates.push(`${productId}: ${image.url} is the same picture as ${seen.get(sha)}. Delete one of the rows.`);
      else seen.set(sha, image.url);

      const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const plan = trimPlan({ data, width: info.width, height: info.height, channels: info.channels });
      if (!plan) continue;
      const key = image.url.slice(IMAGE_ORIGIN.length);
      const { left, top, width, height } = plan.crop;
      trimmed.push({ key, note: plan.studio ? `product on white: trimmed and placed on a ${plan.square}px white square` : `white strip trimmed (${info.width}×${info.height} → ${width}×${height})` });
      if (!out) continue;
      let img = sharp(bytes).removeAlpha().extract({ left, top, width, height });
      if (plan.studio && plan.square) {
        const square = plan.square;
        img = img.extend({
          left: Math.floor((square - width) / 2),
          right: Math.ceil((square - width) / 2),
          top: Math.floor((square - height) / 2),
          bottom: Math.ceil((square - height) / 2),
          background: '#ffffff',
        });
      }
      const full = await img.webp({ quality: 84 }).toBuffer();
      const card = await sharp(full).resize({ width: 600 }).webp({ quality: 82 }).toBuffer();
      await mkdir(dirname(join(out, key)), { recursive: true });
      await writeFile(join(out, key), full);
      await writeFile(join(out, key.replace(/\.webp$/, '-600.webp')), card);
    }
  }

  console.log(`Checked ${[...byProduct.values()].flat().length} photos of ${byProduct.size} products.\n`);
  console.log(duplicates.length ? `Same picture listed twice (${duplicates.length}):\n  ${duplicates.join('\n  ')}\n` : 'No picture is listed twice.\n');
  console.log(trimmed.length ? `White strips (${trimmed.length}):\n  ${trimmed.map((t) => `${t.key}: ${t.note}`).join('\n  ')}\n` : 'No white strips.\n');
  if (failed.length) console.log(`Couldn't download (${failed.length}):\n  ${failed.join('\n  ')}\n`);
  if (out && trimmed.length) {
    console.log(`Trimmed copies are in ${out}. To upload them over the originals:`);
    for (const t of trimmed) {
      for (const key of [t.key, t.key.replace(/\.webp$/, '-600.webp')]) {
        console.log(`  wrangler r2 object put pranaveda-media/${key} --file ${join(out, key)} --content-type image/webp --remote`);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
