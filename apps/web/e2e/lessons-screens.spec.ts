import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { seedSettings } from './helpers';

/**
 * Screenshots of «درسنامه آموزشی» (ADR-049) → docs/screens/lessons/: library, add form, book home, map editor and a
 * lesson page, 1440×900 and 390×844, light and dark.
 */
const OUT = fileURLToPath(new URL('../../../docs/screens/lessons/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../../../fixtures/pdf/', import.meta.url));
const VARIANTS = [
  { device: 'desktop', theme: 'light', viewport: { width: 1440, height: 900 } },
  { device: 'desktop', theme: 'dark', viewport: { width: 1440, height: 900 } },
  { device: 'mobile', theme: 'light', viewport: { width: 390, height: 844 } },
  { device: 'mobile', theme: 'dark', viewport: { width: 390, height: 844 } },
] as const;

test('study lessons screens', async ({ page, request }) => {
  test.setTimeout(180_000);
  // One book with pages, made through the API.
  const api = 'http://127.0.0.1:8797/api/v1/lessons/books';
  const created = await request.post(api, {
    data: { title: 'Screens Book', badge: 'TAXI 1', targetLang: 'fr', level: 'A1' },
  });
  const slug = ((await created.json()) as { book: { slug: string } }).book.slug;
  for (const [kind, file] of [
    ['book', 'outline-book.pdf'],
    ['workbook', 'two-column.pdf'],
  ] as const) {
    await request.post(`${api}/${slug}/sources/${kind}`, {
      multipart: { file: { name: file, mimeType: 'application/pdf', buffer: readFileSync(`${FIXTURES}${file}`) } },
    });
  }
  await request.post(`${api}/${slug}/ingest`);
  await expect
    .poll(
      async () =>
        ((await (await request.get(`${api}/${slug}`)).json()) as { book: { ingest: { state: string } } }).book.ingest
          .state,
      {
        timeout: 60_000,
      },
    )
    .toBe('done');
  // A map with one unit and two lessons, approved, so the book home and a lesson page have something to show.
  await request.put(`${api}/${slug}/map`, {
    data: {
      pageOffset: { book: 36, workbook: 20 },
      units: [
        {
          number: 3,
          title: { target: 'Ça se trouve où ?', tr: 'کجاست؟' },
          lessons: [
            {
              number: 11,
              title: { target: 'Bon voyage !', tr: 'سفر بخیر!' },
              bookPages: [2, 3],
              workbookPages: [1],
              tracks: [],
              goals: ['جای یک شهر را روی نقشه بگویم', 'یک هتل را توصیف کنم', 'برنامهٔ سفر را با زمان حال بگویم'],
            },
            {
              number: 12,
              title: { target: 'Marseille', tr: 'مارسی' },
              bookPages: [4, 5],
              workbookPages: [],
              tracks: [],
              goals: [],
            },
          ],
        },
      ],
      extras: [{ title: { target: '', tr: 'اولین قدم‌ها' }, kind: 'first_steps', bookPages: [1] }],
      notes: [],
    },
  });
  await request.post(`${api}/${slug}/map/approve`);
  // Lesson 11 built by the mock engine (placeholder words, the real layout).
  await request.post(`${api}/${slug}/build`, { data: { lessons: ['u3l11'], engine: 'mock' } });
  await expect
    .poll(
      async () =>
        (
          (await (await request.get(`${api}/${slug}`)).json()) as {
            book: { lessonStates: Record<string, { state: string }> };
          }
        ).book.lessonStates.u3l11?.state,
      { timeout: 60_000 },
    )
    .toBe('draft');

  for (const v of VARIANTS) {
    await page.setViewportSize(v.viewport);
    await seedSettings(page, { theme: v.theme });
    const shot = async (name: string) => {
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}${v.device}-${v.theme}-${name}.png`, fullPage: true });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${name} scrolls sideways on ${v.device}`).toBeLessThanOrEqual(0);
    };
    await page.goto('/lessons');
    await expect(page.getByTestId('lesson-books').locator('img').first()).toBeVisible();
    await shot('library');
    await page.goto('/lessons/new');
    await page.getByTestId('lesson-title').fill('Taxi 1');
    await page.getByTestId('lesson-badge').fill('TAXI 1');
    await shot('add');
    await page.goto(`/lessons/${slug}`);
    await expect(page.getByTestId('lesson-cards').first()).toBeVisible();
    await shot('book');
    await page.goto(`/lessons/${slug}/map`);
    await expect(page.getByTestId('map-lesson').first()).toBeVisible();
    await shot('map');
    await page.goto(`/lessons/${slug}/l/u3l11`);
    await expect(page.getByTestId('book-page').locator('img')).toBeVisible();
    await page.getByTestId('show-text').click();
    await shot('lesson');
  }
});
