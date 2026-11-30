import { describe, expect, it } from 'vitest';
import {
  assignIds,
  BookMapEditSchema,
  cdRefsIn,
  detectLessonStarts,
  formatPages,
  mapFromDetection,
  matchTrack,
  type PageHead,
  pageRanges,
  parsePages,
  sortTracks,
  trackKeyOf,
} from './index';

const head = (kind: 'book' | 'workbook', n: number, ...lines: string[]): PageHead => ({ kind, n, lines });

describe('page lists', () => {
  it('reads printed ranges in Latin or Persian digits and turns them into PDF pages', () => {
    expect(parsePages('38-39, 41')).toEqual([38, 39, 41]);
    expect(parsePages('۳۸–۳۹، ۴۱')).toEqual([38, 39, 41]);
    // Printed 38 is PDF 36 when the offset (printed − PDF) is 2.
    expect(parsePages('38-39', 2)).toEqual([36, 37]);
    expect(parsePages('x, 9-3, 5')).toEqual([5]);
  });

  it('writes PDF pages back as printed ranges', () => {
    expect(pageRanges([41, 38, 39])).toEqual([
      [38, 39],
      [41, 41],
    ]);
    expect(formatPages([36, 37, 39], 2)).toBe('38-39, 41');
    expect(formatPages([])).toBe('');
  });
});

describe('lesson detection', () => {
  it('finds «LEÇON 11» heads, a word and a number on two lines, and the unit', () => {
    const starts = detectLessonStarts([
      head('book', 2, 'Unité 1', 'Leçon 1 Bienvenue ! 3', 'Leçon 2 Qui est-ce ? 5'),
      head('book', 3, 'Sommaire'),
      head('book', 10, 'UNITÉ 3', 'Ça se trouve où ?'),
      head('book', 12, 'LEÇON', '11', 'Bon voyage !'),
      head('book', 13, 'Leçon 11', 'Savoir dire'),
      head('book', 14, 'Leçon 12 Marseille'),
      head('workbook', 22, 'Leçon 11'),
    ]);
    expect(starts).toEqual([
      { kind: 'book', n: 12, lesson: 11, unit: 3, title: 'Bon voyage !' },
      { kind: 'book', n: 14, lesson: 12, unit: 3, title: 'Marseille' },
      { kind: 'workbook', n: 22, lesson: 11, unit: null, title: '' },
    ]);
  });

  it('knows the lesson words of English and German books', () => {
    expect(
      detectLessonStarts([head('book', 5, 'Lesson 2 At the hotel'), head('book', 9, 'Lektion 3')]).map((s) => s.lesson),
    ).toEqual([2, 3]);
  });

  it('builds a map from the starts alone: pages up to the next lesson, front pages as first steps', () => {
    const map = mapFromDetection(
      [
        { kind: 'book', n: 4, lesson: 1, unit: 1, title: 'Bienvenue !' },
        { kind: 'book', n: 6, lesson: 2, unit: 1, title: 'Qui est-ce ?' },
        { kind: 'book', n: 9, lesson: 3, unit: 2, title: 'Ça va bien ?' },
        { kind: 'workbook', n: 2, lesson: 2, unit: null, title: '' },
      ],
      { book: 10, workbook: 5 },
    );
    expect(map.units.map((u) => u.number)).toEqual([1, 2]);
    expect(map.units[0]?.lessons.map((l) => l.bookPages)).toEqual([
      [4, 5],
      [6, 7, 8],
    ]);
    expect(map.units[1]?.lessons[0]?.bookPages).toEqual([9, 10]);
    expect(map.units[0]?.lessons[1]?.workbookPages).toEqual([2, 3, 4, 5]);
    expect(map.extras[0]).toMatchObject({ kind: 'first_steps', bookPages: [1, 2, 3] });
  });
});

describe('ids', () => {
  it('names new rows after their numbers and keeps the ids rows already have', () => {
    const edit = BookMapEditSchema.parse({
      pageOffset: { book: 0, workbook: 0 },
      units: [
        {
          number: 3,
          title: { target: 'Ça se trouve où ?', tr: 'کجاست؟' },
          lessons: [
            {
              id: 'u3l11',
              number: 12,
              title: { target: 'x', tr: 'x' },
              bookPages: [],
              workbookPages: [],
              tracks: [],
              goals: [],
            },
            { number: 11, title: { target: 'y', tr: 'y' }, bookPages: [], workbookPages: [], tracks: [], goals: [] },
          ],
        },
      ],
      extras: [{ title: { target: 'Alphabet', tr: 'الفبا' }, kind: 'alphabet', bookPages: [2] }],
    });
    const { units, extras } = assignIds(edit);
    expect(units[0]?.id).toBe('u3');
    // The renumbered lesson keeps «u3l11»; the new lesson 11 cannot take it.
    expect(units[0]?.lessons.map((l) => l.id)).toEqual(['u3l11', 'u3l11-2']);
    expect(extras[0]?.id).toBe('x1');
  });
});

describe('CD tracks', () => {
  it('reads the CD and track from the usual file names', () => {
    expect(trackKeyOf('CD1-54.mp3')).toEqual({ cd: 1, track: 54 });
    expect(trackKeyOf('Taxi1_CD2_07.mp3')).toEqual({ cd: 2, track: 7 });
    expect(trackKeyOf('Piste 07.mp3')).toEqual({ cd: null, track: 7 });
    expect(trackKeyOf('CD 2/07 - Bienvenue.mp3')).toEqual({ cd: 2, track: 7 });
    expect(trackKeyOf('intro.mp3')).toBeNull();
  });

  it('matches printed references to files, CD first', () => {
    const sources = [
      { id: 'a', name: 'CD1-54.mp3' },
      { id: 'b', name: 'CD2-54.mp3' },
      { id: 'c', name: 'Piste 55.mp3' },
    ];
    expect(matchTrack('cd2-54', sources)?.id).toBe('b');
    expect(matchTrack('cd1-55', sources)?.id).toBe('c');
    expect(matchTrack('cd1-99', sources)).toBeUndefined();
  });

  it('finds references printed on a page and sorts tracks in CD order', () => {
    expect(cdRefsIn('Écoutez (cd1-54) puis CD 1 – 55 et CD1 piste 56')).toEqual(['cd1-54', 'cd1-55', 'cd1-56']);
    expect(
      sortTracks([{ name: 'CD2-1.mp3' }, { name: 'CD1-10.mp3' }, { name: 'CD1-9.mp3' }]).map((s) => s.name),
    ).toEqual(['CD1-9.mp3', 'CD1-10.mp3', 'CD2-1.mp3']);
  });
});
