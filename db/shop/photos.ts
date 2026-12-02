import type { PhotoJob } from './seed.js';

export type { PhotoJob };

// Copies the seed's photos (KAN-48) to PranaVeda's media host. Each photo
// becomes two WebP files: <key> at full size and <key minus .webp>-600.webp,
// 600px wide, for product cards. A photo already on R2 is left alone; one
// that fails is reported and the rest carry on.

export interface PhotoDeps {
  exists: (key: string) => Promise<boolean>; // already on media.pranaveda.app
  download: (url: string) => Promise<string>; // → local file
  convert: (file: string, key: string) => Promise<[string, string]>; // → [full, 600px] local WebP files
  upload: (file: string, key: string) => Promise<void>;
}

export interface PhotoReport {
  done: string[];
  skipped: string[];
  failed: { key: string; source: string; error: string }[];
}

export const thumbKey = (key: string) => key.replace(/\.webp$/, '-600.webp');

export async function preparePhotos(jobs: PhotoJob[], deps: PhotoDeps, { upload }: { upload: boolean }): Promise<PhotoReport> {
  const report: PhotoReport = { done: [], skipped: [], failed: [] };
  for (const job of jobs) {
    try {
      if (upload && (await deps.exists(job.key))) {
        report.skipped.push(job.key);
        continue;
      }
      const [full, thumb] = await deps.convert(await deps.download(job.source), job.key);
      if (upload) {
        await deps.upload(full, job.key);
        await deps.upload(thumb, thumbKey(job.key));
      }
      report.done.push(job.key);
    } catch (err) {
      report.failed.push({ key: job.key, source: job.source, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return report;
}
