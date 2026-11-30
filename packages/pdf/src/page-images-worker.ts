import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import {
  openPdfPages,
  type PageImageOptions,
  type PageText,
  pageIdOf,
  type RenderedPage,
  renderImagePage,
} from './page-images';

/**
 * Worker-thread entry that turns the pages of a textbook into files (ADR-049): for each page `<id>.webp`,
 * `thumbs/<id>.webp` and `text/<id>.json`. The text file is written last, so its presence means the page is complete
 * — that is what `resume` checks, so a stopped or interrupted run continues where it was.
 */
export interface PageImagesItem {
  type: 'pdf' | 'image';
  path: string;
  /** Who the pages belong to (the caller's id for this source file). */
  sourceId: string;
}

export interface PageImagesGroup {
  /** Page ids are `<prefix>-<n>`, numbered from 1 across the group's items in order. */
  prefix: string;
  items: PageImagesItem[];
}

export interface PageImagesJob {
  outDir: string;
  groups: PageImagesGroup[];
  options?: PageImageOptions;
  /** Keep pages whose files are already there. */
  resume?: boolean;
}

export interface PageImageMeta {
  id: string;
  prefix: string;
  /** 1-based number within the group. */
  n: number;
  sourceId: string;
  /** 0-based page (PDF) or 0 (photo) within the source file. */
  index: number;
  /** Picture size in pixels (0 when the page failed). */
  width: number;
  height: number;
  hasText: boolean;
  /** The page could not be drawn (broken page or unreadable picture). */
  failed?: true;
}

/** What `text/<id>.json` holds: the text layer plus the facts needed to resume without redrawing. */
export interface StoredPageText extends PageText {
  image: { width: number; height: number };
  hasText: boolean;
}

export type PageImagesMessage =
  | { type: 'total'; total: number }
  | { type: 'page'; page: PageImageMeta; skipped: boolean }
  | { type: 'done' }
  | { type: 'error'; message: string };

async function writeAtomic(path: string, data: Uint8Array | string) {
  const tmp = `${path}.part`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

async function main() {
  const job = workerData as PageImagesJob;
  const post = (m: PageImagesMessage) => parentPort?.postMessage(m);
  try {
    await mkdir(join(job.outDir, 'thumbs'), { recursive: true });
    await mkdir(join(job.outDir, 'text'), { recursive: true });

    // Open every PDF once up front: the total is known before the first page is drawn.
    const opened = new Map<PageImagesItem, Awaited<ReturnType<typeof openPdfPages>>>();
    const sizes = new Map<PageImagesGroup, number>();
    let total = 0;
    for (const group of job.groups) {
      let n = 0;
      for (const item of group.items) {
        if (item.type === 'pdf') {
          const pdf = await openPdfPages(new Uint8Array(await readFile(item.path)), job.options);
          opened.set(item, pdf);
          n += pdf.count;
        } else n += 1;
      }
      sizes.set(group, n);
      total += n;
    }
    post({ type: 'total', total });

    try {
      for (const group of job.groups) {
        const size = sizes.get(group) ?? 0;
        let n = 0;
        for (const item of group.items) {
          const pdf = opened.get(item);
          const count = pdf ? pdf.count : 1;
          for (let index = 0; index < count; index++) {
            n++;
            const id = pageIdOf(group.prefix, n, size);
            const base = { id, prefix: group.prefix, n, sourceId: item.sourceId, index };
            const textPath = join(job.outDir, 'text', `${id}.json`);
            if (job.resume && existsSync(textPath)) {
              try {
                const stored = JSON.parse(await readFile(textPath, 'utf8')) as StoredPageText;
                post({
                  type: 'page',
                  skipped: true,
                  page: { ...base, width: stored.image.width, height: stored.image.height, hasText: stored.hasText },
                });
                continue;
              } catch {
                // A damaged text file: draw the page again.
              }
            }
            let page: RenderedPage;
            try {
              page = pdf
                ? await pdf.render(index)
                : await renderImagePage(new Uint8Array(await readFile(item.path)), job.options);
            } catch {
              post({
                type: 'page',
                skipped: false,
                page: { ...base, width: 0, height: 0, hasText: false, failed: true },
              });
              continue;
            }
            await writeAtomic(join(job.outDir, `${id}.webp`), page.image);
            await writeAtomic(join(job.outDir, 'thumbs', `${id}.webp`), page.thumb);
            const stored: StoredPageText = {
              ...page.text,
              image: { width: page.width, height: page.height },
              hasText: page.hasText,
            };
            await writeAtomic(textPath, JSON.stringify(stored));
            post({
              type: 'page',
              skipped: false,
              page: { ...base, width: page.width, height: page.height, hasText: page.hasText },
            });
          }
        }
      }
    } finally {
      for (const pdf of opened.values()) await pdf.close().catch(() => undefined);
    }
    post({ type: 'done' });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
}

if (parentPort) void main();
