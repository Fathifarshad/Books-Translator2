/**
 * Languages a textbook can teach (ADR-049). Kept apart from the translation registry in `packages/text` on purpose:
 * adding French there would also offer it in the translation screens and the interface-language menu, and the
 * translation section must not change. Explanations are written in a language of that registry (`fa` by default).
 *
 * Display names live in the i18n file (`lessons.lang.<code>`), never here.
 */
export interface LessonLanguage {
  dir: 'ltr' | 'rtl';
  /** BCP-47 tag for `lang=""`, speech and sorting. */
  locale: string;
  /** Tesseract language code for scanned pages (its data package must be installed). */
  ocr: string;
}

export const LESSON_LANGUAGES = {
  fr: { dir: 'ltr', locale: 'fr-FR', ocr: 'fra' },
  en: { dir: 'ltr', locale: 'en-US', ocr: 'eng' },
  de: { dir: 'ltr', locale: 'de-DE', ocr: 'deu' },
  es: { dir: 'ltr', locale: 'es-ES', ocr: 'spa' },
  it: { dir: 'ltr', locale: 'it-IT', ocr: 'ita' },
} as const satisfies Record<string, LessonLanguage>;

export type LessonLanguageCode = keyof typeof LESSON_LANGUAGES;
export const LESSON_LANGUAGE_CODES = Object.keys(LESSON_LANGUAGES) as LessonLanguageCode[];

export function isLessonLanguage(code: string): code is LessonLanguageCode {
  return Object.hasOwn(LESSON_LANGUAGES, code);
}

/** CEFR levels. */
export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type Level = (typeof LEVELS)[number];
