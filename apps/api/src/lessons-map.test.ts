import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BookMap, LessonBook } from '@dozabaneh/lessons';
import type { LessonMapTaskResult } from '@dozabaneh/shared';
import PDFDocument from 'pdfkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { readConfig } from './config';
import { LessonMapService } from './lessons/map';

/**
 * «نقشهٔ کتاب» (ADR-049, phase 2): proposals by detection and by an engine, the owner's edits, approval, and the CD
 * tracks served with byte ranges. The textbook is a synthetic PDF written here (original text, no real book).
 */
const dataDir = mkdtempSync(join(tmpdir(), 'dozabaneh-lessons-map-'));
const config = readConfig({ LOG_LEVEL: 'silent', WEB_ORIGIN: 'http://localhost:5173', DATA_DIR: dataDir });
const app = await buildApp(config, { startRunner: false });
let base = '';

/** A textbook: contents, unit openers, lessons with heads, a track reference on lesson 1, an alphabet page. */
function textbook(pages: string[][]): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A5', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    pages.forEach((lines, i) => {
      if (i) doc.addPage();
      lines.forEach((line, k) => {
        doc.fontSize(k === 0 ? 18 : 11).text(line, 40, 40 + k * 30);
      });
    });
    doc.end();
  });
}

const BOOK = [
  [
    'Sommaire',
    'Unité 1 Rencontres',
    'Leçon 1 Bienvenue ! 3',
    'Leçon 2 Qui est-ce ? 5',
    'Unité 2 Portraits',
    'Leçon 3 Ça va ? 7',
  ],
  ['UNITÉ 1', 'Rencontres', 'Une unité pour se présenter et saluer les gens.'],
  ['Leçon 1', 'Bienvenue !', 'Écoutez le dialogue (cd1-2) et répondez aux questions de la page.'],
  ['Leçon 1', 'Savoir dire', 'Saluer quelqu’un et se présenter avec son prénom et sa ville.'],
  ['Leçon 2', 'Qui est-ce ?', 'Regardez les photos et dites qui est sur chaque image du livre.'],
  ['Leçon 2', 'Grammaire', 'Le verbe être au présent avec les pronoms sujets et des exemples.'],
  ['UNITÉ 2', 'Leçon 3', 'Ça va ?', 'Écoutez et répétez les salutations avec les bonnes intonations.'],
  ['Alphabet', 'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z et les accents.'],
];
const WORKBOOK = [
  ['Leçon 1', 'Complétez les phrases avec le bon mot de la liste suivante.'],
  ['Leçon 2', 'Associez les questions et les réponses de la colonne de droite.'],
  ['Leçon 3', 'Écrivez trois salutations pour le matin, le soir et la nuit.'],
];

const api = (path = '') => `${base}/api/v1/lessons/books${path}`;
const get = async (slug: string) =>
  ((await (await fetch(api(`/${slug}`))).json()) as { book: LessonBook & { mapJob: unknown } }).book;

async function upload(slug: string, kind: string, bytes: Uint8Array, name: string) {
  const form = new FormData();
  form.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>]), name);
  const res = await fetch(api(`/${slug}/sources/${kind}`), { method: 'POST', body: form });
  expect(res.status).toBe(201);
}

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  for (let i = 0; i < 300; i++) {
    const v = await read();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
}

let slug = '';
let trackIds: string[] = [];

beforeAll(async () => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  base = typeof address === 'object' && address ? `http://127.0.0.1:${address.port}` : '';
  const res = await fetch(api(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Mon Livre', badge: 'ML 1', targetLang: 'fr', level: 'A1' }),
  });
  slug = ((await res.json()) as { book: LessonBook }).book.slug;
  await upload(slug, 'book', await textbook(BOOK), 'livre.pdf');
  await upload(slug, 'workbook', await textbook(WORKBOOK), 'cahier.pdf');
  await upload(slug, 'audio', new TextEncoder().encode('ID3-0123456789'), 'CD1-02.mp3');
  await upload(slug, 'audio', new TextEncoder().encode('ID3-abc'), 'CD1-05.mp3');
  await fetch(api(`/${slug}/ingest`), { method: 'POST' });
  const book = await until(
    () => get(slug),
    (b) => b.ingest.state === 'done',
  );
  trackIds = book.sources.filter((s) => s.kind === 'audio').map((s) => s.id);
}, 120_000);

afterAll(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('book map', () => {
  it('offers the app’s own detection whatever engines are connected', async () => {
    const res = (await (await fetch(`${base}/api/v1/lessons/map-engines`)).json()) as {
      engines: { id: string; ready: boolean }[];
    };
    expect(res.engines.at(-1)).toEqual({ id: 'detect', ready: true });
    expect(res.engines[0]?.id).toBe('claude_code');
  });

  it('detects units, lessons, their pages and the printed track from the page heads', async () => {
    const res = await fetch(api(`/${slug}/map/suggest`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'detect' }),
    });
    expect(res.status).toBe(202);
    const book = await until(
      () => get(slug),
      (b) => b.mapJob === null && b.map !== null,
    );
    const map = book.map as BookMap;
    expect(map).toMatchObject({ status: 'draft', origin: 'detected' });
    expect(map.units.map((u) => u.number)).toEqual([1, 2]);
    const lessons = map.units.flatMap((u) => u.lessons);
    expect(lessons.map((l) => [l.id, l.bookPages])).toEqual([
      ['u1l1', [3, 4]],
      ['u1l2', [5, 6]],
      ['u2l3', [7, 8]],
    ]);
    expect(lessons.map((l) => l.workbookPages)).toEqual([[1], [2], [3]]);
    expect(lessons[0]?.title.target).toBe('Bienvenue !');
    // «(cd1-2)» on lesson 1's page → the file CD1-02.mp3.
    expect(lessons[0]?.tracks).toEqual([trackIds[0]]);
    expect(map.extras[0]).toMatchObject({ kind: 'first_steps', bookPages: [1, 2] });
  });

  it('keeps the owner’s edits, drops pages and tracks that do not exist, and assigns ids', async () => {
    const book = await get(slug);
    const map = book.map as BookMap;
    const edit = {
      pageOffset: { book: 2, workbook: 20 },
      units: map.units.map((u, i) =>
        i === 0
          ? {
              ...u,
              title: { target: 'Rencontres', tr: 'آشنایی‌ها' },
              lessons: [
                ...u.lessons.map((l) => ({ ...l, bookPages: [...l.bookPages, 99], tracks: [...l.tracks, 'nope'] })),
                {
                  number: 4,
                  title: { target: 'Nouvelle', tr: 'تازه' },
                  bookPages: [8],
                  workbookPages: [],
                  tracks: [trackIds[1] as string],
                  goals: [' سلام کنم '],
                },
              ],
            }
          : u,
      ),
      extras: map.extras,
      notes: [],
    };
    const res = await fetch(api(`/${slug}/map`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(edit),
    });
    expect(res.status).toBe(200);
    const saved = ((await res.json()) as { book: LessonBook }).book.map as BookMap;
    const first = saved.units[0];
    expect(first?.title.tr).toBe('آشنایی‌ها');
    expect(first?.lessons[0]?.bookPages).toEqual([3, 4]);
    expect(first?.lessons[0]?.tracks).toEqual([trackIds[0]]);
    expect(first?.lessons[2]).toMatchObject({ id: 'u1l4', goals: ['سلام کنم'], tracks: [trackIds[1]] });
    expect(saved.pageOffset).toEqual({ book: 2, workbook: 20 });
  });

  it('approves the map; a new proposal then needs the owner’s say-so', async () => {
    const res = await fetch(api(`/${slug}/map/approve`), { method: 'POST' });
    expect(((await res.json()) as { book: LessonBook }).book.map?.status).toBe('approved');
    const again = await fetch(api(`/${slug}/map/suggest`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'detect' }),
    });
    expect(again.status).toBe(409);
    const summary = ((await (await fetch(api())).json()) as { books: { slug: string; map: unknown }[] }).books.find(
      (b) => b.slug === slug,
    );
    expect(summary?.map).toEqual({ status: 'approved', lessons: 4 });
  });

  it('serves a CD track whole and in byte ranges, so the player can seek', async () => {
    const whole = await fetch(api(`/${slug}/audio/${trackIds[0]}`));
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('audio/mpeg');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(await whole.text()).toBe('ID3-0123456789');
    const part = await fetch(api(`/${slug}/audio/${trackIds[0]}`), { headers: { Range: 'bytes=4-7' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 4-7/14');
    expect(await part.text()).toBe('0123');
    const past = await fetch(api(`/${slug}/audio/${trackIds[0]}`), { headers: { Range: 'bytes=99-' } });
    expect(past.status).toBe(416);
    expect((await fetch(api(`/${slug}/audio/nope`))).status).toBe(404);
  });

  it('a removed track leaves the lessons that used it', async () => {
    await fetch(api(`/${slug}/sources/${trackIds[1]}`), { method: 'DELETE' });
    const book = await get(slug);
    expect(book.map?.units[0]?.lessons[2]?.tracks).toEqual([]);
  });
});

describe('book map by an engine', () => {
  it('turns the engine’s answer into a draft: PDF pages, known tracks only, goals kept', async () => {
    const answer: LessonMapTaskResult = {
      units: [
        {
          number: 1,
          title: { target: 'Rencontres', tr: 'آشنایی‌ها' },
          lessons: [
            {
              number: 1,
              title: { target: 'Bienvenue !', tr: 'خوش آمدید!' },
              bookPages: [3, 4],
              workbookPages: [1],
              cdTracks: [trackIds[0] as string, 'invented'],
              goals: ['به کسی سلام کنم', 'خودم را معرفی کنم'],
            },
          ],
        },
      ],
      extras: [{ title: { target: 'Alphabet', tr: 'الفبا' }, kind: 'alphabet', bookPages: [8] }],
      pageOffset: { book: 0, workbook: 0 },
      notes: ['صفحهٔ ۲ آغاز واحد است.'],
    };
    const asked: unknown[] = [];
    const service = new LessonMapService({
      library: app.ctx.lessons,
      log: app.log,
      ask: async (engine, input) => {
        asked.push({ engine, input });
        return answer;
      },
    });
    app.ctx.lessons.update(slug, (b) => ({ ...b, map: null }));
    service.suggest(slug, 'claude_code');
    await until(
      async () => service.job(slug),
      (j) => j === null,
    );
    const map = app.ctx.lessons.require(slug).map as BookMap;
    expect(map).toMatchObject({
      origin: 'ai',
      engine: 'claude_code',
      status: 'draft',
      notes: ['صفحهٔ ۲ آغاز واحد است.'],
    });
    expect(map.units[0]?.lessons[0]).toMatchObject({
      id: 'u1l1',
      tracks: [trackIds[0]],
      goals: ['به کسی سلام کنم', 'خودم را معرفی کنم'],
    });
    const input = (asked[0] as { input: { pages: { id: string; text: string }[]; detected: unknown[] } }).input;
    // Front pages carry their whole text; the app's own finds go along as a hint.
    expect(input.pages[0]?.text).toContain('Leçon 2 Qui est-ce ?');
    expect(input.detected.length).toBeGreaterThan(2);
  });
});
