import type { SourceFormat, SourceKind } from './book';

/**
 * File rules for a textbook folder (ADR-049): names that are safe on every operating system, the order pages and
 * tracks come in, and which uploads a kind accepts. Nothing here touches the disk.
 */

/** Folder name for a book: ASCII letters, digits and dashes; a title in another script falls back to `book`. */
export function slugify(title: string): string {
  const ascii = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return ascii || 'book';
}

/** `slug`, or `slug-2`, `slug-3`… — the first one not taken. */
export function uniqueSlug(base: string, taken: (slug: string) => boolean): string {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!taken(candidate)) return candidate;
  }
}

/**
 * The stored file name of an upload: a short id plus the original name made safe (no folders, no spaces, ASCII).
 * The id keeps two uploads with the same name apart.
 */
export function storedFileName(id: string, original: string): string {
  const base = original.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const ext =
    dot > 0
      ? base
          .slice(dot + 1)
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 5)
      : '';
  const stem = slugify(dot > 0 ? base.slice(0, dot) : base).slice(0, 40);
  return `${id}-${stem}${ext ? `.${ext}` : ''}`;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** «page 2» before «page 10», «cd1-9» before «cd1-54». */
export const naturalCompare = (a: string, b: string) => collator.compare(a, b);

export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac'] as const;
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;

export const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/**
 * What an upload is, from its first bytes (PDF, pictures) or — for sound, whose containers vary — its extension;
 * null when the kind does not take it: pages are PDF or pictures, the CD is sound.
 */
export function detectFormat(kind: SourceKind, name: string, head: Uint8Array): SourceFormat | null {
  const ascii = String.fromCharCode(...head.slice(0, 12));
  if (kind === 'audio') return (AUDIO_EXTENSIONS as readonly string[]).includes(extensionOf(name)) ? 'audio' : null;
  if (ascii.startsWith('%PDF-')) return 'pdf';
  const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const png = head[0] === 0x89 && ascii.slice(1, 4) === 'PNG';
  const webp = ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
  return jpeg || png || webp ? 'image' : null;
}

/** «cd1-54» from a track's file name or a printed reference («CD 1 – 54», «cd1_54.mp3»); null when there is none. */
export function cdTrackOf(text: string): string | null {
  const m = /cd\s*[-_ ]?\s*(\d{1,2})\s*[-_–. ]\s*(?:piste|track|plage)?\s*(\d{1,3})/iu.exec(text);
  return m ? `cd${Number(m[1])}-${Number(m[2])}` : null;
}
