import { z } from 'zod';

/**
 * The content of a study lesson (ADR-049, phase 3; PRD §8.2, PEDAGOGY.md §3). Language-neutral keys (golden rule 2):
 * `text` is in the language the book teaches, `tr` in the explanation language, `tr2` the optional second
 * translation, `pron` the reading of `text` written in the explanation language's script, `ipa` the IPA without
 * brackets. Bodies are Markdown in the explanation language.
 *
 * These schemas are both the AI tasks' answers (`lesson_build`) and, assembled, the stored lesson file.
 */

const md = z.string().max(6000);
const short = z.string().max(400);

export const LessonTitleSchema = z.object({ tr: z.string().max(200), target: z.string().max(200) });

/** A sentence or phrase of the book's language with everything a learner needs to say and understand it. */
export const SpokenSchema = z.object({
  text: z.string().min(1).max(600),
  ipa: z.string().max(800),
  pron: z.string().max(800),
  tr: z.string().max(800),
  tr2: z.string().max(800).optional(),
});
export type Spoken = z.infer<typeof SpokenSchema>;

export const DialogueLineSchema = SpokenSchema.extend({
  speaker: LessonTitleSchema.optional(),
  /** The teacher's note under the line (1–3 sentences). */
  note: md.optional(),
});

export const VocabItemSchema = z.object({
  /** With its article for nouns («l'hôtel», «la chambre»). */
  term: z.string().min(1).max(200),
  lemma: z.string().max(120).optional(),
  gender: z.enum(['m', 'f', 'n', 'mf']).optional(),
  pos: z.string().max(40).optional(),
  ipa: z.string().max(300),
  pron: z.string().max(300),
  tr: z.string().max(300),
  tr2: z.string().max(300).optional(),
  note: short.optional(),
});
export type VocabItem = z.infer<typeof VocabItemSchema>;

export const EXERCISE_KINDS = [
  'mcq',
  'fill_blank',
  'match',
  'true_false',
  'dictation',
  'translate',
  'free_production',
] as const;
export type ExerciseKind = (typeof EXERCISE_KINDS)[number];

export const ExerciseItemSchema = z.object({
  /** The question, sentence with a gap («___»), sentence to translate, or one guided step. */
  prompt: z.string().min(1).max(800),
  /** The second-language line under the prompt (translate tasks). */
  prompt2: z.string().max(800).optional(),
  options: z.array(z.string().max(300)).optional(),
  /** mcq/true_false: index of the right option; fill_blank/dictation/translate: the reference answer; null = unknown. */
  answer: z.union([z.number().int(), z.string().max(800), z.null()]),
  /** Other accepted answers. */
  accept: z.array(z.string().max(800)).optional(),
  /** match: the right-hand column (shuffled for the learner); `answer` is then the index into it. */
  explain: short.optional(),
  /** A dictation line's audio: what the voice says (text) — the sentence itself. */
  say: z.string().max(600).optional(),
});

export const LessonSectionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('recall'),
    title: LessonTitleSchema,
    items: z.array(z.object({ prompt: short, answer: z.string().max(400), answerTr: z.string().max(400).optional() })),
  }),
  z.object({ type: z.literal('intro'), title: LessonTitleSchema, body: md }),
  z.object({
    type: z.literal('dialogue'),
    title: LessonTitleSchema,
    /** Page id where the dialogue is printed (`book-038`). */
    bookRef: z.string().optional(),
    /** Printed CD reference («cd1-53»). */
    cdTrack: z.string().optional(),
    /** Listening first (PEDAGOGY §2-1): one global question asked before the text is shown. */
    gist: z.object({ question: short, answer: short }).optional(),
    lines: z.array(DialogueLineSchema).min(1),
  }),
  z.object({
    type: z.literal('expressions'),
    title: LessonTitleSchema,
    groups: z.array(
      z.object({ title: LessonTitleSchema, items: z.array(SpokenSchema.extend({ note: short.optional() })).min(1) }),
    ),
  }),
  z.object({
    type: z.literal('grammar'),
    title: LessonTitleSchema,
    bookRef: z.string().optional(),
    /** Noticing (PEDAGOGY §2-4): examples from the dialogue and a question, before the rule. */
    discover: z.object({ examples: z.array(z.string().max(300)), question: short, answer: short }).optional(),
    body: md,
    table: z.object({ columns: z.array(z.string().max(80)), rows: z.array(z.array(z.string().max(300))) }).optional(),
    notes: z.array(short),
    warnings: z.array(z.object({ wrong: z.string().max(200), right: z.string().max(200), why: short })),
    examples: z.array(SpokenSchema),
  }),
  z.object({
    type: z.literal('vocab'),
    title: LessonTitleSchema,
    groups: z.array(z.object({ title: LessonTitleSchema, items: z.array(VocabItemSchema).min(1) })),
  }),
  z.object({
    type: z.literal('pronunciation'),
    title: LessonTitleSchema,
    bookRef: z.string().optional(),
    cdTrack: z.string().optional(),
    body: md,
    items: z.array(SpokenSchema.partial({ ipa: true, pron: true, tr: true })),
  }),
  z.object({
    type: z.literal('exercise'),
    id: z.string().max(40),
    kind: z.enum(EXERCISE_KINDS),
    source: z.enum(['book', 'extra']),
    /** «تمرین ۲ بند ۱». */
    label: z.string().max(120),
    bookRef: z.string().optional(),
    cdTrack: z.string().optional(),
    instruction: z.object({ tr: short, target: z.string().max(400).optional() }),
    hint: short.optional(),
    /** match: the right-hand column. */
    pairs: z.array(z.string().max(300)).optional(),
    items: z.array(ExerciseItemSchema).min(1),
  }),
  z.object({
    type: z.literal('summary'),
    bullets: z.array(z.object({ label: z.string().max(200), text: z.string().max(600) })).min(1),
    closing: md,
    /** «می‌توانم…» self-check (PEDAGOGY §6). */
    canDo: z.array(short),
  }),
]);
export type LessonSection = z.infer<typeof LessonSectionSchema>;
export type LessonSectionType = LessonSection['type'];

export const ObjectiveSchema = z.object({ text: short, example: z.string().max(300) });

// ── The `lesson_extract` task: what is printed on the lesson's pages, untouched ──────────────────────────────────

export const LessonExtractInputSchema = z.object({
  book: z.object({ title: z.string(), targetLang: z.string(), level: z.string(), explainLang: z.string() }),
  lesson: z.object({ number: z.number().int(), title: LessonTitleSchema }),
  pages: z
    .array(
      z.object({ id: z.string(), kind: z.enum(['book', 'workbook']), printed: z.number().int(), text: z.string() }),
    )
    .min(1),
  tracks: z.array(z.object({ id: z.string(), name: z.string(), ref: z.string().nullable() })),
});
export type LessonExtractInput = z.infer<typeof LessonExtractInputSchema>;

export const LessonRawSchema = z.object({
  title: z.string().max(200),
  dialogues: z.array(
    z.object({
      id: z.string().max(40),
      page: z.string(),
      cdTrack: z.string().nullable(),
      lines: z.array(z.object({ speaker: z.string().max(120).nullable(), text: z.string().min(1).max(600) })),
    }),
  ),
  grammarBoxes: z.array(z.object({ page: z.string(), title: z.string().max(200), content: z.string().max(4000) })),
  vocabulary: z.array(z.string().max(200)),
  savoirDire: z.array(z.object({ function: z.string().max(200), examples: z.array(z.string().max(400)) })),
  pronunciation: z
    .object({ title: z.string().max(200), items: z.array(z.string().max(400)), cdTrack: z.string().nullable() })
    .nullable(),
  exercises: z.array(
    z.object({
      number: z.string().max(20),
      page: z.string(),
      source: z.enum(['book', 'workbook']),
      title: z.string().max(200),
      instruction: z.string().max(1000),
      cdTrack: z.string().nullable(),
      items: z.array(z.string().max(600)),
      options: z.array(z.string().max(300)).nullable(),
    }),
  ),
  images: z.array(z.object({ page: z.string(), description: z.string().max(400) })),
  uncertain: z.array(z.string().max(400)),
});
export type LessonRaw = z.infer<typeof LessonRawSchema>;

// ── The `lesson_build` task: one part of the lesson at a time ─────────────────────────────────────────────────

/** The parts a lesson is built in, in order; each asks for these section types (PRD §6.2 + PEDAGOGY §3). */
export const LESSON_PARTS = {
  frame: ['recall', 'intro'],
  dialogue: ['dialogue'],
  words: ['expressions', 'vocab'],
  grammar: ['grammar'],
  pronunciation: ['pronunciation'],
  book_exercises: ['exercise'],
  extra_exercises: ['exercise'],
  summary: ['summary'],
} as const satisfies Record<string, readonly LessonSectionType[]>;
export type LessonPart = keyof typeof LESSON_PARTS;
export const LESSON_PART_NAMES = Object.keys(LESSON_PARTS) as LessonPart[];

export const LessonBuildInputSchema = z.object({
  book: z.object({
    title: z.string(),
    targetLang: z.string(),
    level: z.string(),
    explainLang: z.string(),
    /** The second translation's language, or null when there is none. */
    secondLang: z.string().nullable(),
  }),
  lesson: z.object({ number: z.number().int(), title: LessonTitleSchema, goals: z.array(z.string()) }),
  part: z.enum(LESSON_PART_NAMES as [LessonPart, ...LessonPart[]]),
  /** The section types this part must return. */
  sectionTypes: z.array(z.string()),
  raw: LessonRawSchema,
  /** Short summaries of earlier lessons, newest last («از درس ۹ یادتان هست…»). */
  previous: z.array(z.object({ lesson: z.number().int(), summary: z.string() })),
  /** Words already taught in earlier lessons. */
  known: z.array(z.string()),
  /** The transliteration table for `pron` (fixed for the whole book). */
  transliteration: z.string(),
  /** What the dialogue part produced, for parts that refer to it (grammar «discover», exercises, summary). */
  context: z.string(),
});
export type LessonBuildInput = z.infer<typeof LessonBuildInputSchema>;

export const LessonBuildResultSchema = z.object({
  /** Only in the `frame` part: 6–10 objectives with a short example. */
  objectives: z.array(ObjectiveSchema).optional(),
  sections: z.array(LessonSectionSchema),
  uncertain: z.array(z.string().max(400)),
});
export type LessonBuildResult = z.infer<typeof LessonBuildResultSchema>;
