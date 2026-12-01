import { isKnownLanguage } from '@dozabaneh/text';
import { z } from 'zod';
import { isLessonLanguage, LEVELS } from './languages';
import { type BookMap, BookMapSchema } from './map';

/**
 * A textbook project (`data/lessons-library/<slug>/book.json`, PRD §8.1). The folder is the source of truth: the
 * book's settings, the files it was made from (copies of the owner's uploads, never the originals), and the page
 * pictures drawn from them. The book map (phase 2) and the lessons (phase 3) are added to the same folder.
 */
export const BOOK_SCHEMA_VERSION = 1;

export const SOURCE_KINDS = ['book', 'workbook', 'audio'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SourceKindSchema = z.enum(SOURCE_KINDS);

export const SOURCE_FORMATS = ['pdf', 'image', 'audio'] as const;
export type SourceFormat = (typeof SOURCE_FORMATS)[number];

/** Pages of these kinds become pictures; the prefix names the page files (`book-038`, `wb-023`). */
export const PAGE_PREFIX = { book: 'book', workbook: 'wb' } as const satisfies Partial<Record<SourceKind, string>>;
export type PagedKind = keyof typeof PAGE_PREFIX;
export const isPagedKind = (kind: SourceKind): kind is PagedKind => kind in PAGE_PREFIX;

export const SourceFileSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{6,32}$/),
  kind: SourceKindSchema,
  format: z.enum(SOURCE_FORMATS),
  /** The name the owner's file had (shown, never used as a path). */
  name: z.string().min(1).max(260),
  /** Path inside the book folder, e.g. `source/book/3f2a9c-taxi1.pdf`. */
  file: z.string().regex(/^source\/(book|workbook|audio)\/[A-Za-z0-9._-]+$/),
  size: z.number().int().nonnegative(),
  addedAt: z.string(),
});
export type SourceFile = z.infer<typeof SourceFileSchema>;

export const PageEntrySchema = z.object({
  /** `book-038`, `wb-023`. */
  id: z.string().regex(/^(book|wb)-\d{3,}$/),
  kind: z.enum(['book', 'workbook']),
  /** 1-based number within its kind (the PDF page number; the printed number comes with the book map). */
  n: z.number().int().positive(),
  sourceId: z.string(),
  /** 0-based page in the source PDF (0 for a photo). */
  index: z.number().int().nonnegative(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  hasText: z.boolean(),
  /** The page's text was read with OCR (a scan or a photo). */
  ocr: z.literal(true).optional(),
  failed: z.literal(true).optional(),
});
export type PageEntry = z.infer<typeof PageEntrySchema>;

export const INGEST_STATES = ['idle', 'running', 'done', 'failed', 'canceled', 'interrupted'] as const;
export type IngestState = (typeof INGEST_STATES)[number];

export const IngestSchema = z.object({
  state: z.enum(INGEST_STATES),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** Machine-readable reason of a failure (shown through i18n). */
  error: z.string().optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
});
export type Ingest = z.infer<typeof IngestSchema>;

const lessonLanguage = z.string().refine(isLessonLanguage, 'unknown lesson language');
const explanationLanguage = z.string().refine(isKnownLanguage, 'unknown explanation language');

const secondLanguage = z
  .string()
  .refine((c) => isLessonLanguage(c) || isKnownLanguage(c), 'unknown language')
  .nullable();
const fields = {
  title: z.string().trim().min(1).max(120),
  /** Short badge such as «TAXI 1». */
  badge: z.string().trim().min(1).max(16),
  targetLang: lessonLanguage,
  level: z.enum(LEVELS),
  /** Language of the explanations (default Persian). */
  explainLang: explanationLanguage,
  /** Second translation under each sentence (default English; null = off). */
  secondLang: secondLanguage,
};

/** What the owner fills in when adding a book (PRD §5.1). */
export const LessonBookInputSchema = z.object({
  ...fields,
  explainLang: fields.explainLang.default('fa'),
  secondLang: fields.secondLang.default('en'),
});
export type LessonBookInput = z.input<typeof LessonBookInputSchema>;

/** A change of settings: only what is sent changes (no defaults here, or an absent field would be reset). */
export const LessonBookUpdateSchema = z.object(fields).partial();
export type LessonBookUpdate = z.input<typeof LessonBookUpdateSchema>;

export const LessonBookSchema = LessonBookInputSchema.extend({
  schemaVersion: z.literal(BOOK_SCHEMA_VERSION),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  createdAt: z.string(),
  updatedAt: z.string(),
  sources: z.array(SourceFileSchema),
  pages: z.array(PageEntrySchema),
  ingest: IngestSchema,
  /** The book map (phase 2): null until proposed. */
  map: BookMapSchema.nullable().default(null),
});
export type LessonBook = z.infer<typeof LessonBookSchema>;

/** One row of «کتابخانهٔ من». */
export interface LessonBookSummary {
  slug: string;
  title: string;
  badge: string;
  targetLang: string;
  level: string;
  pages: { book: number; workbook: number };
  audioFiles: number;
  ingest: Ingest;
  /** Lessons in the map and whether the owner approved it (null: no map yet). */
  map: { status: BookMap['status']; lessons: number } | null;
  /** First page's thumbnail, when it has one. */
  cover: string | null;
  updatedAt: string;
}

export function summarize(book: LessonBook): LessonBookSummary {
  const first = book.pages.find((p) => p.kind === 'book' && !p.failed) ?? book.pages.find((p) => !p.failed);
  return {
    slug: book.slug,
    title: book.title,
    badge: book.badge,
    targetLang: book.targetLang,
    level: book.level,
    pages: {
      book: book.pages.filter((p) => p.kind === 'book').length,
      workbook: book.pages.filter((p) => p.kind === 'workbook').length,
    },
    audioFiles: book.sources.filter((s) => s.kind === 'audio').length,
    ingest: book.ingest,
    map: book.map
      ? { status: book.map.status, lessons: book.map.units.reduce((n, u) => n + u.lessons.length, 0) }
      : null,
    cover: first ? first.id : null,
    updatedAt: book.updatedAt,
  };
}

/** True when the book's pages must be drawn (again): a paged source without pages, or a run that did not finish. */
export function needsIngest(book: LessonBook): boolean {
  if (book.ingest.state === 'running') return false;
  const paged = book.sources.filter((s) => isPagedKind(s.kind));
  if (!paged.length) return false;
  if (book.ingest.state !== 'done') return true;
  return paged.some((s) => !book.pages.some((p) => p.sourceId === s.id));
}
