import { z } from 'zod';
import { cdTrackOf, extensionOf, naturalCompare } from './files';

/**
 * The map of a textbook (ADR-049, phase 2, PRD §5.2): units → lessons → their pages in the student book and the
 * workbook, the CD tracks they use and their communicative goals; plus the pages outside the lessons. Proposed by the
 * AI engine or by the app's own detection, edited and approved by the owner — nothing is built before approval.
 *
 * Pages are PDF numbers (`n` of `book-038`); the printed number is `n + pageOffset`.
 */
export const EXTRA_KINDS = [
  'first_steps',
  'alphabet',
  'numbers',
  'appendix',
  'grammar_ref',
  'transcripts',
  'other',
] as const;

const page = z.number().int().positive();
export const MapTitleSchema = z.object({ target: z.string().max(200), tr: z.string().max(200) });
export type MapTitle = z.infer<typeof MapTitleSchema>;

export const MapLessonSchema = z.object({
  /** `u3l11`; stable once approved (lesson files are named after it). */
  id: z.string().regex(/^[a-z0-9-]{1,32}$/),
  number: z.number().int().min(0),
  title: MapTitleSchema,
  bookPages: z.array(page),
  workbookPages: z.array(page),
  /** Ids of the book's audio sources. */
  tracks: z.array(z.string()),
  /** «می‌توانم…» statements (PEDAGOGY.md §6). */
  goals: z.array(z.string().max(200)),
});
export type MapLesson = z.infer<typeof MapLessonSchema>;

export const MapUnitSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,32}$/),
  number: z.number().int().min(0),
  title: MapTitleSchema,
  lessons: z.array(MapLessonSchema),
});
export type MapUnit = z.infer<typeof MapUnitSchema>;

export const MapExtraSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,32}$/),
  title: MapTitleSchema,
  kind: z.enum(EXTRA_KINDS),
  bookPages: z.array(page),
});
export type MapExtra = z.infer<typeof MapExtraSchema>;

export const BookMapSchema = z.object({
  status: z.enum(['draft', 'approved']),
  /** Who proposed it: the AI engine, the app's detection, or the owner from scratch. */
  origin: z.enum(['ai', 'detected', 'manual']),
  engine: z.string().optional(),
  pageOffset: z.object({ book: z.number().int(), workbook: z.number().int() }),
  units: z.array(MapUnitSchema),
  extras: z.array(MapExtraSchema),
  notes: z.array(z.string().max(400)),
  updatedAt: z.string(),
  approvedAt: z.string().optional(),
});
export type BookMap = z.infer<typeof BookMapSchema>;

/** What the owner sends from the editor (ids may be missing for new rows; the server assigns them). */
export const BookMapEditSchema = z.object({
  pageOffset: BookMapSchema.shape.pageOffset,
  units: z.array(
    MapUnitSchema.extend({
      id: z.string().optional(),
      lessons: z.array(MapLessonSchema.extend({ id: z.string().optional() })),
    }),
  ),
  extras: z.array(MapExtraSchema.extend({ id: z.string().optional() })),
  notes: z.array(z.string().max(400)).default([]),
});
export type BookMapEdit = z.input<typeof BookMapEditSchema>;

// ── Ids ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Gives every unit, lesson and extra an id: `u3`, `u3l11`, `x1`. A lesson keeps an id it already has (renumbering an
 * approved lesson must not orphan its built files); new and clashing ones get the next free name.
 */
export function assignIds(map: BookMapEdit): Pick<BookMap, 'units' | 'extras'> {
  const taken = new Set<string>();
  const free = (wanted: string) => {
    let id = wanted;
    for (let i = 2; taken.has(id); i++) id = `${wanted}-${i}`;
    taken.add(id);
    return id;
  };
  const keep = (id: string | undefined) => {
    if (!id || !/^[a-z0-9-]{1,32}$/.test(id) || taken.has(id)) return undefined;
    taken.add(id);
    return id;
  };
  // Existing ids first, so a new row never takes one of them.
  const lessonIds = map.units.map((u) => u.lessons.map((l) => keep(l.id)));
  const unitIds = map.units.map((u) => keep(u.id));
  const extraIds = map.extras.map((e) => keep(e.id));
  const units = map.units.map((u, ui) => ({
    ...u,
    id: unitIds[ui] ?? free(`u${u.number}`),
    lessons: u.lessons.map((l, li) => ({ ...l, id: lessonIds[ui]?.[li] ?? free(`u${u.number}l${l.number}`) })),
  }));
  const extras = map.extras.map((e, i) => ({ ...e, id: extraIds[i] ?? free(`x${i + 1}`) }));
  return { units, extras };
}

export const allLessons = (map: Pick<BookMap, 'units'>) =>
  map.units.flatMap((u) => u.lessons.map((l) => ({ ...l, unit: u })));

export function findLesson(map: Pick<BookMap, 'units'>, id: string) {
  return allLessons(map).find((l) => l.id === id) ?? null;
}

// ── Page lists ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Persian and Arabic-Indic digits → ASCII (what the owner types in a number field). */
export const asciiDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/** «38-39, 41» → [38, 39, 41]; printed numbers in, PDF numbers out (`offset` = printed − PDF). Bad parts are skipped. */
export function parsePages(text: string, offset = 0): number[] {
  const out = new Set<number>();
  const ascii = asciiDigits(text);
  for (const part of ascii.split(/[,،;\s]+/)) {
    const m = /^(\d{1,4})(?:[-–—](\d{1,4}))?$/.exec(part.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (b < a || b - a > 200) continue;
    for (let n = a; n <= b; n++) if (n - offset > 0) out.add(n - offset);
  }
  return [...out].sort((x, y) => x - y);
}

/** [38, 39, 41] → [[38, 39], [41, 41]]. */
export function pageRanges(pages: number[]): Array<[number, number]> {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const ranges: Array<[number, number]> = [];
  for (const n of sorted) {
    const last = ranges.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else ranges.push([n, n]);
  }
  return ranges;
}

/** PDF pages → «38-39, 41» in printed numbers (the editor's text field). */
export const formatPages = (pages: number[], offset = 0) =>
  pageRanges(pages.map((n) => n + offset))
    .map(([a, b]) => (a === b ? String(a) : `${a}-${b}`))
    .join(', ');

// ── Detecting lessons in page heads ─────────────────────────────────────────────────────────────────────────────

/** Words that open a lesson or a unit in textbooks of each language (any case, accents optional). */
const LESSON_WORDS = ['lecon', 'leçon', 'lesson', 'lektion', 'leccion', 'lección', 'lezione', 'lekcja'];
const UNIT_WORDS = ['unite', 'unité', 'unit', 'einheit', 'unidad', 'unita', 'unità', 'dossier', 'module', 'modul'];

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (list: string[]) => [...new Set(list.map(fold))].join('|');
const LESSON_RE = new RegExp(`^(?:${words(LESSON_WORDS)})\\s*(\\d{1,3})\\b`);
const UNIT_RE = new RegExp(`^(?:${words(UNIT_WORDS)})\\s*(\\d{1,2})\\b`);
const CONTENTS_RE = /^(?:sommaire|table des matieres|contents|inhalt|indice|sumario)\b/;
const WORD_ONLY = (list: string[]) => new RegExp(`^(?:${words(list)})$`);

export interface PageHead {
  kind: 'book' | 'workbook';
  n: number;
  /** The page's first lines, top to bottom. */
  lines: string[];
}

export interface DetectedStart {
  kind: 'book' | 'workbook';
  n: number;
  lesson: number;
  unit: number | null;
  /** The title printed after the lesson word, when there is one. */
  title: string;
}

/**
 * Lesson starts in page heads: «LEÇON 11», «Leçon 11 Bon voyage !», or «LEÇON» with «11» on the next line (a tab).
 * A unit word on the same page («UNITÉ 3») gives the unit. Only the first start of a lesson number per kind counts
 * (a running head repeats it on every page of the lesson). A contents page — one that names two lessons or opens
 * with «Sommaire» — is skipped.
 */
export function detectLessonStarts(heads: PageHead[]): DetectedStart[] {
  const found: DetectedStart[] = [];
  const seen = new Set<string>();
  let unit: number | null = null;
  for (const head of [...heads].sort((a, b) => (a.kind === b.kind ? a.n - b.n : a.kind === 'book' ? -1 : 1))) {
    const lines = head.lines.map((l) => l.trim()).filter(Boolean);
    // A contents page names several lessons: it is not where any of them starts.
    const named = new Set(lines.map((l) => LESSON_RE.exec(fold(l))?.[1]).filter(Boolean));
    if (named.size >= 2 || CONTENTS_RE.test(fold(lines[0] ?? ''))) continue;
    let lesson: number | null = null;
    let title = '';
    for (const [i, raw] of lines.entries()) {
      const line = fold(raw);
      const u = UNIT_RE.exec(line);
      if (u) unit = Number(u[1]);
      else if (WORD_ONLY(UNIT_WORDS).test(line) && /^\d{1,2}$/.test(lines[i + 1] ?? '')) unit = Number(lines[i + 1]);
      if (lesson !== null) continue;
      const m = LESSON_RE.exec(line);
      if (m) {
        lesson = Number(m[1]);
        title = raw.replace(/^\S+\s*\d{1,3}\s*[-–—:.]?\s*/u, '').trim() || titleAfter(lines, i + 1);
      } else if (WORD_ONLY(LESSON_WORDS).test(line) && /^\d{1,3}$/.test(lines[i + 1] ?? '')) {
        lesson = Number(lines[i + 1]);
        title = titleAfter(lines, i + 2);
      }
    }
    if (lesson === null) continue;
    const key = `${head.kind}:${lesson}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ kind: head.kind, n: head.n, lesson, unit: head.kind === 'book' ? unit : null, title });
  }
  return found;
}

function titleAfter(lines: string[], from: number): string {
  const line = lines.slice(from).find((l) => /\p{L}{2}/u.test(l) && !LESSON_RE.test(fold(l)) && !UNIT_RE.test(fold(l)));
  return (line ?? '').slice(0, 120);
}

/**
 * A map from detected starts alone (no AI engine): each lesson runs from its start to the page before the next one;
 * workbook pages by the same lesson numbers; units from the unit words (one unit when there are none).
 */
export function mapFromDetection(
  starts: DetectedStart[],
  counts: { book: number; workbook: number },
): Pick<BookMapEdit, 'units' | 'extras' | 'pageOffset' | 'notes'> {
  const book = starts.filter((s) => s.kind === 'book').sort((a, b) => a.n - b.n);
  const wb = starts.filter((s) => s.kind === 'workbook').sort((a, b) => a.n - b.n);
  const span = (list: DetectedStart[], i: number, last: number) => {
    const from = list[i]?.n ?? 1;
    const to = (list[i + 1]?.n ?? last + 1) - 1;
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, k) => from + k);
  };
  const units = new Map<number, BookMapEdit['units'][number]>();
  let currentUnit = book[0]?.unit ?? 1;
  book.forEach((s, i) => {
    currentUnit = s.unit ?? currentUnit;
    const unit = units.get(currentUnit) ?? { number: currentUnit, title: { target: '', tr: '' }, lessons: [] };
    const w = wb.findIndex((x) => x.lesson === s.lesson);
    unit.lessons.push({
      number: s.lesson,
      title: { target: s.title, tr: '' },
      bookPages: span(book, i, counts.book),
      workbookPages: w >= 0 ? span(wb, w, counts.workbook) : [],
      tracks: [],
      goals: [],
    });
    units.set(currentUnit, unit);
  });
  const first = book[0]?.n ?? 0;
  return {
    units: [...units.values()],
    extras:
      first > 1
        ? [
            {
              title: { target: '', tr: '' },
              kind: 'first_steps',
              bookPages: Array.from({ length: first - 1 }, (_, k) => k + 1),
            },
          ]
        : [],
    pageOffset: { book: 0, workbook: 0 },
    notes: [],
  };
}

// ── CD tracks ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface TrackKey {
  cd: number | null;
  track: number;
}

/** «CD1-54.mp3» → {cd 1, track 54}; «Piste 07.mp3», «07 - Bienvenue.mp3» → {cd null, track 7}; null when no number. */
export function trackKeyOf(name: string): TrackKey | null {
  const base = name.split(/[\\/]/).pop() ?? name;
  const stem = extensionOf(base) ? base.slice(0, base.lastIndexOf('.')) : base;
  const ref = cdTrackOf(stem);
  if (ref) {
    const m = /^cd(\d+)-(\d+)$/.exec(ref);
    if (m) return { cd: Number(m[1]), track: Number(m[2]) };
  }
  const piste = /(?:piste|track|plage|titre|tr)\s*[-_ ]?\s*(\d{1,3})/i.exec(stem);
  if (piste) return { cd: cdOfFolder(name), track: Number(piste[1]) };
  const lead = /^(\d{1,3})(?:\D|$)/.exec(stem);
  if (lead) return { cd: cdOfFolder(name), track: Number(lead[1]) };
  return null;
}

/** «CD 2/07.mp3» — the CD number from a folder name, when the file name has none. */
function cdOfFolder(path: string): number | null {
  const parts = path.split(/[\\/]/);
  if (parts.length < 2) return null;
  const m = /cd\s*[-_ ]?(\d{1,2})/i.exec(parts[parts.length - 2] ?? '');
  return m ? Number(m[1]) : null;
}

/** «cd1-54» for a key (CD 1 when the key has no CD number). */
export const trackRef = (k: TrackKey) => `cd${k.cd ?? 1}-${k.track}`;

/** The audio sources a printed reference points at: same CD and track; a source without a CD number matches any CD. */
export function matchTrack<T extends { id: string; name: string }>(ref: string, sources: T[]): T | undefined {
  const m = /^cd(\d+)-(\d+)$/.exec(ref);
  if (!m) return undefined;
  const cd = Number(m[1]);
  const track = Number(m[2]);
  const keyed = sources.map((s) => ({ s, k: trackKeyOf(s.name) }));
  return (
    keyed.find(({ k }) => k && k.cd === cd && k.track === track)?.s ??
    keyed.find(({ k }) => k && k.cd === null && k.track === track)?.s
  );
}

/** Printed track references on a page: «cd1-54», «CD 1 – 54», «CD1 piste 54». */
export function cdRefsIn(text: string): string[] {
  const out: string[] = [];
  const re = /cd\s*[-_ ]?\s*(\d{1,2})\s*[-_–. ]\s*(?:piste|track|plage)?\s*(\d{1,3})/giu;
  for (const m of text.matchAll(re)) out.push(`cd${Number(m[1])}-${Number(m[2])}`);
  return [...new Set(out)];
}

/** Sources in track order (CD, then track, then name). */
export function sortTracks<T extends { name: string }>(sources: T[]): T[] {
  return [...sources].sort((a, b) => {
    const ka = trackKeyOf(a.name);
    const kb = trackKeyOf(b.name);
    if (ka && kb) return (ka.cd ?? 1) - (kb.cd ?? 1) || ka.track - kb.track || naturalCompare(a.name, b.name);
    if (ka) return -1;
    if (kb) return 1;
    return naturalCompare(a.name, b.name);
  });
}
