import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, sampleCard } from './helpers';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/pdf/', import.meta.url));

/**
 * «درسنامه آموزشی», phase 1 (ADR-049): the section tab, adding a textbook with its student book, workbook and CD,
 * drawing the pages, looking at them, and removing the book. Serial: the steps share one book.
 */
test.describe
  .serial('study lessons — library and pages', () => {
    test('the section tabs lead to the lessons library and back', async ({ page }) => {
      await page.goto('/');
      const tabs = page.getByTestId('section-tabs');
      await expect(tabs.getByRole('link', { name: 'ترجمه' })).toHaveAttribute('aria-current', 'page');
      await tabs.getByRole('link', { name: 'درسنامه آموزشی' }).click();
      await expect(page).toHaveURL(/\/lessons$/);
      await expect(page.getByRole('heading', { name: 'کتابخانهٔ من' })).toBeVisible();
      await expect(page.locator('[data-module="lessons"]')).toBeVisible();
      await page.getByTestId('section-tabs').getByRole('link', { name: 'ترجمه' }).click();
      await expect(sampleCard(page)).toBeVisible();
    });

    test('adds a textbook with its files and draws its pages', async ({ page }) => {
      test.setTimeout(120_000);
      await page.goto('/lessons');
      await page.getByTestId('add-lesson-book').click();
      await expect(page).toHaveURL(/\/lessons\/new$/);
      await page.getByTestId('lesson-title').fill('Weather Lessons');
      await page.getByTestId('lesson-badge').fill('wl 1');
      await expect(page.getByTestId('lesson-badge')).toHaveValue('WL 1');
      await page.getByTestId('input-book').setInputFiles(`${FIXTURES}outline-book.pdf`);
      await page.getByTestId('input-workbook').setInputFiles(`${FIXTURES}scanned.pdf`);
      await page.getByTestId('input-audio').setInputFiles([
        { name: 'CD1-02.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3 track two') },
        { name: 'CD1-10.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3 track ten') },
      ]);
      // Something that is not a page is never offered for upload.
      await page
        .getByTestId('input-book')
        .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
      const pending = page.getByTestId('pending-files').getByRole('listitem');
      await expect(pending).toHaveCount(4);
      await expect(pending.nth(2)).toContainText('CD1-02.mp3');
      await expectNoSeriousA11yViolations(page);

      await page.getByTestId('lesson-create').click();
      await expect(page).toHaveURL(/\/lessons\/weather-lessons$/, { timeout: 30_000 });
      const card = page.getByTestId('ingest-card');
      await expect(card.getByTestId('ingest-chip')).toHaveText('آماده', { timeout: 60_000 });
      await expect(page.getByTestId('page-thumbs').getByRole('button').first()).toBeVisible();
      // The scanned workbook has no text layer: the owner is told before the next phases need it.
      await expect(page.getByTestId('no-text-warning')).toBeVisible();
      await expect(page.getByTestId('sources-card')).toContainText('CD1-10.mp3');
    });

    test('shows a page large and moves between pages with the keyboard', async ({ page }) => {
      await page.goto('/lessons/weather-lessons');
      const thumbs = page.getByTestId('page-thumbs').getByRole('button');
      await thumbs.first().click();
      const viewer = page.getByTestId('page-viewer');
      await expect(viewer).toBeVisible();
      await expect(viewer).toContainText('کتاب — صفحهٔ ۱');
      const picture = viewer.getByRole('img');
      await expect(picture).toBeVisible();
      // Drawn sharp: up to 1600 px wide (a small page is enlarged at most 4×).
      const width = await picture.evaluate((img: HTMLImageElement) => img.naturalWidth);
      expect(width).toBeGreaterThan(1000);
      expect(width).toBeLessThanOrEqual(1600);
      // Right to left: the next page is on the left.
      await page.keyboard.press('ArrowLeft');
      await expect(viewer).toContainText('کتاب — صفحهٔ ۲');
      await page.keyboard.press('Escape');
      await expect(viewer).toBeHidden();

      await page.getByRole('tab', { name: /کتاب کار/ }).click();
      await expect(page.getByTestId('page-thumbs')).toContainText('اسکن');
      await expectNoSeriousA11yViolations(page);
    });

    test('lists the book in the library and removes it', async ({ page }) => {
      await page.goto('/lessons');
      const card = page.getByTestId('lesson-books').getByRole('link', { name: /Weather Lessons/ });
      await expect(card).toContainText('WL 1');
      await expect(card).toContainText('آماده');
      await expect(card.locator('img')).toBeVisible();
      await card.click();
      await page.getByTestId('delete-lesson-book').click();
      await page.getByTestId('delete-lesson-book-confirm').click();
      await expect(page).toHaveURL(/\/lessons$/);
      await expect(page.getByRole('link', { name: /Weather Lessons/ })).toHaveCount(0);
    });
  });
