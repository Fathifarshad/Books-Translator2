/**
 * Page pictures for the study-lessons module (ADR-049): every page of a textbook — a PDF page or a photo of a page —
 * becomes a WebP picture for the split view, a small thumbnail, and (for PDF pages with a text layer) the page's
 * lines with their positions, which later steps hand to the AI engine instead of the picture when they can.
 *
 * Pure functions over bytes; writing files and running in a worker thread are `page-images-worker.ts`'s job.
 */
import { createRequire } from 'node:module';
import { extractPage, openPdf, textLength } from './extract';
import { buildLines } from './lines';
import { type OcrEngine, ocrItems } from './ocr';

const require = createRequire(import.meta.url);

/** The few @napi-rs/canvas calls used here (typed by hand, as in `ocr.ts`). */
interface Ctx2d {
  fillStyle: string;
  fillRect(x: number, y: number, w: number, h: number): void;
  drawImage(img: unknown, dx: number, dy: number, dw: number, dh: number): void;
}
interface Canvas {
  width: number;
  height: number;
  getContext(t: '2d'): Ctx2d;
  toBuffer(mime: 'image/webp', quality: number): Uint8Array;
  toBuffer(mime: 'image/png'): Uint8Array;
}
interface CanvasModule {
  createCanvas(w: number, h: number): Canvas;
  loadImage(src: Uint8Array): Promise<{ width: number; height: number }>;
}
const canvasModule = () => require('@napi-rs/canvas') as CanvasModule;

export interface PageImageOptions {
  /** Width of the page picture in pixels (default 1600). A smaller original is never enlarged beyond 2×. */
  width?: number;
  /** Width of the thumbnail in pixels (default 240). */
  thumbWidth?: number;
  /** WebP quality 0–100 (default 82; thumbnails use 70). */
  quality?: number;
}

/** One line of a page's text layer, in PDF points from the page's top-left corner (compact keys: stored per page). */
export interface PageTextLine {
  t: string;
  x0: number;
  x1: number;
  y: number;
  /** Font size. */
  s: number;
  /** Bold. */
  b?: true;
}

export interface PageText {
  /** Page size in PDF points (0 for a photo). */
  width: number;
  height: number;
  lines: PageTextLine[];
}

export interface RenderedPage {
  /** Picture and thumbnail as WebP. */
  image: Uint8Array;
  thumb: Uint8Array;
  /** Picture size in pixels. */
  width: number;
  height: number;
  /** True when the page has a usable text layer (a scanned page or a photo has none). */
  hasText: boolean;
  /** The text was read with OCR (the page had no text layer). */
  ocr: boolean;
  text: PageText;
}

const DEFAULTS = { width: 1600, thumbWidth: 240, quality: 82 } as const;
/** Fewer characters than this and the page counts as "no text" (a page number alone is not a text layer). */
const MIN_TEXT_CHARS = 30;

const round = (n: number) => Math.round(n * 10) / 10;

/** Picture + thumbnail of whatever was drawn on `source` (a canvas or a loaded image of `w`×`h` pixels). */
function encode(source: unknown, w: number, h: number, opts: Required<PageImageOptions>) {
  const { createCanvas } = canvasModule();
  const out = (width: number, quality: number) => {
    const scale = Math.min(width / w, 2);
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = createCanvas(cw, ch);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(source, 0, 0, cw, ch);
    return { bytes: canvas.toBuffer('image/webp', quality), width: cw, height: ch };
  };
  const image = out(opts.width, opts.quality);
  const thumb = out(opts.thumbWidth, 70);
  return { image: image.bytes, thumb: thumb.bytes, width: image.width, height: image.height };
}

const resolve = (opts: PageImageOptions): Required<PageImageOptions> => ({ ...DEFAULTS, ...opts });

/** A PDF opened once for picture-making; close it when done. */
export interface PdfPages {
  count: number;
  /**
   * Draws one page. With an OCR engine, a page without a text layer (a scan) is read from its picture; its lines then
   * carry PDF points like a text page's.
   */
  render(index: number, ocr?: OcrEngine | null): Promise<RenderedPage>;
  close(): Promise<void>;
}

export async function openPdfPages(data: Uint8Array, options: PageImageOptions = {}): Promise<PdfPages> {
  const opts = resolve(options);
  const task = openPdf(data);
  const pdf = await task.promise;
  const { createCanvas } = canvasModule();
  return {
    count: pdf.numPages,
    async render(index: number, ocr?: OcrEngine | null): Promise<RenderedPage> {
      const page = await pdf.getPage(index + 1);
      try {
        const base = page.getViewport({ scale: 1 });
        // Render at the picture's final size (never past 4× the page, a guard against odd page boxes).
        const scale = Math.min(opts.width / base.width, 4);
        const viewport = page.getViewport({ scale });
        const w = Math.ceil(viewport.width);
        const h = Math.ceil(viewport.height);
        const canvas = createCanvas(w, h);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        const pictures = encode(canvas, w, h, { ...opts, width: w });
        let text: PageText = { width: round(base.width), height: round(base.height), lines: [] };
        let hasText = false;
        try {
          const data = await extractPage(page, index);
          hasText = textLength(data) >= MIN_TEXT_CHARS;
          text = {
            ...text,
            lines: data.lines.map((l) => ({
              t: l.text,
              x0: round(l.x0),
              x1: round(l.x1),
              y: round(l.y),
              s: round(l.size),
              ...(l.bold ? { b: true as const } : {}),
            })),
          };
        } catch {
          // A page whose text cannot be read still has its picture.
        }
        if (!hasText && ocr) {
          const read = await readWithOcr(ocr, canvas.toBuffer('image/png'), scale, index);
          if (read.length) {
            text = { ...text, lines: read };
            hasText = read.reduce((n, l) => n + l.t.length, 0) >= MIN_TEXT_CHARS;
          }
          return { ...pictures, hasText, ocr: true, text };
        }
        return { ...pictures, hasText, ocr: false, text };
      } finally {
        page.cleanup();
      }
    },
    async close() {
      await task.destroy();
    },
  };
}

/** A photo or scan of a page (JPG, PNG or WebP) → the same picture + thumbnail; it has no text layer. */
export async function renderImagePage(
  bytes: Uint8Array,
  options: PageImageOptions = {},
  ocr?: OcrEngine | null,
): Promise<RenderedPage> {
  const opts = resolve(options);
  const img = await canvasModule().loadImage(bytes);
  const pictures = encode(img, img.width, img.height, opts);
  if (!ocr) return { ...pictures, hasText: false, ocr: false, text: { width: 0, height: 0, lines: [] } };
  // A photo has no PDF points: its lines are in the photo's own pixels (scale 1).
  const lines = await readWithOcr(ocr, bytes, 1, 0);
  const chars = lines.reduce((n, l) => n + l.t.length, 0);
  return {
    ...pictures,
    hasText: chars >= MIN_TEXT_CHARS,
    ocr: true,
    text: { width: img.width, height: img.height, lines },
  };
}

/** OCR of one picture → text lines; a failed read is no text, never an error (the picture is still useful). */
async function readWithOcr(ocr: OcrEngine, png: Uint8Array, scale: number, index: number): Promise<PageTextLine[]> {
  try {
    const lines = buildLines(ocrItems(await ocr.recognize(png), scale), index);
    return lines.map((l) => ({
      t: l.text,
      x0: round(l.x0),
      x1: round(l.x1),
      y: round(l.y),
      s: round(l.size),
      ...(l.bold ? { b: true as const } : {}),
    }));
  } catch {
    return [];
  }
}

/** Page id within a group: `book-007`, `wb-023` (more digits when the group has 1000 pages or more). */
export const pageIdOf = (prefix: string, n: number, groupSize: number) =>
  `${prefix}-${String(n).padStart(Math.max(3, String(groupSize).length), '0')}`;

/** Recognised picture formats by their first bytes (never by the file name). */
export function imageKind(bytes: Uint8Array): 'jpeg' | 'png' | 'webp' | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return null;
}
