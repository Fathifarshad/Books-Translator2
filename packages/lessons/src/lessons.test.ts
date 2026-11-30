import { describe, expect, it } from 'vitest';
import {
  cdTrackOf,
  detectFormat,
  isLessonLanguage,
  type LessonBook,
  LessonBookInputSchema,
  LessonBookSchema,
  naturalCompare,
  needsIngest,
  slugify,
  storedFileName,
  summarize,
  uniqueSlug,
} from './index';

const enc = (s: string) => new TextEncoder().encode(s);

function book(over: Partial<LessonBook> = {}): LessonBook {
  return LessonBookSchema.parse({
    schemaVersion: 1,
    slug: 'taxi-1',
    title: 'Taxi 1',
    badge: 'TAXI 1',
    targetLang: 'fr',
    level: 'A1',
    explainLang: 'fa',
    secondLang: 'en',
    createdAt: '2026-11-30T00:00:00Z',
    updatedAt: '2026-11-30T00:00:00Z',
    sources: [],
    pages: [],
    ingest: { state: 'idle', done: 0, total: 0 },
    ...over,
  });
}

const source = (id: string, kind: 'book' | 'workbook' | 'audio') => ({
  id,
  kind,
  format: kind === 'audio' ? ('audio' as const) : ('pdf' as const),
  name: `${id}.pdf`,
  file: `source/${kind}/${id}-x.pdf`,
  size: 10,
  addedAt: '2026-11-30T00:00:00Z',
});

describe('book input', () => {
  it('fills the defaults: Persian explanations, English as the second translation', () => {
    const input = LessonBookInputSchema.parse({ title: ' Taxi 1 ', badge: 'TAXI 1', targetLang: 'fr', level: 'A1' });
    expect(input).toMatchObject({ title: 'Taxi 1', explainLang: 'fa', secondLang: 'en' });
  });

  it('refuses a language no textbook can teach and an unknown level', () => {
    expect(LessonBookInputSchema.safeParse({ title: 'x', badge: 'x', targetLang: 'xx', level: 'A1' }).success).toBe(
      false,
    );
    expect(LessonBookInputSchema.safeParse({ title: 'x', badge: 'x', targetLang: 'fr', level: 'D1' }).success).toBe(
      false,
    );
  });

  it('the second translation can be switched off', () => {
    const input = LessonBookInputSchema.parse({
      title: 'x',
      badge: 'x',
      targetLang: 'de',
      level: 'B1',
      secondLang: null,
    });
    expect(input.secondLang).toBeNull();
  });

  it('knows French, English and German', () => {
    for (const code of ['fr', 'en', 'de']) expect(isLessonLanguage(code)).toBe(true);
    expect(isLessonLanguage('fa')).toBe(false);
  });
});

describe('file rules', () => {
  it('folder names are plain ASCII and unique', () => {
    expect(slugify('Taxi 1 — Méthode de français')).toBe('taxi-1-methode-de-francais');
    expect(slugify('کتاب فرانسه')).toBe('book');
    expect(uniqueSlug('taxi-1', (s) => s === 'taxi-1' || s === 'taxi-1-2')).toBe('taxi-1-3');
  });

  it('stored names never carry folders and keep the extension', () => {
    expect(storedFileName('a1b2c3', '..\\..\\Windows\\Taxi 1 Livre.PDF')).toBe('a1b2c3-taxi-1-livre.pdf');
    expect(storedFileName('a1b2c3', 'CD1 piste 54.mp3')).toBe('a1b2c3-cd1-piste-54.mp3');
    expect(storedFileName('a1b2c3', 'نام فارسی.png')).toBe('a1b2c3-book.png');
  });

  it('pages and tracks sort as people count', () => {
    expect(['p10.jpg', 'p2.jpg', 'p1.jpg'].sort(naturalCompare)).toEqual(['p1.jpg', 'p2.jpg', 'p10.jpg']);
  });

  it('formats come from the bytes for pages and from the extension for sound', () => {
    expect(detectFormat('book', 'a.pdf', enc('%PDF-1.7'))).toBe('pdf');
    expect(detectFormat('book', 'a.pdf', enc('<html>'))).toBeNull();
    expect(detectFormat('workbook', 'a.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image');
    expect(detectFormat('audio', 'CD1-54.mp3', enc('ID3'))).toBe('audio');
    expect(detectFormat('audio', 'notes.pdf', enc('%PDF-1.7'))).toBeNull();
  });

  it('reads CD track references in their usual spellings', () => {
    expect(cdTrackOf('cd1-54')).toBe('cd1-54');
    expect(cdTrackOf('CD 1 – 54')).toBe('cd1-54');
    expect(cdTrackOf('Taxi1_CD2_07.mp3')).toBe('cd2-7');
    expect(cdTrackOf('track 5')).toBeNull();
  });
});

describe('book state', () => {
  it('summarises page counts, sound files and the cover page', () => {
    const b = book({
      sources: [source('s1aaaa', 'book'), source('s2aaaa', 'audio')],
      pages: [
        { id: 'book-001', kind: 'book', n: 1, sourceId: 's1aaaa', index: 0, width: 10, height: 14, hasText: true },
        { id: 'book-002', kind: 'book', n: 2, sourceId: 's1aaaa', index: 1, width: 10, height: 14, hasText: true },
      ],
    });
    expect(summarize(b)).toMatchObject({ pages: { book: 2, workbook: 0 }, audioFiles: 1, cover: 'book-001' });
  });

  it('needs drawing when a paged source has no pages yet or a run did not finish', () => {
    expect(needsIngest(book())).toBe(false);
    expect(needsIngest(book({ sources: [source('s2aaaa', 'audio')] }))).toBe(false);
    const withBook = book({ sources: [source('s1aaaa', 'book')] });
    expect(needsIngest(withBook)).toBe(true);
    expect(needsIngest({ ...withBook, ingest: { state: 'running', done: 0, total: 1 } })).toBe(false);
    const drawn = {
      ...withBook,
      ingest: { state: 'done' as const, done: 1, total: 1 },
      pages: [
        {
          id: 'book-001',
          kind: 'book' as const,
          n: 1,
          sourceId: 's1aaaa',
          index: 0,
          width: 1,
          height: 1,
          hasText: false,
        },
      ],
    };
    expect(needsIngest(drawn)).toBe(false);
    expect(needsIngest({ ...drawn, sources: [...drawn.sources, source('s3aaaa', 'workbook')] })).toBe(true);
  });
});

describe('settings change', () => {
  it('leaves out what was not sent (no defaults)', async () => {
    const { LessonBookUpdateSchema } = await import('./index');
    expect(LessonBookUpdateSchema.parse({ level: 'A2' })).toEqual({ level: 'A2' });
  });
});
