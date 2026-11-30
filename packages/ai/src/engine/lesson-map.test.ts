import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AgentBatch, LessonMapTaskInput, LessonMapTaskResult } from '@dozabaneh/shared';
import { describe, expect, it } from 'vitest';
import { mockOutput } from './mock';
import { loadTaskPrompt, PROMPT_REFS } from './prompts';
import { TASK_SPECS } from './specs';

/** The `lesson_map` task (ADR-049): its prompt, the mock's answer and the checks on an engine's answer. */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

const input: LessonMapTaskInput = {
  book: { title: 'Mon Livre', targetLang: 'fr', level: 'A1', explainLang: 'fa' },
  pages: [1, 2, 3, 4, 5].map((n) => ({ id: `book-00${n}`, kind: 'book' as const, n, text: n === 3 ? 'Leçon 1' : '' })),
  tracks: [{ id: 't1', name: 'CD1-02.mp3', ref: 'cd1-2' }],
  detected: [{ kind: 'book', n: 3, lesson: 1, unit: 1 }],
};

const answer = (over: Partial<LessonMapTaskResult['units'][number]['lessons'][number]> = {}): LessonMapTaskResult => ({
  units: [
    {
      number: 1,
      title: { target: 'Rencontres', tr: 'آشنایی‌ها' },
      lessons: [
        {
          number: 1,
          title: { target: 'Bienvenue !', tr: 'خوش آمدید!' },
          bookPages: [3, 4],
          workbookPages: [],
          cdTracks: ['t1'],
          goals: ['سلام کنم'],
          ...over,
        },
      ],
    },
  ],
  extras: [],
  pageOffset: { book: 0, workbook: 0 },
  notes: [],
});

const check = (out: LessonMapTaskResult) =>
  TASK_SPECS.lesson_map.check(input, out, { sourceLang: 'fr', targetLang: 'fa' }).map((i) => `${i.level}:${i.rule}`);

describe('lesson_map task', () => {
  it('has its prompt in prompts/lessons, read by every engine', () => {
    expect(PROMPT_REFS.lesson_map).toBe('prompts/lessons/book_map.md');
    expect(existsSync(`${ROOT}${PROMPT_REFS.lesson_map}`)).toBe(true);
    const prompt = loadTaskPrompt('lesson_map', { sourceLang: 'fr', targetLang: 'fa' }, (ref) =>
      readFileSync(`${ROOT}${ref}`, 'utf8'),
    );
    expect(prompt.version).toBe('v1');
    // The Persian style guide follows: titles and goals are written in Persian.
    expect(prompt.refs).toContain('prompts/style/fa.md');
    expect(prompt.system).toContain('PDF numbers');
  });

  it('accepts a sound answer', () => {
    expect(TASK_SPECS.lesson_map.output.safeParse(answer()).success).toBe(true);
    expect(check(answer())).toEqual([]);
  });

  it('rejects pages and tracks that are not in the input, and a map without lessons', () => {
    expect(check(answer({ bookPages: [3, 40] }))).toContain('error:unknown_page');
    expect(check(answer({ workbookPages: [1] }))).toContain('error:unknown_page');
    expect(check(answer({ cdTracks: ['cd1-2'] }))).toContain('error:unknown_track');
    expect(check({ ...answer(), units: [] })).toContain('error:no_lessons');
  });

  it('warns about titles that are not in the explanation language', () => {
    expect(check(answer({ title: { target: 'Bienvenue !', tr: 'Welcome!' } }))).toContain('warning:tr_script');
  });

  it('the mock follows the detected starts', () => {
    const batch = { task: 'lesson_map', input } as unknown as AgentBatch;
    const out = mockOutput<'lesson_map'>(batch);
    expect(out.units[0]?.lessons[0]).toMatchObject({ number: 1, bookPages: [3, 4, 5] });
    expect(check(out)).not.toContain('error:unknown_page');
  });
});
