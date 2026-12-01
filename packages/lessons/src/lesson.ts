import { LessonSectionSchema, LessonTitleSchema, ObjectiveSchema } from '@dozabaneh/shared';
import { z } from 'zod';

/**
 * A built study lesson (`lessons/<id>.json`, ADR-049 phase 3, PRD §8.2): the sections the AI engine wrote, in the
 * teaching order of PEDAGOGY.md §3, with the book pages they come from. `draft` until the owner approves it.
 */
export const LESSON_SCHEMA_VERSION = 1;

export const LessonDocSchema = z.object({
  schemaVersion: z.literal(LESSON_SCHEMA_VERSION),
  id: z.string(),
  unit: z.number().int(),
  lesson: z.number().int(),
  title: LessonTitleSchema,
  unitTitle: LessonTitleSchema,
  status: z.enum(['draft', 'ready']),
  /** Page ids of the lesson (book, then workbook). */
  pages: z.array(z.string()),
  objectives: z.array(ObjectiveSchema),
  sections: z.array(LessonSectionSchema),
  uncertain: z.array(z.string()),
  engine: z.string(),
  builtAt: z.string(),
  updatedAt: z.string(),
});
export type LessonDoc = z.infer<typeof LessonDocSchema>;

/** Where a lesson stands (book home cards, PRD §5.3). */
export const LESSON_STATES = ['none', 'queued', 'building', 'draft', 'ready', 'failed', 'interrupted'] as const;
export type LessonStateName = (typeof LESSON_STATES)[number];

export interface LessonState {
  state: LessonStateName;
  /** While building: step done and steps in all. */
  step?: number;
  total?: number;
  /** The part being written («dialogue», «grammar»…). */
  part?: string;
  error?: string;
  engine?: string;
}

/** The order sections are shown in (PEDAGOGY.md §3): warm-up, situation, listening, discovery, practice, summary. */
export const SECTION_ORDER = [
  'recall',
  'intro',
  'dialogue',
  'expressions',
  'grammar',
  'vocab',
  'pronunciation',
  'exercise',
  'summary',
] as const;

/** A book-wide word list entry (`glossary.json`, PRD §8.3): the dictionary and the word popover read it. */
export const GlossaryEntrySchema = z.object({
  term: z.string(),
  lemma: z.string(),
  ipa: z.string(),
  pron: z.string(),
  tr: z.string(),
  tr2: z.string().optional(),
  pos: z.string().optional(),
  gender: z.string().optional(),
  note: z.string().optional(),
  firstLesson: z.string(),
  lessons: z.array(z.string()),
});
export type GlossaryEntry = z.infer<typeof GlossaryEntrySchema>;
