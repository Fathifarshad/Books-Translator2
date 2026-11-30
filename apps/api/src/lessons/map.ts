import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assignIds,
  type BookMap,
  type BookMapEdit,
  BookMapEditSchema,
  cdRefsIn,
  type DetectedStart,
  detectLessonStarts,
  type LessonBook,
  mapFromDetection,
  matchTrack,
  type PageHead,
  sortTracks,
  trackKeyOf,
  trackRef,
} from '@dozabaneh/lessons';
import type { StoredPageText } from '@dozabaneh/pdf';
import {
  isProviderId,
  type LessonMapTaskInput,
  type LessonMapTaskResult,
  PROVIDER_IDS,
  type ProviderId,
} from '@dozabaneh/shared';
import type { FastifyBaseLogger } from 'fastify';
import { runAssistTask } from '../assist/task';
import { httpError } from '../routes/errors';
import type { ProviderService } from '../settings/providers';
import type { LessonLibrary } from './store';

/**
 * «نقشهٔ کتاب» (ADR-049, phase 2): proposes a textbook's units, lessons, pages and CD tracks — through the AI engine
 * (`lesson_map` task, `prompts/lessons/book_map.md`) or, with `detect`, from the lesson heads the app finds itself —
 * and keeps the owner's edits and approval in `book.json`. A proposal runs in the background; the book's page polls.
 */
export type MapEngine = ProviderId | 'detect';
export const isMapEngine = (id: string): id is MapEngine => id === 'detect' || isProviderId(id);

export interface MapJob {
  state: 'running' | 'failed';
  engine: MapEngine;
  startedAt: string;
  error?: string;
}

/** The AI call (tests inject one). */
export type AskMap = (engine: ProviderId, input: LessonMapTaskInput, book: LessonBook) => Promise<LessonMapTaskResult>;

/** Contents pages carry their whole text; other pages their head. */
const CONTENTS = /sommaire|table des mati|contents|inhalt|índice|indice|sumario|indice generale/i;
const FULL_TEXT_CHARS = 2500;
const HEAD_LINES = 6;
const HEAD_CHARS = 220;
/** The first pages of a book usually hold the contents: always sent whole. */
const FRONT_PAGES = { book: 14, workbook: 6 } as const;

export class LessonMapService {
  private readonly jobs = new Map<string, MapJob>();

  constructor(
    private readonly deps: {
      library: LessonLibrary;
      providers?: ProviderService;
      log: Pick<FastifyBaseLogger, 'warn'>;
      ask?: AskMap;
    },
  ) {}

  job(slug: string): MapJob | null {
    return this.jobs.get(slug) ?? null;
  }

  /** Engines that can propose a map now, best first: Claude Code, then the assistant engine, then the others. */
  engines(): { id: MapEngine; ready: boolean; model?: string }[] {
    const providers = this.deps.providers;
    const list: { id: MapEngine; ready: boolean; model?: string }[] = [];
    if (providers) {
      const assistant = providers.assistantEngine();
      const order = [...PROVIDER_IDS].sort((a, b) => rank(a, assistant) - rank(b, assistant));
      for (const id of order) {
        const v = providers.view(id);
        list.push({ id, ready: v.ready, model: v.model });
      }
    }
    list.push({ id: 'detect', ready: true });
    return list;
  }

  defaultEngine(): MapEngine {
    return this.engines().find((e) => e.ready)?.id ?? 'detect';
  }

  /** Starts a proposal in the background; an approved map is only replaced when `replace` says so. */
  suggest(slug: string, engine: MapEngine, replace = false): void {
    const book = this.deps.library.require(slug);
    if (!book.pages.length) throw httpError(400, 'NO_PAGES');
    if (book.map?.status === 'approved' && !replace) throw httpError(409, 'MAP_APPROVED');
    if (this.jobs.get(slug)?.state === 'running') return;
    if (engine !== 'detect' && !this.deps.ask && !this.deps.providers?.view(engine).ready)
      throw httpError(400, 'ENGINE_NOT_READY');
    const job: MapJob = { state: 'running', engine, startedAt: new Date().toISOString() };
    this.jobs.set(slug, job);
    this.propose(book, engine)
      .then((edit) => {
        this.save(slug, edit, { origin: engine === 'detect' ? 'detected' : 'ai', engine, status: 'draft' });
        this.jobs.delete(slug);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.deps.log.warn({ slug, engine, err: message }, 'book map proposal failed');
        this.jobs.set(slug, { ...job, state: 'failed', error: /^[A-Z_]+$/.test(message) ? message : 'MAP_FAILED' });
      });
  }

  /** The proposal itself (exported for tests through `suggest`). */
  private async propose(book: LessonBook, engine: MapEngine): Promise<BookMapEdit> {
    const dir = this.deps.library.dir(book.slug);
    const texts = pageTexts(dir, book);
    const heads: PageHead[] = book.pages.map((p) => ({
      kind: p.kind,
      n: p.n,
      lines: (texts.get(p.id) ?? []).slice(0, HEAD_LINES),
    }));
    const detected = detectLessonStarts(heads);
    const audio = sortTracks(book.sources.filter((s) => s.kind === 'audio'));
    const counts = {
      book: book.pages.filter((p) => p.kind === 'book').length,
      workbook: book.pages.filter((p) => p.kind === 'workbook').length,
    };

    let edit: BookMapEdit;
    if (engine === 'detect') {
      if (!detected.some((d) => d.kind === 'book')) throw new Error('NOTHING_DETECTED');
      edit = mapFromDetection(detected, counts);
    } else {
      const input: LessonMapTaskInput = {
        book: { title: book.title, targetLang: book.targetLang, level: book.level, explainLang: book.explainLang },
        pages: book.pages
          .filter((p) => !p.failed)
          .map((p) => {
            const lines = texts.get(p.id) ?? [];
            const whole = lines.join('\n');
            const front = p.n <= FRONT_PAGES[p.kind] || CONTENTS.test(lines.slice(0, 4).join(' '));
            return {
              id: p.id,
              kind: p.kind,
              n: p.n,
              text: front
                ? whole.slice(0, FULL_TEXT_CHARS)
                : lines.slice(0, HEAD_LINES).join('\n').slice(0, HEAD_CHARS),
            };
          }),
        tracks: audio.map((s) => {
          const key = trackKeyOf(s.name);
          return { id: s.id, name: s.name, ref: key ? trackRef(key) : null };
        }),
        detected: detected.map(({ kind, n, lesson, unit }: DetectedStart) => ({ kind, n, lesson, unit })),
      };
      const ask = this.deps.ask ?? this.askEngine();
      const out = await ask(engine, input, book);
      const known = new Set(audio.map((s) => s.id));
      edit = {
        pageOffset: out.pageOffset,
        units: out.units.map((u) => ({
          number: u.number,
          title: u.title,
          lessons: u.lessons.map((l) => ({
            number: l.number,
            title: l.title,
            bookPages: l.bookPages,
            workbookPages: l.workbookPages,
            tracks: l.cdTracks.filter((t) => known.has(t)),
            goals: l.goals.slice(0, 6),
          })),
        })),
        extras: out.extras.map((e) => ({ title: e.title, kind: e.kind, bookPages: e.bookPages })),
        notes: out.notes,
      };
    }
    return withPrintedTracks(edit, book, texts, audio);
  }

  private askEngine(): AskMap {
    const providers = this.deps.providers;
    if (!providers) throw httpError(400, 'ENGINE_NOT_READY');
    return async (engine, input, book) =>
      runAssistTask(
        providers,
        engine,
        'lesson_map',
        { sourceLang: book.targetLang, targetLang: book.explainLang, book: { title: book.title, authors: [] } },
        input,
        5 * 60_000,
      );
  }

  /** The owner's edit (or a proposal): unknown pages and tracks dropped, ids kept or assigned. */
  save(
    slug: string,
    raw: BookMapEdit,
    meta: { origin?: BookMap['origin']; engine?: string; status?: BookMap['status'] } = {},
  ): LessonBook {
    const edit = BookMapEditSchema.parse(raw);
    return this.deps.library.update(slug, (book) => {
      const pages = { book: new Set<number>(), workbook: new Set<number>() };
      for (const p of book.pages) pages[p.kind].add(p.n);
      const tracks = new Set(book.sources.filter((s) => s.kind === 'audio').map((s) => s.id));
      const clean: BookMapEdit = {
        ...edit,
        units: edit.units.map((u) => ({
          ...u,
          lessons: u.lessons.map((l) => ({
            ...l,
            bookPages: uniq(l.bookPages.filter((n) => pages.book.has(n))),
            workbookPages: uniq(l.workbookPages.filter((n) => pages.workbook.has(n))),
            tracks: [...new Set(l.tracks.filter((t) => tracks.has(t)))],
            goals: l.goals.map((g) => g.trim()).filter(Boolean),
          })),
        })),
        extras: edit.extras.map((e) => ({ ...e, bookPages: uniq(e.bookPages.filter((n) => pages.book.has(n))) })),
      };
      const { units, extras } = assignIds(clean);
      const map: BookMap = {
        status: meta.status ?? book.map?.status ?? 'draft',
        origin: meta.origin ?? book.map?.origin ?? 'manual',
        ...(meta.engine ? { engine: meta.engine } : book.map?.engine ? { engine: book.map.engine } : {}),
        pageOffset: clean.pageOffset,
        units,
        extras,
        notes: clean.notes ?? [],
        updatedAt: new Date().toISOString(),
        ...(book.map?.approvedAt && (meta.status ?? book.map.status) === 'approved'
          ? { approvedAt: book.map.approvedAt }
          : {}),
      };
      return { ...book, map };
    });
  }

  approve(slug: string): LessonBook {
    const book = this.deps.library.require(slug);
    if (!book.map?.units.some((u) => u.lessons.length)) throw httpError(400, 'MAP_EMPTY');
    return this.deps.library.update(slug, (b) => ({
      ...b,
      map: b.map ? { ...b.map, status: 'approved', approvedAt: new Date().toISOString() } : null,
    }));
  }

  reopen(slug: string): LessonBook {
    return this.deps.library.update(slug, (b) => ({ ...b, map: b.map ? { ...b.map, status: 'draft' } : null }));
  }
}

function rank(id: ProviderId, assistant: string): number {
  if (id === 'claude_code') return 0;
  if (id === assistant) return 1;
  return 2;
}

const uniq = (list: number[]) => [...new Set(list)].sort((a, b) => a - b);

/** Every page's lines in reading order, from `pages/text/<id>.json`. */
function pageTexts(dir: string, book: LessonBook): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const p of book.pages) {
    const path = join(dir, 'pages', 'text', `${p.id}.json`);
    if (!existsSync(path)) continue;
    try {
      const stored = JSON.parse(readFileSync(path, 'utf8')) as StoredPageText;
      const lines = [...stored.lines]
        .sort((a, b) => a.y - b.y || a.x0 - b.x0)
        .map((l) => l.t.trim())
        .filter(Boolean);
      out.set(p.id, lines);
    } catch {
      // An unreadable text file: the page counts as having no text.
    }
  }
  return out;
}

/**
 * Track references printed on a lesson's pages («cd1-54») join the lesson's tracks: the engine may miss them, the
 * detection never sees them otherwise.
 */
function withPrintedTracks(
  edit: BookMapEdit,
  book: LessonBook,
  texts: Map<string, string[]>,
  audio: { id: string; name: string }[],
): BookMapEdit {
  if (!audio.length) return edit;
  const pageId = (kind: 'book' | 'workbook', n: number) => book.pages.find((p) => p.kind === kind && p.n === n)?.id;
  return {
    ...edit,
    units: edit.units.map((u) => ({
      ...u,
      lessons: u.lessons.map((l) => {
        const text = [
          ...l.bookPages.map((n) => pageId('book', n)),
          ...l.workbookPages.map((n) => pageId('workbook', n)),
        ]
          .map((id) => (id ? (texts.get(id) ?? []).join(' ') : ''))
          .join(' ');
        const found = cdRefsIn(text)
          .map((ref) => matchTrack(ref, audio)?.id)
          .filter((id): id is string => Boolean(id));
        return { ...l, tracks: [...new Set([...l.tracks, ...found])] };
      }),
    })),
  };
}
