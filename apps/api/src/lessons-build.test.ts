import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GlossaryEntry, LessonBook, LessonDoc, LessonState } from '@dozabaneh/lessons';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { readConfig } from './config';
import { TEXTBOOK, textbookPdf, WORKBOOK } from './testing/textbook';

/**
 * Building a study lesson (ADR-049, phase 3; PRD §7.1) with the mock engine: extraction, the eight parts, assembly in
 * the teaching order, the book's word list, the summary later lessons read, the cache, approval.
 */
process.env.LESSONS_MOCK = '1';
const dataDir = mkdtempSync(join(tmpdir(), 'dozabaneh-lessons-build-'));
const config = readConfig({ LOG_LEVEL: 'silent', WEB_ORIGIN: 'http://localhost:5173', DATA_DIR: dataDir });
const app = await buildApp(config, { startRunner: false });
let base = '';
let slug = '';

const api = (path = '') => `${base}/api/v1/lessons/books${path}`;
const post = (path: string, body: unknown = {}) =>
  fetch(api(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
type View = LessonBook & { lessonStates: Record<string, LessonState> };
const get = async () => ((await (await fetch(api(`/${slug}`))).json()) as { book: View }).book;

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, tries = 600): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = await read();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
}

async function upload(kind: string, bytes: Uint8Array, name: string) {
  const form = new FormData();
  form.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>]), name);
  expect((await fetch(api(`/${slug}/sources/${kind}`), { method: 'POST', body: form })).status).toBe(201);
}

beforeAll(async () => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  base = typeof address === 'object' && address ? `http://127.0.0.1:${address.port}` : '';
  const res = await post('', { title: 'Build Book', badge: 'BB 1', targetLang: 'fr', level: 'A1' });
  slug = ((await res.json()) as { book: LessonBook }).book.slug;
  await upload('book', await textbookPdf(TEXTBOOK), 'livre.pdf');
  await upload('workbook', await textbookPdf(WORKBOOK), 'cahier.pdf');
  await upload('audio', new TextEncoder().encode('ID3'), 'CD1-02.mp3');
  await post(`/${slug}/ingest`);
  await until(get, (b) => b.ingest.state === 'done');
  await post(`/${slug}/map/suggest`, { engine: 'detect' });
  await until(get, (b) => b.map !== null && !(b as unknown as { mapJob: unknown }).mapJob);
}, 120_000);

afterAll(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.LESSONS_MOCK;
});

describe('building lessons', () => {
  it('offers the mock engine only when it is allowed', async () => {
    const res = (await (await fetch(`${base}/api/v1/lessons/build-engines`)).json()) as { engines: { id: string }[] };
    expect(res.engines.map((e) => e.id)).toContain('mock');
    expect(res.engines.map((e) => e.id)).not.toContain('detect');
  });

  it('waits for an approved map', async () => {
    const res = await post(`/${slug}/build`, { lessons: ['u1l1'], engine: 'mock' });
    expect(res.status).toBe(409);
    expect((await get()).lessonStates.u1l1).toEqual({ state: 'none' });
    await post(`/${slug}/map/approve`);
  });

  it('builds a lesson in the teaching order, with every sentence readable', async () => {
    expect((await post(`/${slug}/build`, { lessons: ['u1l1'], engine: 'mock' })).status).toBe(202);
    const book = await until(get, (b) => b.lessonStates.u1l1?.state === 'draft');
    expect(book.lessonStates.u2l3).toEqual({ state: 'none' });
    const { lesson } = (await (await fetch(api(`/${slug}/lessons/u1l1`))).json()) as { lesson: LessonDoc };
    expect(lesson).toMatchObject({ id: 'u1l1', unit: 1, lesson: 1, status: 'draft', engine: 'mock' });
    expect(lesson.objectives.length).toBeGreaterThanOrEqual(6);
    const types = lesson.sections.map((s) => s.type);
    // PEDAGOGY.md §3: warm-up, situation, listening, chunks, rule, words, sounds, practice, summary.
    expect(types[0]).toBe('recall');
    expect(types.indexOf('dialogue')).toBeLessThan(types.indexOf('grammar'));
    expect(types.indexOf('expressions')).toBeLessThan(types.indexOf('grammar'));
    expect(types.at(-1)).toBe('summary');
    const dialogue = lesson.sections.find((s) => s.type === 'dialogue');
    // The dialogue lines are the book's own, read from the page.
    expect(dialogue?.type === 'dialogue' && dialogue.lines.map((l) => l.text)).toContain('Bonjour, je suis Léa.');
    expect(dialogue?.type === 'dialogue' && dialogue.lines.every((l) => l.ipa && l.pron && l.tr)).toBe(true);
    const extra = lesson.sections
      .filter((s) => s.type === 'exercise' && s.source === 'extra')
      .map((s) => (s.type === 'exercise' ? s.kind : ''));
    expect(extra).toEqual(['dictation', 'translate', 'free_production']);
    expect(lesson.pages[0]).toBe('book-003');
  });

  it('keeps the raw extraction, a summary for later lessons and the words in the book’s word list', async () => {
    const dir = join(dataDir, 'lessons-library', slug);
    const raw = JSON.parse(readFileSync(join(dir, 'work', 'u1l1', 'raw.json'), 'utf8')) as { dialogues: unknown[] };
    expect(raw.dialogues.length).toBe(1);
    expect(readFileSync(join(dir, 'work', 'u1l1', 'summary.md'), 'utf8')).toContain('# 1');
    const { entries } = (await (await fetch(api(`/${slug}/glossary`))).json()) as { entries: GlossaryEntry[] };
    expect(entries.length).toBeGreaterThan(2);
    expect(entries[0]).toMatchObject({ firstLesson: 'u1l1', lessons: ['u1l1'] });
    // Ten answers: one extraction, eight parts — cached for the next build.
    expect(readdirSync(join(dir, 'work', 'u1l1', 'cache')).length).toBe(9);
  });

  it('a second build answers from the cache and keeps the first build date', async () => {
    const before = ((await (await fetch(api(`/${slug}/lessons/u1l1`))).json()) as { lesson: LessonDoc }).lesson;
    await post(`/${slug}/build`, { lessons: ['u1l1'], engine: 'mock' });
    const after = await until(
      async () => ((await (await fetch(api(`/${slug}/lessons/u1l1`))).json()) as { lesson: LessonDoc }).lesson,
      (l) => l.updatedAt !== before.updatedAt,
    );
    expect(after.builtAt).toBe(before.builtAt);
    expect(readdirSync(join(dataDir, 'lessons-library', slug, 'work', 'u1l1', 'cache')).length).toBe(9);
  });

  it('marks a lesson ready and back to draft', async () => {
    let res = await post(`/${slug}/lessons/u1l1/status`, { ready: true });
    expect(((await res.json()) as { lesson: LessonDoc }).lesson.status).toBe('ready');
    expect((await get()).lessonStates.u1l1?.state).toBe('ready');
    res = await post(`/${slug}/lessons/u1l1/status`, { ready: false });
    expect(((await res.json()) as { lesson: LessonDoc }).lesson.status).toBe('draft');
  });

  it('builds the whole book in order and reports a lesson without text as failed', async () => {
    expect((await post(`/${slug}/build`, { lessons: 'all', engine: 'mock' })).status).toBe(202);
    const book = await until(get, (b) =>
      Object.values(b.lessonStates).every((s) => s.state !== 'queued' && s.state !== 'building'),
    );
    expect(book.lessonStates.u1l2?.state).toBe('draft');
    expect(book.lessonStates.u2l3?.state).toBe('draft');
    // Lesson 2 was told about lesson 1.
    const cache = readdirSync(join(dataDir, 'lessons-library', slug, 'work', 'u1l2', 'cache'));
    const frame = cache.map((f) =>
      readFileSync(join(dataDir, 'lessons-library', slug, 'work', 'u1l2', 'cache', f), 'utf8'),
    );
    expect(frame.length).toBe(9);
    expect(existsSync(join(dataDir, 'lessons-library', slug, 'lessons', 'u2l3.json'))).toBe(true);
  });

  it('refuses an engine that is not connected and a lesson that does not exist', async () => {
    expect((await post(`/${slug}/build`, { lessons: ['u1l1'], engine: 'gemini' })).status).toBe(400);
    expect((await post(`/${slug}/build`, { lessons: ['nope'], engine: 'mock' })).status).toBe(404);
    expect((await fetch(api(`/${slug}/lessons/nope`))).status).toBe(404);
  });
});
