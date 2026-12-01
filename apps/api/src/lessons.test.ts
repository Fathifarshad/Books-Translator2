import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LessonBook, LessonBookSummary } from '@dozabaneh/lessons';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { readConfig } from './config';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/pdf/', import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), 'dozabaneh-lessons-'));
const config = readConfig({
  LOG_LEVEL: 'silent',
  WEB_ORIGIN: 'http://localhost:5173',
  DATA_DIR: dataDir,
  MAX_UPLOAD_MB: '1',
});
const app = await buildApp(config, { startRunner: false });
let base = '';

beforeAll(async () => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  base = typeof address === 'object' && address ? `http://127.0.0.1:${address.port}/api/v1/lessons/books` : '';
});

afterAll(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function createBook(title = 'Taxi 1'): Promise<LessonBook> {
  const res = await fetch(base, json({ title, badge: 'TAXI 1', targetLang: 'fr', level: 'A1' }));
  expect(res.status).toBe(201);
  return ((await res.json()) as { book: LessonBook }).book;
}

async function upload(slug: string, kind: string, bytes: Uint8Array, name: string): Promise<Response> {
  const form = new FormData();
  form.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>]), name);
  return fetch(`${base}/${slug}/sources/${kind}`, { method: 'POST', body: form });
}

const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));

async function waitForPages(slug: string): Promise<LessonBook> {
  for (let i = 0; i < 300; i++) {
    const { book } = (await (await fetch(`${base}/${slug}`)).json()) as { book: LessonBook };
    if (book.ingest.state !== 'running') return book;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('pages were not drawn in time');
}

describe('lesson books', () => {
  it('creates a book folder with its settings and defaults', async () => {
    const book = await createBook();
    expect(book).toMatchObject({ slug: 'taxi-1', explainLang: 'fa', secondLang: 'en', sources: [], pages: [] });
    expect(existsSync(join(dataDir, 'lessons-library', 'taxi-1', 'book.json'))).toBe(true);
    expect(existsSync(join(dataDir, 'lessons-library', 'taxi-1', 'source', 'book'))).toBe(true);
    // A second book with the same title gets its own folder.
    expect((await createBook()).slug).toBe('taxi-1-2');
  });

  it('refuses settings it does not know', async () => {
    const res = await fetch(base, json({ title: 'x', badge: 'x', targetLang: 'xx', level: 'A1' }));
    expect(res.status).toBe(400);
  });

  it('changes only the settings that are sent', async () => {
    const res = await fetch(`${base}/taxi-1-2`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 'A2' }),
    });
    const { book } = (await res.json()) as { book: LessonBook };
    expect(book).toMatchObject({ level: 'A2', explainLang: 'fa', secondLang: 'en' });
  });

  it('takes PDFs and pictures for pages and sound for the CD, judged by content', async () => {
    let res = await upload('taxi-1', 'book', fixture('outline-book.pdf'), 'Taxi 1 Livre.pdf');
    expect(res.status).toBe(201);
    res = await upload('taxi-1', 'workbook', fixture('scanned.pdf'), 'Cahier.pdf');
    expect(res.status).toBe(201);
    res = await upload('taxi-1', 'audio', new TextEncoder().encode('ID3 not really sound'), 'CD1-54.mp3');
    expect(res.status).toBe(201);
    res = await upload('taxi-1', 'book', new TextEncoder().encode('<html>'), 'fake.pdf');
    expect(res.status).toBe(415);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NOT_PAGES');
    res = await upload('taxi-1', 'audio', fixture('scanned.pdf'), 'scan.pdf');
    expect(res.status).toBe(415);
    res = await upload('taxi-1', 'bogus', fixture('scanned.pdf'), 'a.pdf');
    expect(res.status).toBe(400);
    const { book } = (await (await fetch(`${base}/taxi-1`)).json()) as { book: LessonBook };
    expect(book.sources.map((s) => `${s.kind}:${s.format}`)).toEqual(['book:pdf', 'workbook:pdf', 'audio:audio']);
    expect(book.sources[0]?.file).toMatch(/^source\/book\/[a-f0-9]{12}-taxi-1-livre\.pdf$/);
    expect(book.sources[0]?.name).toBe('Taxi 1 Livre.pdf');
  });

  it('draws every page as a picture and a thumbnail, and serves them', async () => {
    const res = await fetch(`${base}/taxi-1/ingest`, { method: 'POST' });
    expect(res.status).toBe(202);
    const book = await waitForPages('taxi-1');
    expect(book.ingest.state).toBe('done');
    expect(book.ingest.done).toBe(book.ingest.total);
    const ids = book.pages.map((p) => p.id);
    expect(ids[0]).toBe('book-001');
    expect(ids.some((id) => id.startsWith('wb-'))).toBe(true);
    expect(book.pages.find((p) => p.kind === 'book')?.hasText).toBe(true);
    // The scanned workbook is read with French OCR (its data is installed).
    expect(book.pages.find((p) => p.kind === 'workbook')).toMatchObject({ ocr: true });
    expect((book as LessonBook & { ocrAvailable: boolean }).ocrAvailable).toBe(true);

    const picture = await fetch(`${base}/taxi-1/pages/book-001.webp`);
    expect(picture.status).toBe(200);
    expect(picture.headers.get('content-type')).toBe('image/webp');
    expect((await fetch(`${base}/taxi-1/pages/thumbs/book-001.webp`)).status).toBe(200);
    const text = (await (await fetch(`${base}/taxi-1/pages/text/book-001.json`)).json()) as { lines: unknown[] };
    expect(Array.isArray(text.lines)).toBe(true);

    const list = (await (await fetch(base)).json()) as { books: LessonBookSummary[] };
    const row = list.books.find((b) => b.slug === 'taxi-1');
    expect(row).toMatchObject({ cover: 'book-001', audioFiles: 1 });
    expect(row?.pages.workbook).toBeGreaterThan(0);
  });

  it('never serves files outside the pages folder', async () => {
    for (const path of ['pages/../book.json', 'pages/%2e%2e/book.json', 'pages/book-001.png', 'pages/text/x.json']) {
      expect((await fetch(`${base}/taxi-1/${path}`)).status).toBe(404);
    }
    expect((await fetch(`${base}/..%2Fetc/pages/book-001.webp`)).status).toBe(404);
  });

  it("removing a file of a kind removes that kind's pages, so they are drawn again", async () => {
    const before = (await (await fetch(`${base}/taxi-1`)).json()) as { book: LessonBook };
    const workbook = before.book.sources.find((s) => s.kind === 'workbook');
    const res = await fetch(`${base}/taxi-1/sources/${workbook?.id}`, { method: 'DELETE' });
    const { book } = (await res.json()) as { book: LessonBook };
    expect(book.pages.some((p) => p.kind === 'workbook')).toBe(false);
    expect(book.pages.some((p) => p.kind === 'book')).toBe(true);
    expect(book.ingest.state).toBe('idle');
    expect(existsSync(join(dataDir, 'lessons-library', 'taxi-1', 'pages', 'wb-001.webp'))).toBe(false);
  });

  it('a run that is stopped keeps what it drew and continues later', async () => {
    const book = await createBook('Stopped');
    await upload(book.slug, 'book', fixture('outline-book.pdf'), 'a.pdf');
    await fetch(`${base}/${book.slug}/ingest`, { method: 'POST' });
    await fetch(`${base}/${book.slug}/ingest/cancel`, { method: 'POST' });
    const stopped = await waitForPages(book.slug);
    expect(['canceled', 'done']).toContain(stopped.ingest.state);
    await fetch(`${base}/${book.slug}/ingest`, { method: 'POST' });
    const done = await waitForPages(book.slug);
    expect(done.ingest.state).toBe('done');
    expect(done.pages.length).toBe(done.ingest.total);
  });

  it('a run cut short by a closed server is marked interrupted at the next start', () => {
    const { lessons, lessonIngest } = app.ctx;
    lessons.update('taxi-1-2', (b) => ({ ...b, ingest: { state: 'running', done: 3, total: 9 } }));
    lessonIngest.recover();
    expect(lessons.require('taxi-1-2').ingest.state).toBe('interrupted');
  });

  it('deletes the book folder', async () => {
    const res = await fetch(`${base}/taxi-1-2`, { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(existsSync(join(dataDir, 'lessons-library', 'taxi-1-2'))).toBe(false);
    expect((await fetch(`${base}/taxi-1-2`)).status).toBe(404);
  });
});
