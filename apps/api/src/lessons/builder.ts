import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mockOutput, validateResult } from '@dozabaneh/ai';
import {
  allLessons,
  findLesson,
  type GlossaryEntry,
  LESSON_SCHEMA_VERSION,
  type LessonBook,
  type LessonDoc,
  LessonDocSchema,
  type LessonState,
  SECTION_ORDER,
  sortTracks,
  trackKeyOf,
  trackRef,
} from '@dozabaneh/lessons';
import type { StoredPageText } from '@dozabaneh/pdf';
import {
  type AgentBatch,
  isProviderId,
  LESSON_PART_NAMES,
  LESSON_PARTS,
  type LessonBuildInput,
  type LessonBuildResult,
  type LessonExtractInput,
  type LessonRaw,
  type LessonSection,
} from '@dozabaneh/shared';
import type { FastifyBaseLogger } from 'fastify';
import { runAssistTask } from '../assist/task';
import { repoRoot } from '../config';
import { httpError } from '../routes/errors';
import type { ProviderService } from '../settings/providers';
import type { LessonLibrary } from './store';

/**
 * The lesson builder (ADR-049, phase 3; PRD §7.1): for each lesson of an approved map, in book order —
 *   1. collect the text of its pages (text layer or OCR),
 *   2. `lesson_extract`: what the pages print, untouched (`work/<id>/raw.json`),
 *   3. `lesson_build`, part by part (frame, dialogue, words, grammar, pronunciation, book exercises, extra exercises,
 *      summary — PEDAGOGY.md §3), each validated with the task's checks and one repair round,
 *   4. assemble `lessons/<id>.json` (draft), add its words to `glossary.json`, write a short summary for later lessons.
 * Every AI answer is cached by the hash of its input (`work/<id>/cache/`), so a stopped or failed build continues
 * where it was and costs nothing for the parts already written.
 */
export type BuildEngine = string;
type LessonTask = 'lesson_extract' | 'lesson_build';

/** Tests inject the engine call. */
export type AskLesson = <T extends LessonTask>(
  engine: BuildEngine,
  task: T,
  input: T extends 'lesson_extract' ? LessonExtractInput : LessonBuildInput,
  book: LessonBook,
) => Promise<T extends 'lesson_extract' ? LessonRaw : LessonBuildResult>;

interface Job {
  slug: string;
  lessonId: string;
  engine: BuildEngine;
  controller: AbortController;
}

const STEPS = 2 + LESSON_PART_NAMES.length + 1;

export class LessonBuilder {
  private queue: Job[] = [];
  private current: Job | null = null;
  private readonly live = new Map<string, LessonState>();

  constructor(
    private readonly deps: {
      library: LessonLibrary;
      providers?: ProviderService;
      log: Pick<FastifyBaseLogger, 'warn' | 'info'>;
      ask?: AskLesson;
    },
  ) {}

  /** `mock` builds placeholder lessons without an engine: for tests and the offline demo (LESSONS_MOCK=1). */
  static mockAllowed(providers?: ProviderService): boolean {
    return process.env.LESSONS_MOCK === '1' || providers?.assistantEngine() === 'mock';
  }

  private key(slug: string, id: string) {
    return `${slug}|${id}`;
  }

  /** Where each lesson of the book stands. */
  states(book: LessonBook): Record<string, LessonState> {
    const out: Record<string, LessonState> = {};
    if (!book.map) return out;
    const dir = this.deps.library.dir(book.slug);
    for (const lesson of allLessons(book.map)) {
      const live = this.live.get(this.key(book.slug, lesson.id));
      if (live) {
        out[lesson.id] = live;
        continue;
      }
      const doc = readLesson(dir, lesson.id);
      const saved = readState(dir, lesson.id);
      if (doc) out[lesson.id] = { state: doc.status, engine: doc.engine };
      else if (saved && (saved.state === 'failed' || saved.state === 'building')) {
        // A build that was going when the server stopped is interrupted; its cached parts are kept.
        out[lesson.id] = { ...saved, state: saved.state === 'building' ? 'interrupted' : 'failed' };
      } else out[lesson.id] = { state: 'none' };
    }
    return out;
  }

  /** Puts lessons in the queue (book order); a lesson already queued or building stays where it is. */
  enqueue(slug: string, lessonIds: string[], engine: BuildEngine): void {
    const book = this.deps.library.require(slug);
    if (book.map?.status !== 'approved') throw httpError(409, 'MAP_NOT_APPROVED');
    if (
      engine === 'mock'
        ? !LessonBuilder.mockAllowed(this.deps.providers)
        : !this.deps.ask && !(isProviderId(engine) && this.deps.providers?.view(engine).ready)
    ) {
      throw httpError(400, 'ENGINE_NOT_READY');
    }
    const order = allLessons(book.map).map((l) => l.id);
    const wanted = order.filter((id) => lessonIds.includes(id));
    if (!wanted.length) throw httpError(404, 'LESSON_NOT_FOUND');
    for (const lessonId of wanted) {
      const k = this.key(slug, lessonId);
      if (this.live.get(k)?.state === 'queued' || this.live.get(k)?.state === 'building') continue;
      this.queue.push({ slug, lessonId, engine, controller: new AbortController() });
      this.live.set(k, { state: 'queued', engine });
    }
    void this.pump();
  }

  cancel(slug: string, lessonId?: string): void {
    this.queue = this.queue.filter((j) => {
      const drop = j.slug === slug && (!lessonId || j.lessonId === lessonId);
      if (drop) this.live.delete(this.key(j.slug, j.lessonId));
      return !drop;
    });
    if (this.current && this.current.slug === slug && (!lessonId || this.current.lessonId === lessonId)) {
      this.current.controller.abort();
    }
  }

  stopAll(): void {
    this.queue = [];
    this.current?.controller.abort();
  }

  /** Builds the queue one lesson at a time (later lessons refer to earlier ones). */
  private async pump(): Promise<void> {
    if (this.current) return;
    const job = this.queue.shift();
    if (!job) return;
    this.current = job;
    const k = this.key(job.slug, job.lessonId);
    try {
      await this.build(job);
      this.live.delete(k);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const canceled = job.controller.signal.aborted;
      if (canceled) this.live.delete(k);
      else {
        const code = /^[A-Z_]+$/.test(message) ? message : 'BUILD_FAILED';
        this.deps.log.warn({ slug: job.slug, lesson: job.lessonId, err: message }, 'lesson build failed');
        const state: LessonState = { ...(this.live.get(k) ?? {}), state: 'failed', error: code, engine: job.engine };
        this.live.delete(k);
        if (this.deps.library.get(job.slug)) writeState(this.deps.library.dir(job.slug), job.lessonId, state);
      }
    } finally {
      this.current = null;
      void this.pump();
    }
  }

  private progress(job: Job, step: number, part?: string) {
    const state: LessonState = { state: 'building', step, total: STEPS, engine: job.engine, ...(part ? { part } : {}) };
    this.live.set(this.key(job.slug, job.lessonId), state);
    writeState(this.deps.library.dir(job.slug), job.lessonId, state);
  }

  private async build(job: Job): Promise<void> {
    const signal = job.controller.signal;
    const check = () => {
      if (signal.aborted) throw new Error('canceled');
    };
    const book = this.deps.library.require(job.slug);
    const map = book.map;
    const lesson = map ? findLesson(map, job.lessonId) : null;
    if (!map || !lesson) throw new Error('LESSON_NOT_FOUND');
    const dir = this.deps.library.dir(book.slug);
    const work = join(dir, 'work', lesson.id);
    mkdirSync(join(work, 'cache'), { recursive: true });

    // 1. The lesson's pages, in reading order.
    this.progress(job, 0, 'collect');
    const pages = [
      ...lesson.bookPages.map((n) => book.pages.find((p) => p.kind === 'book' && p.n === n)),
      ...lesson.workbookPages.map((n) => book.pages.find((p) => p.kind === 'workbook' && p.n === n)),
    ].filter((p): p is NonNullable<typeof p> => Boolean(p));
    if (!pages.length) throw new Error('NO_PAGES');
    const texts = pages.map((p) => ({
      id: p.id,
      kind: p.kind,
      printed: p.n + map.pageOffset[p.kind],
      text: pageText(dir, p.id),
    }));
    if (!texts.some((t) => t.text.trim().length > 30)) throw new Error('NO_TEXT');
    const audio = sortTracks(book.sources.filter((s) => s.kind === 'audio' && lesson.tracks.includes(s.id)));
    const meta = { title: book.title, targetLang: book.targetLang, level: book.level, explainLang: book.explainLang };

    // 2. What the pages print.
    check();
    this.progress(job, 1, 'extract');
    const raw = await this.ask(job, work, 'lesson_extract', {
      book: meta,
      lesson: { number: lesson.number, title: lesson.title },
      pages: texts,
      tracks: audio.map((s) => {
        const key = trackKeyOf(s.name);
        return { id: s.id, name: s.name, ref: key ? trackRef(key) : null };
      }),
    });
    writeJson(join(work, 'raw.json'), raw);

    // 3. The lesson, part by part.
    const previous = allLessons(map)
      .filter((l) => l.id !== lesson.id && isBefore(map, l.id, lesson.id))
      .map((l) => ({ lesson: l.number, summary: readText(join(dir, 'work', l.id, 'summary.md')) }))
      .filter((p) => p.summary)
      .slice(-4);
    const known = readGlossary(dir)
      .filter((g) => g.firstLesson !== lesson.id)
      .map((g) => g.term)
      .slice(0, 400);
    const transliteration = readText(join(repoRoot(), 'prompts', 'lessons', 'translit', `${book.targetLang}.md`));
    const built: LessonBuildResult[] = [];
    let context = '';
    for (const [i, part] of LESSON_PART_NAMES.entries()) {
      check();
      this.progress(job, 2 + i, part);
      const out = await this.ask(job, work, 'lesson_build', {
        book: { ...meta, secondLang: book.secondLang },
        lesson: { number: lesson.number, title: lesson.title, goals: lesson.goals },
        part,
        sectionTypes: [...LESSON_PARTS[part]],
        raw,
        previous,
        known,
        transliteration,
        context,
      });
      built.push(out);
      if (part === 'dialogue') {
        context = out.sections
          .flatMap((s) =>
            s.type === 'dialogue' ? s.lines.map((l) => `${l.speaker?.target ?? ''}: ${l.text} — ${l.tr}`) : [],
          )
          .join('\n')
          .slice(0, 6000);
      }
    }

    // 4. Assemble, words, summary.
    check();
    this.progress(job, STEPS - 1, 'assemble');
    const sections = orderSections(built.flatMap((b) => b.sections));
    const now = new Date().toISOString();
    const old = readLesson(dir, lesson.id);
    const doc: LessonDoc = LessonDocSchema.parse({
      schemaVersion: LESSON_SCHEMA_VERSION,
      id: lesson.id,
      unit: lesson.unit.number,
      lesson: lesson.number,
      title: { tr: lesson.title.tr, target: lesson.title.target || raw.title },
      unitTitle: { tr: lesson.unit.title.tr, target: lesson.unit.title.target },
      status: 'draft',
      pages: pages.map((p) => p.id),
      objectives: built.find((b) => b.objectives)?.objectives ?? [],
      sections,
      uncertain: [...raw.uncertain, ...built.flatMap((b) => b.uncertain)],
      engine: job.engine,
      builtAt: old?.builtAt ?? now,
      updatedAt: now,
    });
    writeJson(join(dir, 'lessons', `${lesson.id}.json`), doc);
    updateGlossary(dir, doc);
    writeFileSync(join(work, 'summary.md'), lessonSummary(doc));
    writeState(dir, lesson.id, { state: 'draft', engine: job.engine });
  }

  /** One AI task, answered from the cache when the same input was asked before. */
  private async ask<T extends LessonTask>(
    job: Job,
    work: string,
    task: T,
    input: T extends 'lesson_extract' ? LessonExtractInput : LessonBuildInput,
  ): Promise<T extends 'lesson_extract' ? LessonRaw : LessonBuildResult> {
    const hash = createHash('sha256')
      .update(JSON.stringify({ task, engine: job.engine, input }))
      .digest('hex')
      .slice(0, 24);
    const cached = join(work, 'cache', `${task}-${hash}.json`);
    if (existsSync(cached)) return JSON.parse(readFileSync(cached, 'utf8'));
    const book = this.deps.library.require(job.slug);
    const out = this.deps.ask
      ? await this.deps.ask(job.engine, task, input, book)
      : await this.engineCall(job.engine, task, input, book);
    writeJson(cached, out);
    return out;
  }

  private async engineCall<T extends LessonTask>(
    engine: BuildEngine,
    task: T,
    input: T extends 'lesson_extract' ? LessonExtractInput : LessonBuildInput,
    book: LessonBook,
  ): Promise<T extends 'lesson_extract' ? LessonRaw : LessonBuildResult> {
    if (engine === 'mock') {
      const batch = { schemaVersion: 1, batchId: 'mock', task, input } as unknown as AgentBatch;
      const out = mockOutput<T>(batch);
      const report = validateResult<T>(
        batch,
        { schemaVersion: 1, batchId: batch.batchId, ...(out as object) },
        { sourceLang: book.targetLang, targetLang: book.explainLang },
      );
      if (!report.ok) throw new Error('MOCK_INVALID');
      return out as never;
    }
    const providers = this.deps.providers;
    if (!providers || !isProviderId(engine)) throw new Error('ENGINE_NOT_READY');
    const out = await runAssistTask(
      providers,
      engine,
      task,
      { sourceLang: book.targetLang, targetLang: book.explainLang, book: { title: book.title, authors: [] } },
      input as Record<string, unknown>,
      10 * 60_000,
    );
    const { engine: _e, model: _m, ...result } = out as Record<string, unknown>;
    return result as never;
  }

  /** The built lesson, or null. */
  lesson(slug: string, lessonId: string): LessonDoc | null {
    return readLesson(this.deps.library.dir(slug), lessonId);
  }

  setStatus(slug: string, lessonId: string, status: LessonDoc['status']): LessonDoc {
    const dir = this.deps.library.dir(slug);
    const doc = readLesson(dir, lessonId);
    if (!doc) throw httpError(404, 'LESSON_NOT_BUILT');
    const next = { ...doc, status, updatedAt: new Date().toISOString() };
    writeJson(join(dir, 'lessons', `${lessonId}.json`), next);
    writeState(dir, lessonId, { state: status, engine: doc.engine });
    return next;
  }
}

// ── Files ───────────────────────────────────────────────────────────────────────────────────────────────────────

function writeJson(path: string, data: unknown) {
  const tmp = `${path}.part`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 1)}\n`);
  renameSync(tmp, path);
}

function readText(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : '';
  } catch {
    return '';
  }
}

function readLesson(dir: string, id: string): LessonDoc | null {
  const path = join(dir, 'lessons', `${id}.json`);
  if (!existsSync(path)) return null;
  try {
    return LessonDocSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
}

function readState(dir: string, id: string): LessonState | null {
  const text = readText(join(dir, 'work', id, 'state.json'));
  try {
    return text ? (JSON.parse(text) as LessonState) : null;
  } catch {
    return null;
  }
}

function writeState(dir: string, id: string, state: LessonState) {
  const work = join(dir, 'work', id);
  mkdirSync(work, { recursive: true });
  writeJson(join(work, 'state.json'), state);
}

/** A page's lines in reading order (top to bottom, then left to right). */
function pageText(dir: string, id: string): string {
  const text = readText(join(dir, 'pages', 'text', `${id}.json`));
  if (!text) return '';
  try {
    const stored = JSON.parse(text) as StoredPageText;
    return [...stored.lines]
      .sort((a, b) => a.y - b.y || a.x0 - b.x0)
      .map((l) => l.t)
      .join('\n')
      .slice(0, 12_000);
  } catch {
    return '';
  }
}

function isBefore(map: NonNullable<LessonBook['map']>, a: string, b: string): boolean {
  const order = allLessons(map).map((l) => l.id);
  return order.indexOf(a) < order.indexOf(b);
}

/** PEDAGOGY.md §3 order; within a type, the order the parts wrote them (book exercises before extra ones). */
export function orderSections(sections: LessonSection[]): LessonSection[] {
  const rank = (s: LessonSection) => (SECTION_ORDER as readonly string[]).indexOf(s.type);
  return sections
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
    .map(({ s }) => s);
}

export function readGlossary(dir: string): GlossaryEntry[] {
  const text = readText(join(dir, 'glossary.json'));
  try {
    return text ? (JSON.parse(text) as GlossaryEntry[]) : [];
  } catch {
    return [];
  }
}

/** Adds the lesson's vocabulary to the book's word list; a word met before keeps its first lesson. */
function updateGlossary(dir: string, doc: LessonDoc) {
  const entries = readGlossary(dir);
  const byTerm = new Map(entries.map((e) => [e.term.toLowerCase(), e]));
  for (const section of doc.sections) {
    if (section.type !== 'vocab') continue;
    for (const item of section.groups.flatMap((g) => g.items)) {
      const k = item.term.toLowerCase();
      const old = byTerm.get(k);
      if (old) {
        if (!old.lessons.includes(doc.id)) old.lessons.push(doc.id);
        continue;
      }
      const entry: GlossaryEntry = {
        term: item.term,
        lemma: item.lemma ?? item.term,
        ipa: item.ipa,
        pron: item.pron,
        tr: item.tr,
        ...(item.tr2 ? { tr2: item.tr2 } : {}),
        ...(item.pos ? { pos: item.pos } : {}),
        ...(item.gender ? { gender: item.gender } : {}),
        ...(item.note ? { note: item.note } : {}),
        firstLesson: doc.id,
        lessons: [doc.id],
      };
      entries.push(entry);
      byTerm.set(k, entry);
    }
  }
  writeJson(join(dir, 'glossary.json'), entries);
}

/** What later lessons are told about this one (PRD §7.1 step 7): its summary bullets, short. */
export function lessonSummary(doc: LessonDoc): string {
  const summary = doc.sections.find((s) => s.type === 'summary');
  const bullets = summary?.type === 'summary' ? summary.bullets.map((b) => `- ${b.label}: ${b.text}`) : [];
  return [`# ${doc.lesson} — ${doc.title.target} (${doc.title.tr})`, ...bullets].join('\n').slice(0, 1500);
}
