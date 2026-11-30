import { Worker } from 'node:worker_threads';
import type { PageImageMeta, PageImagesJob, PageImagesMessage } from './page-images-worker';

export type {
  PageImageMeta,
  PageImagesGroup,
  PageImagesItem,
  PageImagesJob,
  StoredPageText,
} from './page-images-worker';

export interface PageImagesRunOptions {
  onTotal?: (total: number) => void;
  onPage?: (page: PageImageMeta, skipped: boolean) => void;
  /** No page for this long (ms) ends the run: a page that hangs pdf.js must not hold the job forever. */
  idleTimeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Draws a textbook's pages in a worker thread (ADR-049), so a 300-page PDF never blocks the API. Aborting
 * terminates the worker at once; finished pages stay on disk and a run with `resume` skips them.
 */
export function renderPagesInWorker(job: PageImagesJob, opts: PageImagesRunOptions = {}): Promise<void> {
  const fromSource = import.meta.url.endsWith('.ts');
  const url = new URL(fromSource ? './page-images-boot.mjs' : './page-images-worker.js', import.meta.url);
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const worker = new Worker(url, { workerData: job });
    let settled = false;
    const idle = opts.idleTimeoutMs ?? 3 * 60_000;
    let timer: NodeJS.Timeout;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(() => reject(new Error('timed out'))), idle);
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      fn();
    };
    const onAbort = () => finish(() => reject(new Error('aborted')));
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    arm();
    worker.on('message', (m: PageImagesMessage) => {
      arm();
      if (m.type === 'total') opts.onTotal?.(m.total);
      else if (m.type === 'page') opts.onPage?.(m.page, m.skipped);
      else if (m.type === 'done') finish(resolve);
      else finish(() => reject(new Error(m.message)));
    });
    worker.on('error', (err) => finish(() => reject(err)));
    worker.on('exit', (code) => finish(() => reject(new Error(`page worker exited (${code})`))));
  });
}
