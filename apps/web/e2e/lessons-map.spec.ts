import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations } from './helpers';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/pdf/', import.meta.url));
const API = `http://127.0.0.1:${process.env.PW_API_PORT || 8797}/api/v1/lessons/books`;

/**
 * «درسنامه آموزشی», phase 2 (ADR-049): the book map — a proposal that finds nothing, a map started by hand with a
 * lesson, its pages and a CD track, approval, the book home's lesson card and the lesson's split view.
 */
test.describe
  .serial('study lessons — book map and lesson page', () => {
    let slug = '';

    test.beforeAll(async ({ request }) => {
      const created = await request.post(API, {
        data: { title: 'Map Book', badge: 'MB 1', targetLang: 'fr', level: 'A1' },
      });
      slug = ((await created.json()) as { book: { slug: string } }).book.slug;
      await request.post(`${API}/${slug}/sources/book`, {
        multipart: {
          file: { name: 'book.pdf', mimeType: 'application/pdf', buffer: readFileSync(`${FIXTURES}outline-book.pdf`) },
        },
      });
      await request.post(`${API}/${slug}/sources/audio`, {
        multipart: { file: { name: 'CD1-02.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3 track') } },
      });
      await request.post(`${API}/${slug}/ingest`);
      await expect
        .poll(
          async () =>
            ((await (await request.get(`${API}/${slug}`)).json()) as { book: { ingest: { state: string } } }).book
              .ingest.state,
          { timeout: 60_000 },
        )
        .toBe('done');
    });

    test('makes a map by hand after the detection finds no lesson heads', async ({ page }) => {
      await page.goto(`/lessons/${slug}`);
      await page.getByTestId('map-cta').getByTestId('open-map').click();
      await expect(page).toHaveURL(new RegExp(`/lessons/${slug}/map$`));

      // This synthetic book has no «Leçon 1» heads: the app says so instead of inventing lessons.
      await page.getByTestId('map-engine').selectOption('detect');
      await page.getByTestId('map-suggest-run').click();
      await expect(page.getByTestId('map-suggest').getByRole('alert')).toContainText('درسی پیدا نشد');

      await page.getByTestId('map-manual').click();
      const lesson = page.getByTestId('map-lesson').first();
      await lesson.getByTestId('lesson-number').fill('1');
      await lesson.getByTestId('lesson-target').fill('Bienvenue !');
      await lesson.getByTestId('lesson-tr').fill('خوش آمدید!');
      await lesson.getByTestId('lesson-book-pages').fill('۲-۳');
      await lesson.getByTestId('lesson-add-track').selectOption({ label: 'CD1-02.mp3' });
      await lesson.getByPlaceholder('جای یک شهر را روی نقشه بگویم').fill('به کسی سلام کنم\nخودم را معرفی کنم');
      await lesson.getByRole('button', { name: 'دیدن صفحه‌ها' }).click();
      await expect(lesson.getByTestId('lesson-preview').locator('img')).toHaveCount(2);
      // The track list shows which lesson uses each track.
      await expect(page.getByTestId('map-tracks')).toContainText('درس ۱');
      await expectNoSeriousA11yViolations(page);

      await page.getByTestId('map-save').click();
      await expect(page.getByTestId('map-save')).toHaveText('ذخیره شد ✓');
      await expect(page.getByTestId('map-status')).toHaveText('پیش‌نویس');
      await page.getByTestId('map-approve').click();
      await expect(page).toHaveURL(new RegExp(`/lessons/${slug}$`));
    });

    test('the book home lists the lesson; the lesson opens beside its pages with its CD track', async ({ page }) => {
      await page.goto(`/lessons/${slug}`);
      const card = page.getByTestId('lesson-cards').getByRole('link', { name: /خوش آمدید!/ });
      await expect(card).toContainText('Bienvenue !');
      await expect(card).toContainText('ساخته نشده');
      await card.click();
      await expect(page).toHaveURL(new RegExp(`/lessons/${slug}/l/u1l1$`));

      await expect(page.getByTestId('lesson-header')).toContainText('درس ۱: خوش آمدید!');
      await expect(page.getByTestId('lesson-goals').getByRole('listitem')).toHaveCount(2);
      await expect(page.getByTestId('lesson-audio').getByTestId('track-player')).toContainText('CD1-02.mp3');

      const panel = page.getByTestId('book-panel');
      await expect(panel.getByRole('tab')).toHaveText(['کتاب ص ۲', 'کتاب ص ۳']);
      await panel.getByRole('tab', { name: 'کتاب ص ۳' }).click();
      await expect(panel.getByRole('tab', { name: 'کتاب ص ۳' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByTestId('book-page').locator('img')).toBeVisible();
      await expectNoSeriousA11yViolations(page);

      await panel.getByRole('button', { name: 'بستن صفحهٔ کتاب' }).click();
      await expect(panel).toBeHidden();
      await page.getByTestId('show-book').click();
      await expect(page.getByTestId('book-panel')).toBeVisible();
    });

    test('the audio of a track is served so the player can seek', async ({ request }) => {
      const book = (await (await request.get(`${API}/${slug}`)).json()) as {
        book: { sources: { id: string; kind: string }[] };
      };
      const track = book.book.sources.find((s) => s.kind === 'audio');
      const res = await request.get(`${API}/${slug}/audio/${track?.id}`, { headers: { Range: 'bytes=0-2' } });
      expect(res.status()).toBe(206);
      expect(await res.text()).toBe('ID3');
    });
  });
