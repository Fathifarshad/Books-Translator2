import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BOOK_SCHEMA_VERSION,
  type LessonBook,
  type LessonBookInput,
  LessonBookInputSchema,
  LessonBookSchema,
  slugify,
  uniqueSlug,
} from '@dozabaneh/lessons';
import { httpError } from '../routes/errors';

/**
 * The textbooks of «درسنامه آموزشی» (ADR-049): one folder per book under `<DATA_DIR>/lessons-library/`, its settings
 * and page list in `book.json` (PRD §8.1). Reads and writes of `book.json` are synchronous and whole-file, so two
 * changes in the same server never interleave; each write goes through a temporary file and a rename.
 */
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FOLDERS = ['source/book', 'source/workbook', 'source/audio', 'pages', 'work', 'lessons', 'audio', 'exports'];

export const newSourceId = () => randomBytes(6).toString('hex');

export class LessonLibrary {
  constructor(readonly root: string) {}

  /** The folder of a book; an id that is not a slug never reaches the disk. */
  dir(slug: string): string {
    if (!SLUG.test(slug)) throw httpError(404, 'BOOK_NOT_FOUND');
    return join(this.root, slug);
  }

  private file(slug: string) {
    return join(this.dir(slug), 'book.json');
  }

  list(): LessonBook[] {
    if (!existsSync(this.root)) return [];
    const books: LessonBook[] = [];
    for (const entry of readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !SLUG.test(entry.name)) continue;
      const book = this.get(entry.name);
      if (book) books.push(book);
    }
    return books.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** The book, or null when there is none (or its `book.json` cannot be read). */
  get(slug: string): LessonBook | null {
    if (!SLUG.test(slug)) return null;
    const path = join(this.root, slug, 'book.json');
    if (!existsSync(path)) return null;
    try {
      return LessonBookSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      return null;
    }
  }

  require(slug: string): LessonBook {
    const book = this.get(slug);
    if (!book) throw httpError(404, 'BOOK_NOT_FOUND');
    return book;
  }

  create(input: LessonBookInput): LessonBook {
    const data = LessonBookInputSchema.parse(input);
    mkdirSync(this.root, { recursive: true });
    const slug = uniqueSlug(slugify(data.title), (s) => existsSync(join(this.root, s)));
    const dir = join(this.root, slug);
    for (const folder of FOLDERS) mkdirSync(join(dir, folder), { recursive: true });
    const now = new Date().toISOString();
    const book: LessonBook = {
      ...data,
      schemaVersion: BOOK_SCHEMA_VERSION,
      slug,
      createdAt: now,
      updatedAt: now,
      sources: [],
      pages: [],
      ingest: { state: 'idle', done: 0, total: 0 },
      map: null,
    };
    this.write(book);
    return book;
  }

  /** Reads the newest copy, applies `change`, validates and writes it back. */
  update(slug: string, change: (book: LessonBook) => LessonBook): LessonBook {
    const next = LessonBookSchema.parse({ ...change(this.require(slug)), updatedAt: new Date().toISOString() });
    this.write(next);
    return next;
  }

  remove(slug: string): void {
    const dir = this.dir(slug);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }

  private write(book: LessonBook) {
    const path = this.file(book.slug);
    const tmp = `${path}.part`;
    writeFileSync(tmp, `${JSON.stringify(book, null, 2)}\n`);
    renameSync(tmp, path);
  }
}
