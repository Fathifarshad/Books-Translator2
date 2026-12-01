import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { imageKind, openPdfPages, pageIdOf, renderImagePage, renderPagesInWorker, type StoredPageText } from './index';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/pdf/', import.meta.url));
const read = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));
const tmp = mkdtempSync(join(tmpdir(), 'dozabaneh-pages-'));

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('page pictures', () => {
  it('draws a PDF page as a WebP picture and thumbnail, with its text lines', async () => {
    const pdf = await openPdfPages(read('outline-book.pdf'), { width: 800, thumbWidth: 120 });
    try {
      expect(pdf.count).toBeGreaterThan(1);
      const page = await pdf.render(1);
      expect(imageKind(page.image)).toBe('webp');
      expect(imageKind(page.thumb)).toBe('webp');
      expect(page.width).toBe(800);
      expect(page.height).toBeGreaterThan(page.width);
      expect(page.hasText).toBe(true);
      expect(page.text.lines.length).toBeGreaterThan(2);
      const first = page.text.lines[0];
      expect(first?.t.length).toBeGreaterThan(0);
      expect(first?.x1).toBeGreaterThan(first?.x0 ?? 0);
    } finally {
      await pdf.close();
    }
  });

  it('a scanned page has a picture but no text layer', async () => {
    const pdf = await openPdfPages(read('scanned.pdf'), { width: 400 });
    try {
      const page = await pdf.render(0);
      expect(imageKind(page.image)).toBe('webp');
      expect(page.hasText).toBe(false);
    } finally {
      await pdf.close();
    }
  });

  it('a photo of a page becomes a picture of the requested width', async () => {
    const pdf = await openPdfPages(read('scanned.pdf'), { width: 300 });
    const photo = (await pdf.render(0)).image;
    await pdf.close();
    const page = await renderImagePage(photo, { width: 200, thumbWidth: 50 });
    expect(page.width).toBe(200);
    expect(page.hasText).toBe(false);
    expect(page.text.lines).toEqual([]);
  });

  it('recognises pictures by their bytes, not their names', () => {
    expect(imageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(imageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('png');
    expect(imageKind(new TextEncoder().encode('%PDF-1.7'))).toBeNull();
  });

  it('page ids are padded to the size of their group', () => {
    expect(pageIdOf('book', 7, 120)).toBe('book-007');
    expect(pageIdOf('wb', 23, 40)).toBe('wb-023');
    expect(pageIdOf('book', 12, 1200)).toBe('book-0012');
  });
});

describe('page pictures in a worker', () => {
  const outDir = join(tmp, 'pages');
  const job = {
    outDir,
    options: { width: 400, thumbWidth: 80 },
    groups: [
      { prefix: 'book', items: [{ type: 'pdf' as const, path: join(FIXTURES, 'outline-book.pdf'), sourceId: 's1' }] },
      { prefix: 'wb', items: [{ type: 'pdf' as const, path: join(FIXTURES, 'scanned.pdf'), sourceId: 's2' }] },
    ],
  };

  it('writes picture, thumbnail and text for every page and reports progress', async () => {
    const seen: string[] = [];
    let total = 0;
    await renderPagesInWorker(job, {
      onTotal: (t) => {
        total = t;
      },
      onPage: (p, skipped) => {
        expect(skipped).toBe(false);
        seen.push(p.id);
      },
    });
    expect(seen.length).toBe(total);
    expect(seen[0]).toBe('book-001');
    expect(seen.at(-1)?.startsWith('wb-')).toBe(true);
    for (const id of seen) {
      expect(existsSync(join(outDir, `${id}.webp`))).toBe(true);
      expect(existsSync(join(outDir, 'thumbs', `${id}.webp`))).toBe(true);
    }
    const stored = JSON.parse(readFileSync(join(outDir, 'text', 'book-001.json'), 'utf8')) as StoredPageText;
    expect(stored.image.width).toBe(400);
  });

  it('a resumed run keeps the finished pages', async () => {
    const skipped: boolean[] = [];
    await renderPagesInWorker({ ...job, resume: true }, { onPage: (_p, s) => skipped.push(s) });
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped.every(Boolean)).toBe(true);
  });

  it('reads a scanned page with OCR when the book language has OCR data', async () => {
    const outDir2 = join(tmp, 'ocr');
    const pages: { id: string; hasText: boolean; ocr?: true }[] = [];
    await renderPagesInWorker(
      {
        outDir: outDir2,
        ocrLang: 'eng',
        groups: [{ prefix: 'wb', items: [{ type: 'pdf', path: join(FIXTURES, 'scanned.pdf'), sourceId: 's' }] }],
      },
      { onPage: (p) => pages.push(p) },
    );
    expect(pages[0]).toMatchObject({ hasText: true, ocr: true });
    const stored = JSON.parse(readFileSync(join(outDir2, 'text', 'wb-001.json'), 'utf8')) as StoredPageText;
    expect(stored.ocr).toBe(true);
    expect(stored.lines.map((l) => l.t).join(' ').length).toBeGreaterThan(30);
    // A run that had no OCR data before reads the scan on resume; one that already tried keeps it.
    const again: boolean[] = [];
    await renderPagesInWorker(
      {
        outDir: outDir2,
        ocrLang: 'eng',
        resume: true,
        groups: [{ prefix: 'wb', items: [{ type: 'pdf', path: join(FIXTURES, 'scanned.pdf'), sourceId: 's' }] }],
      },
      { onPage: (_p, skipped) => again.push(skipped) },
    );
    expect(again.every(Boolean)).toBe(true);
  }, 120_000);

  it('stops at once when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(renderPagesInWorker(job, { signal: controller.signal })).rejects.toThrow('aborted');
  });
});
