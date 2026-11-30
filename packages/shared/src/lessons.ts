import { z } from 'zod';

/**
 * The `lesson_map` task (ADR-049, phase 2): from a textbook's pages (the table of contents in full, the head of every
 * other page) and its CD tracks, propose units, lessons, their pages in the student book and the workbook, the tracks
 * each lesson uses, and the lesson's communicative goals («می‌توانم…», PEDAGOGY.md §6).
 *
 * Pages are named by their PDF number `n` (the ids in `pages[].id`); the printed number may differ by an offset,
 * which the answer reports.
 */
export const MAP_EXTRA_KINDS = [
  'first_steps',
  'alphabet',
  'numbers',
  'appendix',
  'grammar_ref',
  'transcripts',
  'other',
] as const;

const TitleSchema = z.object({
  /** In the book's language, exactly as printed. */
  target: z.string().max(200),
  /** In the explanation language, short and natural. */
  tr: z.string().max(200),
});

export const LessonMapTaskInputSchema = z.object({
  book: z.object({
    title: z.string(),
    /** The language the textbook teaches (BCP-47 code). */
    targetLang: z.string(),
    level: z.string(),
    /** The language of `tr` titles and goals. */
    explainLang: z.string(),
  }),
  pages: z
    .array(
      z.object({
        id: z.string(),
        kind: z.enum(['book', 'workbook']),
        n: z.number().int().positive(),
        /** The whole text of a contents page; the first lines of any other page. Empty for a scanned page. */
        text: z.string(),
      }),
    )
    .min(1),
  tracks: z.array(z.object({ id: z.string(), name: z.string(), ref: z.string().nullable() })),
  /** Lesson starts the app found by itself in the page heads (a hint, may be incomplete). */
  detected: z.array(
    z.object({
      kind: z.enum(['book', 'workbook']),
      n: z.number().int(),
      lesson: z.number().int(),
      unit: z.number().int().nullable(),
    }),
  ),
});
export type LessonMapTaskInput = z.infer<typeof LessonMapTaskInputSchema>;

export const LessonMapTaskResultSchema = z.object({
  units: z.array(
    z.object({
      number: z.number().int().min(0),
      title: TitleSchema,
      lessons: z.array(
        z.object({
          number: z.number().int().min(0),
          title: TitleSchema,
          /** PDF page numbers (`n`) in the student book. */
          bookPages: z.array(z.number().int().positive()),
          workbookPages: z.array(z.number().int().positive()),
          /** Ids from `input.tracks`. */
          cdTracks: z.array(z.string()),
          /** 2–5 «I can…» statements in the explanation language. */
          goals: z.array(z.string().max(200)),
        }),
      ),
    }),
  ),
  extras: z.array(
    z.object({ title: TitleSchema, kind: z.enum(MAP_EXTRA_KINDS), bookPages: z.array(z.number().int().positive()) }),
  ),
  /** printed page number − PDF page number. */
  pageOffset: z.object({ book: z.number().int(), workbook: z.number().int() }),
  /** Doubts worth the owner's attention, in the explanation language. */
  notes: z.array(z.string().max(400)),
});
export type LessonMapTaskResult = z.infer<typeof LessonMapTaskResultSchema>;
