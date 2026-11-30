import type {
  BookMapEdit,
  LessonBook,
  LessonBookInput,
  LessonBookSummary,
  LessonBookUpdate,
  SourceFile,
  SourceKind,
} from '@dozabaneh/lessons';
import { useQuery } from '@tanstack/react-query';
import { ApiError, apiUrl, request } from '../../lib/api';

/** «درسنامه آموزشی» API (ADR-049). */
const BASE = '/lessons/books';

/** A map proposal running in the background (phase 2). */
export interface MapJob {
  state: 'running' | 'failed';
  engine: string;
  startedAt: string;
  error?: string;
}

/** A book as the server shows it: with the live map proposal. */
export type LessonBookView = LessonBook & { mapJob: MapJob | null };

export interface MapEngineOption {
  id: string;
  ready: boolean;
  model?: string;
}

export const lessonsKey = ['lessons', 'books'] as const;
export const lessonBookKey = (slug: string) => ['lessons', 'book', slug] as const;

export const lessonsApi = {
  list: () => request<{ books: LessonBookSummary[] }>(BASE).then((r) => r.books),
  get: (slug: string) => request<{ book: LessonBookView }>(`${BASE}/${slug}`).then((r) => r.book),
  create: (input: LessonBookInput) =>
    request<{ book: LessonBookView }>(BASE, { method: 'POST', body: JSON.stringify(input) }).then((r) => r.book),
  update: (slug: string, change: LessonBookUpdate) =>
    request<{ book: LessonBookView }>(`${BASE}/${slug}`, { method: 'PATCH', body: JSON.stringify(change) }).then(
      (r) => r.book,
    ),
  remove: (slug: string) => request<void>(`${BASE}/${slug}`, { method: 'DELETE' }),
  removeSource: (slug: string, id: string) =>
    request<{ book: LessonBookView }>(`${BASE}/${slug}/sources/${id}`, { method: 'DELETE' }).then((r) => r.book),
  startIngest: (slug: string) =>
    request<{ book: LessonBookView }>(`${BASE}/${slug}/ingest`, { method: 'POST' }).then((r) => r.book),
  cancelIngest: (slug: string) =>
    request<{ book: LessonBookView }>(`${BASE}/${slug}/ingest/cancel`, { method: 'POST' }).then((r) => r.book),
  mapEngines: () => request<{ engines: MapEngineOption[]; default: string }>('/lessons/map-engines'),
  suggestMap: (slug: string, engine: string, replace = false) =>
    request<{ book: LessonBookView }>(`${BASE}/${slug}/map/suggest`, {
      method: 'POST',
      body: JSON.stringify({ engine, replace }),
    }).then((r) => r.book),
  saveMap: (slug: string, map: BookMapEdit) =>
    request<{ book: LessonBookView }>(`${BASE}/${slug}/map`, { method: 'PUT', body: JSON.stringify(map) }).then(
      (r) => r.book,
    ),
  approveMap: (slug: string) =>
    request<{ book: LessonBookView }>(`${BASE}/${slug}/map/approve`, { method: 'POST' }).then((r) => r.book),
  reopenMap: (slug: string) =>
    request<{ book: LessonBookView }>(`${BASE}/${slug}/map/reopen`, { method: 'POST' }).then((r) => r.book),
};

/** A CD track of the book (served with byte ranges). */
export const audioUrl = (slug: string, id: string) => apiUrl(`${BASE}/${slug}/audio/${id}`);

/** Address of a page picture: `pageUrl(slug, 'book-038')`, `pageUrl(slug, 'book-038', 'thumb')`. */
export const pageUrl = (slug: string, id: string, size: 'full' | 'thumb' = 'full') =>
  apiUrl(`${BASE}/${slug}/pages/${size === 'thumb' ? 'thumbs/' : ''}${id}.webp`);

/** One file to the book's folder, with upload progress (fetch has none). */
export function uploadSource(
  slug: string,
  kind: SourceKind,
  file: File,
  onProgress: (ratio: number) => void,
): Promise<SourceFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl(`${BASE}/${slug}/sources/${kind}`));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK'));
    xhr.onload = () => {
      let body: { source?: SourceFile; error?: { code: string; details?: Record<string, unknown> } } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON error page
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.source) resolve(body.source);
      else reject(new ApiError(xhr.status, body.error?.code ?? 'UNKNOWN', body.error?.details ?? {}));
    };
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export function useLessonBooks() {
  return useQuery({
    queryKey: lessonsKey,
    queryFn: lessonsApi.list,
    refetchInterval: (q) => (q.state.data?.some((b) => b.ingest.state === 'running') ? 1500 : false),
  });
}

export function useLessonBook(slug: string) {
  return useQuery({
    queryKey: lessonBookKey(slug),
    queryFn: () => lessonsApi.get(slug),
    refetchInterval: (q) =>
      q.state.data?.ingest.state === 'running' || q.state.data?.mapJob?.state === 'running' ? 1000 : false,
  });
}

/** Error codes the lessons screens explain; anything else is «UNKNOWN». */
const KNOWN = new Set([
  'NOT_PAGES',
  'NOT_AUDIO',
  'FILE_TOO_LARGE',
  'NETWORK',
  'BOOK_NOT_FOUND',
  'INGEST_RUNNING',
  'RENDER_FAILED',
  'RENDER_TIMEOUT',
  'MAP_APPROVED',
  'MAP_EMPTY',
  'MAP_FAILED',
  'NOTHING_DETECTED',
  'ENGINE_NOT_READY',
  'NO_PAGES',
]);
export const errorCode = (err: unknown) => (err instanceof ApiError && KNOWN.has(err.code) ? err.code : 'UNKNOWN');
