import { join } from 'node:path';
import { sampleBook } from '@dozabaneh/shared/sample-book';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { AccessControl, accessHook } from './access';
import { type Config, repoRoot } from './config';
import { CoverAiService } from './cover-ai/designer';
import { PainterService } from './cover-ai/painter';
import { type Db, openDb } from './db/client';
import { ensureLocalUser, seedBundle } from './db/repo';
import { EventBus } from './events';
import { FontRegistry, systemFontDirs } from './fonts/registry';
import { JobRunner, pipelineCtx } from './jobs/runner';
import { LessonBuilder } from './lessons/builder';
import { LessonIngest } from './lessons/ingest';
import { LessonMapService } from './lessons/map';
import { lessonRoutes } from './lessons/routes';
import { LessonLibrary } from './lessons/store';
import { advanceAll } from './pipeline/advance';
import { NotificationPoller } from './pipeline/notify';
import { assistRoutes } from './routes/assist';
import { audioRoutes } from './routes/audio';
import { authRoutes } from './routes/auth';
import { bookPdfRoutes } from './routes/book-pdf';
import { bookRoutes } from './routes/books';
import { coverAiRoutes } from './routes/cover-ai';
import { coverPrintRoutes } from './routes/cover-print';
import { coverStudioRoutes } from './routes/cover-studio';
import { HttpError } from './routes/errors';
import { eventRoutes } from './routes/events';
import { exportRoutes } from './routes/export';
import { glossaryRoutes } from './routes/glossary';
import { healthRoutes } from './routes/health';
import { pipelineRoutes } from './routes/pipeline';
import { searchRoutes } from './routes/search';
import { segmentRoutes } from './routes/segments';
import { settingsRoutes } from './routes/settings';
import { structureRoutes } from './routes/structure';
import { ProviderService } from './settings/providers';
import { createSecretBox } from './settings/secrets';
import { serveWeb } from './static';
import { TtsService } from './tts/service';

export interface AppContext {
  config: Config;
  db: Db;
  bus: EventBus;
  runner: JobRunner;
  providers: ProviderService;
  tts: TtsService;
  access: AccessControl;
  /** Typefaces for covers: shipped with the app and installed on this computer (ADR-048). */
  fonts: FontRegistry;
  /** The cover's illustrator and its AI design rounds (ADR-048, stage 2). */
  painter: PainterService;
  coverAi: CoverAiService;
  /** «درسنامه آموزشی» (ADR-049): textbook folders and the drawing of their pages. */
  lessons: LessonLibrary;
  lessonIngest: LessonIngest;
  lessonMaps: LessonMapService;
  lessonBuilder: LessonBuilder;
}

export interface BuildOptions {
  /** Start the inline job runner (tests drive it manually with `runner.drain()`). */
  startRunner?: boolean;
  /** Folders searched for installed fonts (tests pass none; default: the operating system's). */
  fontDirs?: string[];
  /** HTTP for the cover illustrator (tests stand in for Cloudflare and ComfyUI). */
  fetch?: ((url: string, init?: RequestInit) => Promise<Response>) | undefined;
  /** Database file name inside DATA_DIR (':memory:' for tests). */
  dbFile?: string;
}

export async function buildApp(
  config: Config,
  opts: BuildOptions = {},
): Promise<FastifyInstance & { ctx: AppContext }> {
  const app = Fastify({
    logger: config.LOG_LEVEL === 'silent' ? false : { level: config.LOG_LEVEL },
    bodyLimit: 2 * 1024 * 1024,
  });

  const db = openDb(config.dataDir, opts.dbFile);
  ensureLocalUser(db);
  if (config.AUTO_SEED) seedBundle(db, sampleBook, 'us_local');
  const bus = new EventBus();
  const secrets = createSecretBox(config.APP_SECRET, config.dataDir);
  const providers = new ProviderService(db, config, secrets);
  const tts = new TtsService(db, config, secrets);
  const access = new AccessControl(db);
  const fonts = new FontRegistry(() => opts.fontDirs ?? systemFontDirs());
  const painter = new PainterService(db, secrets, opts.fetch);
  const coverAi = new CoverAiService({ db, config, fonts, painter, providers });
  const lessons = new LessonLibrary(join(config.dataDir, 'lessons-library'));
  const lessonIngest = new LessonIngest(lessons, app.log);
  const lessonMaps = new LessonMapService({ library: lessons, providers, log: app.log });
  const lessonBuilder = new LessonBuilder({ library: lessons, providers, log: app.log });
  const ctx: AppContext = {
    config,
    db,
    bus,
    providers,
    tts,
    access,
    fonts,
    painter,
    coverAi,
    lessons,
    lessonIngest,
    lessonMaps,
    lessonBuilder,
    runner: undefined as unknown as JobRunner,
  };
  ctx.runner = new JobRunner({ db, bus, config, providers, tts, fonts, log: app.log });

  // CORS only for configured web origins (SPEC §16); the mobile app will use bearer tokens later.
  await app.register(cors, {
    origin: config.webOrigins,
    credentials: false,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  });
  await app.register(multipart);

  app.setErrorHandler((error: FastifyError | HttpError | ZodError, _req, reply) => {
    if (error instanceof HttpError) {
      return reply
        .status(error.statusCode)
        .send({ error: { code: error.code, message: error.code, details: error.details } });
    }
    if (error instanceof ZodError) {
      return reply
        .status(400)
        .send({ error: { code: 'INVALID_REQUEST', message: 'Invalid request', details: { issues: error.issues } } });
    }
    const fe = error as FastifyError;
    if (fe.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.status(413).send({ error: { code: 'FILE_TOO_LARGE', message: 'FILE_TOO_LARGE', details: {} } });
    }
    const status = fe.statusCode ?? 500;
    if (status >= 500) app.log.error(fe);
    return reply.status(status).send({
      error: { code: fe.code ?? 'INTERNAL', message: status >= 500 ? 'Internal error' : fe.message, details: {} },
    });
  });

  // Remote devices: password + read-only role; this computer is the owner (see access.ts).
  app.addHook('onRequest', accessHook(access, config.webOrigins));
  await app.register(healthRoutes, { config });
  await app.register(authRoutes, { ctx });
  await app.register(bookRoutes, { ctx });
  await app.register(structureRoutes, { ctx });
  await app.register(searchRoutes, { ctx });
  await app.register(eventRoutes, { ctx });
  await app.register(pipelineRoutes, { ctx });
  await app.register(glossaryRoutes, { ctx });
  await app.register(segmentRoutes, { ctx });
  await app.register(settingsRoutes, { ctx });
  await app.register(assistRoutes, { ctx });
  await app.register(exportRoutes, { ctx });
  await app.register(audioRoutes, { ctx });
  await app.register(bookPdfRoutes, { ctx });
  await app.register(coverStudioRoutes, { ctx });
  await app.register(coverAiRoutes, { ctx });
  await app.register(coverPrintRoutes, { ctx });
  await app.register(lessonRoutes, { ctx });

  if (config.SERVE_WEB && !serveWeb(app, join(repoRoot(), 'apps/web/dist'))) {
    app.log.warn('SERVE_WEB is on but apps/web/dist is missing: run `pnpm --filter @dozabaneh/web build`');
  }

  // Events written by the agent CLI (another process) reach open pages through the notifications table.
  const poller = new NotificationPoller(db, bus, () => ctx.runner.kick());
  if (opts.startRunner !== false) {
    advanceAll(pipelineCtx(ctx));
    ctx.runner.start();
    poller.start();
    lessonIngest.recover();
  }
  app.addHook('onClose', async () => {
    ctx.runner.stop();
    poller.stop();
    lessonIngest.stopAll();
    lessonBuilder.stopAll();
    db.$client.close();
  });
  return Object.assign(app, { ctx }) as unknown as FastifyInstance & { ctx: AppContext };
}
