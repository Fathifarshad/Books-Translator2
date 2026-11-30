import type { SearchResults, SearchSide, StructureOp } from '@dozabaneh/core';
import {
  API_PREFIX,
  type AssistantEngine,
  type AudioFormat,
  type AudioKind,
  type AudioStatus,
  type BookBundle,
  type BookPdfRequest,
  type BookPdfStatus,
  type BookRecord,
  type Budget,
  type BudgetStatus,
  type ChatEvent,
  ChatEventSchema,
  type CoverAiStatus,
  type CoverBlurbResult,
  type CoverDesign,
  type CoverDesignView,
  type CoverFont,
  type CoverImage,
  type CoverPrint,
  type CoverPrintView,
  type CoverTemplate,
  type GlossaryKind,
  type PainterEngine,
  type PainterTestResult,
  type PainterUpdate,
  type PainterView,
  type ParentheticalPolicy,
  type PipelineEstimate,
  type PipelineStatus,
  type ProviderId,
  type ProviderModelInfo,
  type ProviderSettingsResponse,
  type ProviderTestResult,
  type ProviderUpdate,
  type ProviderView,
  type QaFlag,
  type QuizRequest,
  type QuizResult,
  type SummaryRequest,
  type TranslationSettings,
  type TranslationStatus,
  type TtsTestResult,
  type TtsUpdate,
  type TtsView,
  type TtsVoice,
  type TutorEngineInput,
} from '@dozabaneh/shared';

/**
 * Typed API client. The base URL is configurable (VITE_API_URL) for the mobile app; in development the Vite
 * server proxies /api to the local API, so the default is same-origin.
 */
export const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
export const apiUrl = (path: string) => `${API_BASE}${API_PREFIX}${path}`;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), {
      ...init,
      headers: {
        ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'NETWORK');
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as { error?: { code: string; details?: Record<string, unknown> } };
  if (!res.ok) throw new ApiError(res.status, body.error?.code ?? 'UNKNOWN', body.error?.details ?? {});
  return body as T;
}

export interface BookSummary {
  book: BookRecord;
  counter: { done: number; total: number };
  readable: number;
  /** Agent batches waiting for Claude Code (pending + leased). */
  agentPending?: number;
  fileName?: string;
  error?: string;
}

export interface GlossaryTermRow {
  id: string;
  bookId: string | null;
  srcLang: string;
  tgtLang: string;
  src: string;
  tgt: string;
  alternatives: string[];
  definition: string | null;
  kind: GlossaryKind;
  parenthetical: ParentheticalPolicy;
  status: 'proposed' | 'approved' | 'locked';
  occurrences: number;
  notes: string | null;
  confidence: number | null;
}

export type GlossaryTermInput = Partial<
  Pick<GlossaryTermRow, 'src' | 'tgt' | 'alternatives' | 'definition' | 'kind' | 'parenthetical' | 'status' | 'notes'>
>;

export interface RevisionRow {
  id: string;
  segmentId: string;
  lang: string;
  before: string | null;
  after: string;
  actor: 'engine' | 'user';
  reason: string | null;
  createdAt: string;
}

export interface TranslationView {
  segmentId: string;
  lang: string;
  text: string;
  status: TranslationStatus;
  version: number;
  suggestion: string | null;
}

export interface ReviewItem {
  segmentId: string;
  nodeId: string;
  location: string[];
  type: string;
  src: string;
  draft: string | null;
  final: string | null;
  status: TranslationStatus;
  flags: QaFlag[];
  confidence: number | null;
  note: string | null;
  suggestion: string | null;
  lastChange: { before: string | null; after: string; reason: string | null } | null;
}

export type ReviewAction = 'approve' | 'reject' | 'rerun' | 'accept_suggestion' | 'dismiss_suggestion';

export interface ExtractionReport {
  stats: {
    pages: number;
    pagesWithoutText: number;
    ocrPages?: number;
    words: number;
    chapters: number;
    sections: number;
    segments: number;
    mergedContinuations: number;
    dehyphenated: number;
    removedHeaderFooterLines: number;
    paragraphs: number;
    suspectedBreaks: number;
    suspectedBreakRatio: number;
  };
  structureSource: 'outline' | 'contents' | 'headings';
  warnings: { code: string; message: string; pages?: number[] }[];
}

export interface BookDetail {
  book: BookRecord;
  fileName?: string | null;
  error?: string | null;
  ingest: { status: string; progress?: { done: number; total: number } | null; error?: string | null } | null;
}

export const api = {
  health: () => request<{ status: string; version: string }>('/health'),
  books: () => request<{ books: BookSummary[] }>('/books'),
  book: (id: string) => request<BookDetail>(`/books/${id}`),
  bundle: (id: string) => request<BookBundle>(`/books/${id}/bundle`),
  report: (id: string) =>
    request<{ report: ExtractionReport | null; status: string; error: string | null }>(`/books/${id}/report`),
  deleteBook: (id: string) => request<void>(`/books/${id}`, { method: 'DELETE' }),
  structure: (id: string, op: Omit<StructureOp, 'newNodeId'> | { op: 'confirm' }) =>
    request<{ bundle?: BookBundle; status?: string }>(`/books/${id}/structure`, {
      method: 'PATCH',
      body: JSON.stringify(op),
    }),
  search: (id: string, q: string, o: { sides: SearchSide[]; glossary: boolean; lang: string }) =>
    request<SearchResults>(
      `/books/${id}/search?${new URLSearchParams({ q, sides: o.sides.join(','), glossary: o.glossary ? '1' : '0', lang: o.lang })}`,
    ),
  patchBook: (id: string, body: { titles?: Record<string, string>; brief?: Record<string, string> }) =>
    request<{ book: BookRecord }>(`/books/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),

  // Pipeline (SPEC §13.3)
  pipeline: (id: string, lang: string) =>
    request<PipelineStatus>(`/books/${id}/pipeline?lang=${encodeURIComponent(lang)}`),
  estimate: (id: string, lang: string, settings: Partial<TranslationSettings>) =>
    request<PipelineEstimate>(`/books/${id}/pipeline/estimate`, {
      method: 'POST',
      body: JSON.stringify({ lang, settings }),
    }),
  startPipeline: (id: string, lang: string, settings: Partial<TranslationSettings>) =>
    request<PipelineStatus>(`/books/${id}/pipeline/start`, {
      method: 'POST',
      body: JSON.stringify({ lang, settings }),
    }),
  pipelineAction: (id: string, action: 'pause' | 'resume' | 'cancel', lang: string) =>
    request<PipelineStatus>(`/books/${id}/pipeline/${action}`, { method: 'POST', body: JSON.stringify({ lang }) }),
  prioritize: (id: string, nodeId: string, lang: string) =>
    request<{ moved: number }>(`/books/${id}/priority`, { method: 'POST', body: JSON.stringify({ nodeId, lang }) }),
  retryJob: (id: string, jobId: string) =>
    request<{ ok: boolean }>(`/books/${id}/jobs/${jobId}/retry`, { method: 'POST' }),

  // Glossary (SPEC §13.4)
  glossary: (id: string, lang: string) =>
    request<{ terms: GlossaryTermRow[] }>(`/books/${id}/glossary?lang=${encodeURIComponent(lang)}`),
  createTerm: (id: string, lang: string, term: GlossaryTermInput & { src: string; tgt: string }) =>
    request<{ term: GlossaryTermRow }>(`/books/${id}/glossary`, {
      method: 'POST',
      body: JSON.stringify({ lang, ...term }),
    }),
  updateTerm: (id: string, termId: string, patch: GlossaryTermInput) =>
    request<{ term: GlossaryTermRow; changedEquivalent: boolean }>(`/books/${id}/glossary/${termId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteTerm: (id: string, termId: string) => request<void>(`/books/${id}/glossary/${termId}`, { method: 'DELETE' }),
  approveGlossary: (id: string, lang: string, ids?: string[]) =>
    request<{ approved: number }>(`/books/${id}/glossary/approve`, {
      method: 'POST',
      body: JSON.stringify(ids ? { lang, ids } : { lang }),
    }),
  applyTerm: (id: string, termId: string) =>
    request<{ segments: number }>(`/books/${id}/glossary/${termId}/apply`, { method: 'POST' }),
  /** Throw away the machine-made terms and build the glossary again with the engine chosen now. */
  rebuildGlossary: (id: string, lang: string) =>
    request<{ removed: number }>(`/books/${id}/glossary/rebuild`, {
      method: 'POST',
      body: JSON.stringify({ lang }),
    }),

  // Edits, history and review (SPEC §9.8, §13.5)
  /** `reason`: "undo", "edit" or the user's own short note (stored with the revision). */
  editTranslation: (segmentId: string, lang: string, text: string, reason = 'edit') =>
    request<{ translation: TranslationView }>(`/segments/${segmentId}/translation`, {
      method: 'PATCH',
      body: JSON.stringify({ lang, text, reason }),
    }),
  revisions: (segmentId: string, lang: string) =>
    request<{ revisions: RevisionRow[] }>(`/segments/${segmentId}/revisions?lang=${encodeURIComponent(lang)}`),
  reviewAction: (segmentId: string, lang: string, action: ReviewAction) =>
    request<{ translation: TranslationView }>(`/segments/${segmentId}/review`, {
      method: 'POST',
      body: JSON.stringify({ lang, action }),
    }),
  review: (id: string, lang: string, filter: 'flagged' | 'all' = 'flagged') =>
    request<{ lang: string; items: ReviewItem[] }>(
      `/books/${id}/review?lang=${encodeURIComponent(lang)}&filter=${filter}`,
    ),

  // Access from other devices (phone through `pnpm share`)
  me: () => request<{ role: 'owner' | 'reader' | null; local: boolean; passwordSet: boolean }>('/auth/me'),
  login: (password: string) =>
    request<{ role: 'reader' }>('/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),
  logout: () => request<{ ok: true }>('/auth/logout', { method: 'POST' }),
  accessSettings: () => request<{ passwordSet: boolean; publicUrl: string | null }>('/settings/access'),
  setAccessPassword: (password: string | null) =>
    request<{ passwordSet: boolean; publicUrl: string | null }>('/settings/access', {
      method: 'PUT',
      body: JSON.stringify({ password }),
    }),

  // AI engines (Phase 4): free providers, keys are write-only
  providers: () => request<ProviderSettingsResponse>('/settings/providers'),
  updateProvider: (id: ProviderId, patch: ProviderUpdate) =>
    request<ProviderView>(`/settings/providers/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),
  testProvider: (id: ProviderId) =>
    request<ProviderTestResult & { provider: ProviderView }>(`/settings/providers/${id}/test`, { method: 'POST' }),
  providerModels: (id: ProviderId) => request<{ models: ProviderModelInfo[] }>(`/settings/providers/${id}/models`),
  setAssistant: (engine: AssistantEngine) =>
    request<ProviderSettingsResponse['assistant']>('/settings/assistant', {
      method: 'PUT',
      body: JSON.stringify({ engine }),
    }),
  // Spending cap (ADR-043): stops only the engines charged per token
  budget: () => request<BudgetStatus>('/settings/budget'),
  setBudget: (budget: Budget) =>
    request<BudgetStatus>('/settings/budget', { method: 'PUT', body: JSON.stringify(budget) }),
  /** A piece of the section on screen, read by the voice source chosen in Settings; the sound comes back. */
  speak: async (text: string, lang: string, signal?: AbortSignal): Promise<Blob> => {
    const res = await fetch(apiUrl('/tts/speak'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        error?: { code: string; details?: Record<string, unknown> };
      };
      throw new ApiError(res.status, body.error?.code ?? 'UNKNOWN', body.error?.details ?? {});
    }
    return res.blob();
  },
  // Voice (SPEC §13.9): which source reads the book, and the recordings it produced
  tts: () => request<TtsView>('/settings/tts'),
  updateTts: (patch: TtsUpdate) => request<TtsView>('/settings/tts', { method: 'PUT', body: JSON.stringify(patch) }),
  ttsVoices: (lang: string) =>
    request<{ voices: TtsVoice[]; error?: string }>(`/settings/tts/voices?lang=${encodeURIComponent(lang)}`),
  testTts: (lang: string) =>
    request<TtsTestResult>(`/settings/tts/test?lang=${encodeURIComponent(lang)}`, { method: 'POST' }),
  audio: (bookId: string, kind: AudioKind, lang?: string) => {
    const params = new URLSearchParams({ kind });
    if (lang) params.set('lang', lang);
    return request<AudioStatus>(`/books/${bookId}/audio?${params.toString()}`);
  },
  startAudio: (bookId: string, kind: AudioKind, lang?: string, format?: AudioFormat) =>
    request<AudioStatus>(`/books/${bookId}/audio`, {
      method: 'POST',
      body: JSON.stringify({ kind, ...(lang ? { lang } : {}), ...(format ? { format } : {}) }),
    }),
  // «کتاب PDF» (ADR-046): the typeset book, its cover image, and the build that makes it
  bookPdf: (bookId: string, lang?: string) =>
    request<BookPdfStatus>(`/books/${bookId}/book-pdf${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`),
  startBookPdf: (bookId: string, body: BookPdfRequest) =>
    request<BookPdfStatus>(`/books/${bookId}/book-pdf`, { method: 'POST', body: JSON.stringify(body) }),
  uploadCover: (bookId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<BookPdfStatus>(`/books/${bookId}/cover`, { method: 'POST', body: form });
  },
  removeCover: (bookId: string) => request<BookPdfStatus>(`/books/${bookId}/cover`, { method: 'DELETE' }),
  // «استودیوی جلد» (ADR-048): the design, its images, fonts and templates
  coverDesign: (bookId: string, lang?: string) =>
    request<CoverDesignView>(`/books/${bookId}/cover-design${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`),
  saveCoverDesign: (bookId: string, design: CoverDesign, lang?: string) =>
    request<CoverDesignView>(`/books/${bookId}/cover-design`, {
      method: 'PUT',
      body: JSON.stringify({ design, ...(lang ? { lang } : {}) }),
    }),
  resetCoverDesign: (bookId: string, lang?: string) =>
    request<CoverDesignView>(`/books/${bookId}/cover-design${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`, {
      method: 'DELETE',
    }),
  uploadCoverImage: (bookId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<CoverImage>(`/books/${bookId}/cover-images`, { method: 'POST', body: form });
  },
  removeCoverImage: (bookId: string, imageId: string) =>
    request<CoverImage[]>(`/books/${bookId}/cover-images/${imageId}`, { method: 'DELETE' }),
  fonts: (refresh = false) => request<CoverFont[]>(`/fonts${refresh ? '?refresh=1' : ''}`),
  coverTemplates: () => request<CoverTemplate[]>('/cover-templates'),
  addCoverTemplate: (name: string, design: CoverDesign) =>
    request<CoverTemplate[]>('/cover-templates', { method: 'POST', body: JSON.stringify({ name, design }) }),
  removeCoverTemplate: (id: string) => request<CoverTemplate[]>(`/cover-templates/${id}`, { method: 'DELETE' }),
  // «جلد چاپخانه» (ADR-048, stage 3): paper, bleed, the back cover's blurb, ISBN, price, logo
  coverPrint: (bookId: string, lang?: string) =>
    request<CoverPrintView>(`/books/${bookId}/cover-print${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`),
  saveCoverPrint: (bookId: string, print: CoverPrint, lang?: string, back?: CoverDesign | null) =>
    request<CoverPrintView>(`/books/${bookId}/cover-print`, {
      method: 'PUT',
      body: JSON.stringify({ print, ...(lang ? { lang } : {}), ...(back !== undefined ? { back } : {}) }),
    }),
  coverBlurb: (bookId: string, body: { request?: string; lang?: string }) =>
    request<CoverBlurbResult>(`/books/${bookId}/cover-print/blurb`, { method: 'POST', body: JSON.stringify(body) }),
  // «طراحی خودکار جلد» (ADR-048, stage 2): rounds of AI designs and the illustrator that draws their pictures
  coverAi: (bookId: string, lang?: string) =>
    request<CoverAiStatus>(`/books/${bookId}/cover-ai${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`),
  startCoverAi: (bookId: string, body: { request: string; count?: number; lang?: string }) =>
    request<CoverAiStatus>(`/books/${bookId}/cover-ai`, { method: 'POST', body: JSON.stringify(body) }),
  repaintCoverAi: (bookId: string, optionId: string, lang?: string) =>
    request<CoverAiStatus>(
      `/books/${bookId}/cover-ai/${optionId}/repaint${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`,
      { method: 'POST' },
    ),
  painter: () => request<PainterView>('/settings/painter'),
  updatePainter: (patch: PainterUpdate) =>
    request<PainterView>('/settings/painter', { method: 'PUT', body: JSON.stringify(patch) }),
  testPainter: (engine: Exclude<PainterEngine, 'none'>) =>
    request<PainterTestResult>('/settings/painter/test', { method: 'POST', body: JSON.stringify({ engine }) }),
  controlAudio: (bookId: string, action: 'pause' | 'resume' | 'cancel', kind: AudioKind, lang?: string) =>
    request<AudioStatus>(`/books/${bookId}/audio/control`, {
      method: 'POST',
      body: JSON.stringify({ action, kind, ...(lang ? { lang } : {}) }),
    }),
  summary: (body: SummaryRequest) =>
    request<{ markdown: string; engine: ProviderId; model: string }>('/assist/summary', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  quiz: (body: QuizRequest) =>
    request<QuizResult & { engine: ProviderId; model: string }>('/assist/quiz', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

/** «نسخه‌ی آفلاین»: one HTML file with the book and a phone reader (downloaded by the browser). */
export function offlineExportUrl(bookId: string, lang?: string): string {
  return apiUrl(`/books/${bookId}/export/offline${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`);
}

/** All the chapters of a recording joined into one file. */
export function audioAllUrl(bookId: string, kind: AudioKind, lang?: string): string {
  const params = new URLSearchParams({ kind });
  if (lang) params.set('lang', lang);
  return apiUrl(`/books/${bookId}/audio/all?${params.toString()}`);
}

/** «فایل صوتی» (SPEC §13.9): the recording of a book, one file per chapter. */
export function audioTrackUrl(bookId: string, trackId: string, kind: AudioKind, lang?: string): string {
  const params = new URLSearchParams({ kind });
  if (lang) params.set('lang', lang);
  return apiUrl(`/books/${bookId}/audio/${trackId}?${params.toString()}`);
}

/** The finished book PDF (ADR-046). */
export function bookPdfFileUrl(bookId: string, lang?: string): string {
  return apiUrl(`/books/${bookId}/book-pdf/file${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`);
}

/** The uploaded cover image; `v` changes the URL after each upload so the browser does not show the old one. */
export function coverImageUrl(bookId: string, v: number): string {
  return apiUrl(`/books/${bookId}/cover?v=${v}`);
}

/** A cover image of the book (uploaded, or drawn by AI). */
export function coverImageFileUrl(bookId: string, imageId: string): string {
  return apiUrl(`/books/${bookId}/cover-images/${imageId}`);
}

/** The whole print sheet (back, spine, front) as the printer gets it; `v` makes the frame reload after a change. */
export function coverPrintPreviewUrl(bookId: string, lang: string | undefined, v: number): string {
  return apiUrl(`/books/${bookId}/cover-print/preview?${lang ? `lang=${encodeURIComponent(lang)}&` : ''}v=${v}`);
}

/** The sheet as one PDF page. */
export function coverPrintPdfUrl(bookId: string, lang?: string): string {
  return apiUrl(`/books/${bookId}/cover-print/pdf${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`);
}

/** The front cover as a picture (shop size, social square, print resolution), PNG or JPG. */
export function coverImageDownloadUrl(
  bookId: string,
  lang: string | undefined,
  preset: 'shop' | 'square' | 'print',
  format: 'png' | 'jpg',
): string {
  return apiUrl(
    `/books/${bookId}/cover-image?${lang ? `lang=${encodeURIComponent(lang)}&` : ''}preset=${preset}&format=${format}`,
  );
}

/** The book standing in 3D (front, spine, pages) as a picture. */
export function coverMockupDownloadUrl(bookId: string, lang: string | undefined, format: 'png' | 'jpg'): string {
  return apiUrl(`/books/${bookId}/cover-mockup?${lang ? `lang=${encodeURIComponent(lang)}&` : ''}format=${format}`);
}

/** `@font-face` rules of every cover font (the browser loads a file only when a face is used). */
export const fontsCssUrl = () => apiUrl('/fonts.css');

/** The cover as it will be printed, for the live preview. */
export function coverPreviewUrl(
  bookId: string,
  o: { theme: string; cover: string; coverText: boolean; role: string; name: string; title: string; v: number },
): string {
  const params = new URLSearchParams({
    theme: o.theme,
    cover: o.cover,
    coverText: o.coverText ? '1' : '0',
    role: o.role,
    name: o.name,
    title: o.title,
    v: String(o.v),
  });
  return apiUrl(`/books/${bookId}/book-pdf/cover-preview?${params.toString()}`);
}

/** «گرفتن خروجی» (SPEC §13.8): Markdown, Word, or the printable page the browser saves as a PDF. */
export type ExportFormat = 'markdown' | 'markdown.txt' | 'word' | 'print' | 'offline';
export type ExportMode = 'target' | 'bilingual';

export function exportUrl(bookId: string, format: ExportFormat, mode: ExportMode = 'target', lang?: string): string {
  const params = new URLSearchParams();
  if (lang) params.set('lang', lang);
  if (mode !== 'target') params.set('mode', mode);
  const query = params.toString();
  return apiUrl(`/books/${bookId}/export/${format}${query ? `?${query}` : ''}`);
}

/** «فایل سوتی» (ADR-045): the corrections of the edit pass as a Word table, a CSV for Excel, or Markdown. */
export function errataUrl(bookId: string, format: 'word' | 'csv' | 'markdown', lang?: string): string {
  const params = new URLSearchParams({ format });
  if (lang) params.set('lang', lang);
  return apiUrl(`/books/${bookId}/export/errata?${params.toString()}`);
}

/** Full-page navigation target of «اتصال با یک کلیک» (OpenRouter's authorization page, then back here). */
export function openRouterConnectUrl(returnTo: string): string {
  return apiUrl(`/settings/providers/openrouter/connect?return=${encodeURIComponent(returnTo)}`);
}

/** Streams a tutor answer from the API (SSE over a POST); yields validated ChatEvents. */
export async function* streamTutor(input: TutorEngineInput, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  let res: Response;
  try {
    res = await fetch(apiUrl('/assist/tutor'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(input),
      signal,
    });
  } catch {
    if (signal.aborted) return;
    yield { type: 'error', code: 'NETWORK', message: 'network', retryable: true };
    return;
  }
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
    const code =
      res.status === 400
        ? 'CONTEXT_TOO_LONG'
        : res.status === 409
          ? 'NO_ENGINE'
          : res.status === 429
            ? 'RATE_LIMIT'
            : 'UNKNOWN';
    const detail = [res.status, body.error?.code, body.error?.message].filter(Boolean).join(' ');
    yield { type: 'error', code, message: detail, retryable: code === 'UNKNOWN' };
    return;
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let end = buffer.indexOf('\n\n');
    while (end !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf('\n\n');
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (!data) continue;
      let json: unknown;
      try {
        json = JSON.parse(data);
      } catch {
        continue;
      }
      const parsed = ChatEventSchema.safeParse(json);
      if (parsed.success) yield parsed.data;
    }
  }
}

/** Upload with progress (XHR, since fetch has no upload progress events). */
/**
 * Uploads a PDF. `langs` says what the book is: its language and the language to make of it — the same language
 * twice means «edit, don't translate» (ADR-045); without it the server's defaults apply.
 */
export function uploadBook(
  file: File,
  onProgress: (ratio: number) => void,
  langs?: { sourceLang: string; targetLang: string },
): Promise<{ bookId: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const query = langs ? `?${new URLSearchParams(langs).toString()}` : '';
    xhr.open('POST', apiUrl(`/books${query}`));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK'));
    xhr.onload = () => {
      let body: { bookId?: string; error?: { code: string; details?: Record<string, unknown> } } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON error page
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.bookId) resolve({ bookId: body.bookId });
      else reject(new ApiError(xhr.status, body.error?.code ?? 'UNKNOWN', body.error?.details ?? {}));
    };
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export type BookEvent =
  | { type: 'progress'; stage: string; done: number; total: number; ocrPages?: number }
  | { type: 'job'; jobId: string; stage: string; status: string; error?: string }
  | { type: 'book'; status: string }
  | { type: 'segment'; lang: string; ids: string[] }
  | { type: 'pipeline'; lang: string }
  | { type: 'agent'; pending: number; leased: number }
  | { type: 'glossary'; lang: string };

const EVENT_TYPES: BookEvent['type'][] = ['progress', 'job', 'book', 'segment', 'pipeline', 'agent', 'glossary'];

/** Live updates for one book over SSE; reconnects automatically (EventSource). */
export function subscribeBookEvents(bookId: string, onEvent: (e: BookEvent) => void): () => void {
  const source = new EventSource(apiUrl(`/books/${bookId}/events`));
  const handler = (m: MessageEvent<string>) => {
    try {
      onEvent(JSON.parse(m.data) as BookEvent);
    } catch {
      // ignore malformed events
    }
  };
  for (const type of EVENT_TYPES) source.addEventListener(type, handler as EventListener);
  return () => source.close();
}
