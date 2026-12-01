import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Ingest,
  isLessonLanguage,
  isPagedKind,
  LESSON_LANGUAGES,
  type LessonBook,
  naturalCompare,
  PAGE_PREFIX,
  type PagedKind,
  type PageEntry,
} from '@dozabaneh/lessons';
import { hasOcrData, type PageImageMeta, type PageImagesGroup, renderPagesInWorker } from '@dozabaneh/pdf';
import type { FastifyBaseLogger } from 'fastify';
import type { LessonLibrary } from './store';

/**
 * Draws a textbook's pages (ADR-049, PRD F2): every page of the student book and the workbook — PDF pages and photos
 * of pages — becomes `pages/<id>.webp`, `pages/thumbs/<id>.webp` and `pages/text/<id>.json`, in a worker thread.
 *
 * A run can be stopped and started again: pages already on disk are kept (`resume`), so stopping, a crash or a closed
 * server cost only the page that was being drawn. A run that was going when the server stopped is marked
 * `interrupted` at the next start and continues when the owner presses «ادامه».
 */
const KIND_OF_PREFIX: Record<string, PagedKind> = { book: 'book', wb: 'workbook' };
/** book.json is rewritten with the progress every this many pages (the page list itself at the end). */
const SAVE_EVERY = 10;
const SHUTDOWN = 'shutdown';

interface Run {
  controller: AbortController;
  done: number;
  total: number;
}

export class LessonIngest {
  private readonly runs = new Map<string, Run>();

  constructor(
    private readonly library: LessonLibrary,
    private readonly log: Pick<FastifyBaseLogger, 'warn' | 'error'>,
  ) {}

  /** At server start: a run that was going when the server stopped is now `interrupted`. */
  recover(): void {
    for (const book of this.library.list()) {
      if (book.ingest.state === 'running' && !this.runs.has(book.slug)) {
        this.library.update(book.slug, (b) => ({ ...b, ingest: { ...b.ingest, state: 'interrupted' } }));
      }
    }
  }

  isRunning(slug: string): boolean {
    return this.runs.has(slug);
  }

  /** The book's ingest with the live count of a run in progress. */
  view(book: LessonBook): Ingest {
    const run = this.runs.get(book.slug);
    return run ? { ...book.ingest, state: 'running', done: run.done, total: run.total } : book.ingest;
  }

  /** The OCR language of a textbook's language, when its data is installed (French: `fra`, ADR-049). */
  static ocrLanguage(lang: string): string | undefined {
    if (!isLessonLanguage(lang)) return undefined;
    const code = LESSON_LANGUAGES[lang].ocr;
    return hasOcrData(code) ? code : undefined;
  }

  /** The worker's groups: student book then workbook, each kind's files in the order they were added. */
  static groups(book: LessonBook, dir: string): PageImagesGroup[] {
    const groups: PageImagesGroup[] = [];
    for (const kind of Object.keys(PAGE_PREFIX) as PagedKind[]) {
      const files = book.sources
        .filter((s) => s.kind === kind && isPagedKind(s.kind) && (s.format === 'pdf' || s.format === 'image'))
        .sort((a, b) => a.addedAt.localeCompare(b.addedAt) || naturalCompare(a.name, b.name));
      if (!files.length) continue;
      groups.push({
        prefix: PAGE_PREFIX[kind],
        items: files.map((s) => ({
          type: s.format === 'pdf' ? ('pdf' as const) : ('image' as const),
          path: join(dir, s.file),
          sourceId: s.id,
        })),
      });
    }
    return groups;
  }

  /** Starts drawing (or continues); returns at once. A book that is already being drawn is left alone. */
  start(slug: string): void {
    if (this.runs.has(slug)) return;
    const book = this.library.require(slug);
    const dir = this.library.dir(slug);
    const groups = LessonIngest.groups(book, dir);
    const ocrLang = LessonIngest.ocrLanguage(book.targetLang);
    const now = new Date().toISOString();
    if (!groups.length) {
      this.library.update(slug, (b) => ({
        ...b,
        pages: [],
        ingest: { state: 'done', done: 0, total: 0, finishedAt: now },
      }));
      return;
    }
    const run: Run = { controller: new AbortController(), done: 0, total: book.ingest.total };
    this.runs.set(slug, run);
    this.library.update(slug, (b) => ({
      ...b,
      ingest: { state: 'running', done: 0, total: b.ingest.total, startedAt: now },
    }));
    const pages: PageImageMeta[] = [];
    const save = (ingest: Ingest) => this.library.update(slug, (b) => ({ ...b, pages: pages.map(toEntry), ingest }));

    renderPagesInWorker(
      { outDir: join(dir, 'pages'), groups, resume: true, ...(ocrLang ? { ocrLang } : {}) },
      {
        signal: run.controller.signal,
        onTotal: (total) => {
          run.total = total;
        },
        onPage: (page) => {
          pages.push(page);
          run.done = pages.length;
          if (run.done % SAVE_EVERY === 0) {
            this.library.update(slug, (b) => ({ ...b, ingest: { ...b.ingest, done: run.done, total: run.total } }));
          }
        },
      },
    )
      .then(() => {
        save({ state: 'done', done: run.done, total: run.total, startedAt: now, finishedAt: new Date().toISOString() });
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        const canceled = run.controller.signal.aborted;
        if (!canceled) this.log.warn({ slug, err: message }, 'lesson pages could not be drawn');
        // A book deleted while it was drawn has nothing left to save.
        if (!this.library.get(slug)) return;
        const shutdown = run.controller.signal.reason === SHUTDOWN;
        save({
          state: shutdown ? 'interrupted' : canceled ? 'canceled' : 'failed',
          done: run.done,
          total: run.total,
          startedAt: now,
          ...(canceled ? {} : { error: /timed out/.test(message) ? 'RENDER_TIMEOUT' : 'RENDER_FAILED' }),
        });
      })
      .finally(() => {
        this.runs.delete(slug);
      });
  }

  /** Server shutdown: every run stops (and is continued with «ادامه» after the next start). */
  stopAll(): void {
    for (const run of this.runs.values()) run.controller.abort(SHUTDOWN);
  }

  /** Stops a run; the pages drawn so far stay. */
  cancel(slug: string): void {
    this.runs.get(slug)?.controller.abort();
  }

  /**
   * Removes the pictures of one kind: page ids are numbered across a kind's files, so after a file of that kind is
   * removed (or one is added before others) its pages are drawn again rather than kept under shifted numbers.
   */
  static clearKind(dir: string, book: LessonBook, kind: PagedKind): LessonBook {
    for (const page of book.pages.filter((p) => p.kind === kind)) {
      for (const file of [`${page.id}.webp`, `thumbs/${page.id}.webp`, `text/${page.id}.json`]) {
        const path = join(dir, 'pages', file);
        if (existsSync(path)) rmSync(path, { force: true });
      }
    }
    return { ...book, pages: book.pages.filter((p) => p.kind !== kind) };
  }
}

function toEntry(meta: PageImageMeta): PageEntry {
  return {
    id: meta.id,
    kind: KIND_OF_PREFIX[meta.prefix] ?? 'book',
    n: meta.n,
    sourceId: meta.sourceId,
    index: meta.index,
    width: meta.width,
    height: meta.height,
    hasText: meta.hasText,
    ...(meta.ocr ? { ocr: true as const } : {}),
    ...(meta.failed ? { failed: true as const } : {}),
  };
}
