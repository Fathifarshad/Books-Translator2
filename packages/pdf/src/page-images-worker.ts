import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { createTesseractEngine, type OcrEngine } from './ocr';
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
  /**
   * Tesseract language for pages without a text layer (its data package must be installed). On resume, a finished
   * page that has no text and was never read with OCR is drawn and read again.
   */
  ocrLang?: string;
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
  /** Its text was read with OCR. */
  ocr?: true;
  /** The page could not be drawn (broken page or unreadable picture). */
  failed?: true;
}

/** What `text/<id>.json` holds: the text layer plus the facts needed to resume without redrawing. */
export interface StoredPageText extends PageText {
  image: { width: number; height: number };
  hasText: boolean;
  /** OCR was tried on this page. */
  ocr?: boolean;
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
    // The OCR engine starts at the first scanned page (a text book never pays for it).
    let engine: OcrEngine | null | undefined;
    const ocr = async () => {
      if (!job.ocrLang) return null;
      if (engine === undefined) engine = await createTesseractEngine(job.ocrLang);
      return engine;
    };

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
                // A scan drawn before OCR was available is read now.
                if (job.ocrLang && !stored.hasText && !stored.ocr) throw new Error('read with OCR');
                post({
                  type: 'page',
                  skipped: true,
                  page: {
                    ...base,
                    width: stored.image.width,
                    height: stored.image.height,
                    hasText: stored.hasText,
                    ...(stored.ocr ? { ocr: true as const } : {}),
                  },
                });
                continue;
              } catch {
                // A damaged text file, or a scan to read now: draw the page again.
              }
            }
            let page: RenderedPage;
            try {
              // Pictures need no OCR engine until a page turns out to have no text: ask for it lazily.
              const reader = pdf ? undefined : await ocr();
              page = pdf
                ? await renderPdfPage(pdf, index, ocr)
                : await renderImagePage(new Uint8Array(await readFile(item.path)), job.options, reader);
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
              ...(page.ocr ? { ocr: true } : {}),
            };
            await writeAtomic(textPath, JSON.stringify(stored));
            post({
              type: 'page',
              skipped: false,
              page: {
                ...base,
                width: page.width,
                height: page.height,
                hasText: page.hasText,
                ...(page.ocr ? { ocr: true as const } : {}),
              },
            });
          }
        }
      }
    } finally {
      for (const pdf of opened.values()) await pdf.close().catch(() => undefined);
      await engine?.close().catch(() => undefined);
    }
    post({ type: 'done' });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
}

/** A PDF page, read with OCR only when it has no text layer (the engine is created on that first need). */
async function renderPdfPage(
  pdf: Awaited<ReturnType<typeof openPdfPages>>,
  index: number,
  ocr: () => Promise<OcrEngine | null>,
): Promise<RenderedPage> {
  const page = await pdf.render(index);
  if (page.hasText) return page;
  const engine = await ocr();
  return engine ? pdf.render(index, engine) : page;
}

if (parentPort) void main();
