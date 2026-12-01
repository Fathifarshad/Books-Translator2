import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  allLessons,
  BookMapEditSchema,
  detectFormat,
  extensionOf,
  isPagedKind,
  type LessonBook,
  LessonBookInputSchema,
  LessonBookUpdateSchema,
  type SourceFile,
  SourceKindSchema,
  storedFileName,
  summarize,
} from '@dozabaneh/lessons';
import { API_PREFIX } from '@dozabaneh/shared';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app';
import { httpError } from '../routes/errors';
import { LessonBuilder, readGlossary } from './builder';
import { LessonIngest } from './ingest';
import { isMapEngine } from './map';
import { newSourceId } from './store';

/**
 * HTTP API of «درسنامه آموزشی» (ADR-049), phase 1: books, their files, and the page pictures.
 *   GET    /lessons/books                      library
 *   POST   /lessons/books                      new book (settings only)
 *   GET    /lessons/books/:slug                one book (with the live drawing progress)
 *   PATCH  /lessons/books/:slug                change its settings
 *   DELETE /lessons/books/:slug                remove the book's folder (the owner's original files are elsewhere)
 *   POST   /lessons/books/:slug/sources/:kind  add one file (multipart): book | workbook pages, or audio
 *   DELETE /lessons/books/:slug/sources/:id
 *   POST   /lessons/books/:slug/ingest         draw the pages (or continue); …/ingest/cancel stops
 *   GET    /lessons/books/:slug/pages/<id>.webp · pages/thumbs/<id>.webp · pages/text/<id>.json
 */
const P = `${API_PREFIX}/lessons/books`;
const PAGE_FILE = /^(?:thumbs\/)?(?:book|wb)-\d{3,}\.webp$|^text\/(?:book|wb)-\d{3,}\.json$/;

export async function lessonRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }): Promise<void> {
  const { lessons: library, lessonIngest: ingest, lessonMaps: maps, lessonBuilder: builder, config } = ctx;
  const view = (book: LessonBook) => ({
    ...book,
    ingest: ingest.view(book),
    mapJob: maps.job(book.slug),
    lessonStates: builder.states(book),
    /** Scanned pages of this book's language can be read (its OCR data is installed). */
    ocrAvailable: Boolean(LessonIngest.ocrLanguage(book.targetLang)),
  });

  app.get(P, async () => ({
    books: library.list().map((b) => ({ ...summarize(b), ingest: ingest.view(b) })),
  }));

  app.post(P, async (req, reply) => {
    const book = library.create(LessonBookInputSchema.parse(req.body ?? {}));
    reply.code(201);
    return { book: view(book) };
  });

  app.get<{ Params: { slug: string } }>(`${P}/:slug`, async (req) => ({
    book: view(library.require(req.params.slug)),
  }));

  app.patch<{ Params: { slug: string } }>(`${P}/:slug`, async (req) => {
    const change = LessonBookUpdateSchema.parse(req.body ?? {});
    const book = library.update(req.params.slug, (b) => ({ ...b, ...stripUndefined(change) }));
    return { book: view(book) };
  });

  app.delete<{ Params: { slug: string } }>(`${P}/:slug`, async (req, reply) => {
    library.require(req.params.slug);
    ingest.cancel(req.params.slug);
    library.remove(req.params.slug);
    return reply.code(204).send();
  });

  /** One file per request, streamed to disk; its kind decides what it may be (pages: PDF or pictures; CD: sound). */
  app.post<{ Params: { slug: string; kind: string } }>(`${P}/:slug/sources/:kind`, async (req, reply) => {
    const kind = SourceKindSchema.safeParse(req.params.kind);
    if (!kind.success) throw httpError(400, 'UNKNOWN_KIND');
    const book = library.require(req.params.slug);
    const dir = library.dir(book.slug);
    const file = await req.file({ limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });
    if (!file) throw httpError(400, 'NO_FILE');
    const id = newSourceId();
    const folder = join(dir, 'source', kind.data);
    await mkdir(folder, { recursive: true });
    const tmp = join(folder, `${id}.part`);
    let format: SourceFile['format'] | null = null;
    try {
      await pipeline(file.file, createWriteStream(tmp));
      if (file.file.truncated) throw httpError(413, 'FILE_TOO_LARGE');
      const handle = await open(tmp, 'r');
      const head = new Uint8Array(16);
      try {
        await handle.read(head, 0, 16, 0);
      } finally {
        await handle.close();
      }
      format = detectFormat(kind.data, file.filename ?? '', head);
      if (!format) throw httpError(415, kind.data === 'audio' ? 'NOT_AUDIO' : 'NOT_PAGES');
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
    const name = storedFileName(id, file.filename || `${kind.data}`);
    await rename(tmp, join(folder, name));
    const size = (await stat(join(folder, name))).size;
    const source: SourceFile = {
      id,
      kind: kind.data,
      format,
      name: (file.filename || name).slice(0, 260),
      file: `source/${kind.data}/${name}`,
      size,
      addedAt: new Date().toISOString(),
    };
    const next = library.update(book.slug, (b) => ({ ...b, sources: [...b.sources, source] }));
    reply.code(201);
    return { source, book: view(next) };
  });

  app.delete<{ Params: { slug: string; id: string } }>(`${P}/:slug/sources/:id`, async (req) => {
    const book = library.require(req.params.slug);
    if (ingest.isRunning(book.slug)) throw httpError(409, 'INGEST_RUNNING');
    const source = book.sources.find((s) => s.id === req.params.id);
    if (!source) throw httpError(404, 'SOURCE_NOT_FOUND');
    const dir = library.dir(book.slug);
    await rm(join(dir, source.file), { force: true });
    const next = library.update(book.slug, (b) => {
      const rest = { ...b, sources: b.sources.filter((s) => s.id !== source.id) };
      if (!isPagedKind(source.kind)) {
        // A removed track leaves the lessons that used it.
        const map = rest.map && {
          ...rest.map,
          units: rest.map.units.map((u) => ({
            ...u,
            lessons: u.lessons.map((l) => ({ ...l, tracks: l.tracks.filter((t) => t !== source.id) })),
          })),
        };
        return { ...rest, map };
      }
      const cleared = LessonIngest.clearKind(dir, rest, source.kind);
      return { ...cleared, ingest: { state: 'idle', done: 0, total: 0 } };
    });
    return { book: view(next) };
  });

  app.post<{ Params: { slug: string } }>(`${P}/:slug/ingest`, async (req, reply) => {
    const book = library.require(req.params.slug);
    if (!book.sources.some((s) => isPagedKind(s.kind))) throw httpError(400, 'NO_PAGES');
    ingest.start(book.slug);
    reply.code(202);
    return { book: view(library.require(book.slug)) };
  });

  app.post<{ Params: { slug: string } }>(`${P}/:slug/ingest/cancel`, async (req) => {
    const book = library.require(req.params.slug);
    ingest.cancel(book.slug);
    return { book: view(book) };
  });

  app.get<{ Params: { slug: string; '*': string } }>(`${P}/:slug/pages/*`, async (req, reply) => {
    const rel = req.params['*'];
    if (!PAGE_FILE.test(rel)) throw httpError(404, 'PAGE_NOT_FOUND');
    const path = join(library.dir(req.params.slug), 'pages', rel);
    if (!existsSync(path)) throw httpError(404, 'PAGE_NOT_FOUND');
    const json = rel.endsWith('.json');
    reply.header('Content-Type', json ? 'application/json; charset=utf-8' : 'image/webp');
    // Pictures are redrawn when the files of a book change: a short cache, revalidated by the time stamp.
    reply.header('Cache-Control', 'private, max-age=60');
    reply.header('Last-Modified', (await stat(path)).mtime.toUTCString());
    return reply.send(createReadStream(path));
  });
  // ── Book map (phase 2) ──────────────────────────────────────────────────────────────────────────────────────

  app.get(`${API_PREFIX}/lessons/map-engines`, async () => ({
    engines: maps.engines(),
    default: maps.defaultEngine(),
  }));

  app.post<{ Params: { slug: string }; Body: { engine?: string; replace?: boolean } }>(
    `${P}/:slug/map/suggest`,
    async (req, reply) => {
      const engine = req.body?.engine ?? maps.defaultEngine();
      if (!isMapEngine(engine)) throw httpError(400, 'UNKNOWN_ENGINE');
      maps.suggest(req.params.slug, engine, req.body?.replace === true);
      reply.code(202);
      return { book: view(library.require(req.params.slug)) };
    },
  );

  app.put<{ Params: { slug: string } }>(`${P}/:slug/map`, async (req) => {
    library.require(req.params.slug);
    const book = maps.save(req.params.slug, BookMapEditSchema.parse(req.body ?? {}));
    return { book: view(book) };
  });

  app.post<{ Params: { slug: string } }>(`${P}/:slug/map/approve`, async (req) => ({
    book: view(maps.approve(req.params.slug)),
  }));

  app.post<{ Params: { slug: string } }>(`${P}/:slug/map/reopen`, async (req) => ({
    book: view(maps.reopen(req.params.slug)),
  }));

  // ── Building lessons (phase 3) ────────────────────────────────────────────────────────────────────────────

  app.get(`${API_PREFIX}/lessons/build-engines`, async () => {
    const engines: { id: string; ready: boolean; model?: string }[] = maps.engines().filter((e) => e.id !== 'detect');
    if (LessonBuilder.mockAllowed(ctx.providers)) engines.push({ id: 'mock', ready: true });
    return { engines, default: engines.find((e) => e.ready)?.id ?? null };
  });

  app.post<{ Params: { slug: string }; Body: { lessons?: string[] | 'all'; engine?: string } }>(
    `${P}/:slug/build`,
    async (req, reply) => {
      const book = library.require(req.params.slug);
      const all = book.map ? allLessons(book.map).map((l) => l.id) : [];
      const wanted = req.body?.lessons === 'all' || !req.body?.lessons ? all : req.body.lessons;
      const engine = req.body?.engine;
      if (!engine) throw httpError(400, 'ENGINE_NOT_READY');
      builder.enqueue(book.slug, wanted, engine);
      reply.code(202);
      return { book: view(library.require(book.slug)) };
    },
  );

  app.post<{ Params: { slug: string }; Body: { lesson?: string } }>(`${P}/:slug/build/cancel`, async (req) => {
    const book = library.require(req.params.slug);
    builder.cancel(book.slug, req.body?.lesson);
    return { book: view(book) };
  });

  app.get<{ Params: { slug: string; id: string } }>(`${P}/:slug/lessons/:id`, async (req) => {
    library.require(req.params.slug);
    const lesson = builder.lesson(req.params.slug, req.params.id);
    if (!lesson) throw httpError(404, 'LESSON_NOT_BUILT');
    return { lesson };
  });

  app.post<{ Params: { slug: string; id: string }; Body: { ready?: boolean } }>(
    `${P}/:slug/lessons/:id/status`,
    async (req) => {
      library.require(req.params.slug);
      return {
        lesson: builder.setStatus(req.params.slug, req.params.id, req.body?.ready === false ? 'draft' : 'ready'),
      };
    },
  );

  app.get<{ Params: { slug: string } }>(`${P}/:slug/glossary`, async (req) => {
    library.require(req.params.slug);
    return { entries: readGlossary(library.dir(req.params.slug)) };
  });

  // ── CD audio: the owner's tracks, with byte ranges so the player can seek ──────────────────────────────────

  app.get<{ Params: { slug: string; id: string } }>(`${P}/:slug/audio/:id`, async (req, reply) => {
    const book = library.require(req.params.slug);
    const source = book.sources.find((s) => s.id === req.params.id && s.kind === 'audio');
    if (!source) throw httpError(404, 'SOURCE_NOT_FOUND');
    const path = join(library.dir(book.slug), source.file);
    if (!existsSync(path)) throw httpError(404, 'SOURCE_NOT_FOUND');
    const size = (await stat(path)).size;
    reply.header('Content-Type', AUDIO_TYPES[extensionOf(source.file)] ?? 'application/octet-stream');
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'private, max-age=3600');
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && size > 0) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        reply.header('Content-Range', `bytes */${size}`);
        return reply.code(416).send();
      }
      reply.code(206);
      reply.header('Content-Range', `bytes ${start}-${end}/${size}`);
      reply.header('Content-Length', String(end - start + 1));
      return reply.send(createReadStream(path, { start, end }));
    }
    reply.header('Content-Length', String(size));
    return reply.send(createReadStream(path));
  });
}

const AUDIO_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};

const stripUndefined = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
