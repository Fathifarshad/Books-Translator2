import { type LessonBook, needsIngest, type PageEntry, type SourceKind } from '@dozabaneh/lessons';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { Icon } from '../../components/Icon';
import { IconButton, ProgressBar } from '../../components/ui';
import { fmtNum, languageName } from '../../lib/format';
import { useIsOwner } from '../auth/access';
import { errorCode, type LessonBookView, lessonBookKey, lessonsApi, lessonsKey, pageUrl, useLessonBook } from './api';
import { BookHome } from './BookHome';
import { FileDrop } from './FileDrop';
import { LessonsShell } from './LessonsShell';
import { IngestChip, UploadProgress, useFileSize } from './parts';
import { type UploadFailure, useUploader } from './uploads';

type PagedKind = 'book' | 'workbook';

/** A textbook's own page (phase 1): drawing its pages, its files, and the page pictures. */
export function LessonBookPage() {
  const { t } = useTranslation();
  const { slug = '' } = useParams();
  const query = useLessonBook(slug);
  const book = query.data;

  return (
    <LessonsShell
      crumbs={
        <>
          <Link to="/lessons" className="hover:underline">
            {t('lessons.library.title')}
          </Link>
          {book ? (
            <>
              {' / '}
              <bdi>{book.title}</bdi>
            </>
          ) : null}
        </>
      }
    >
      {query.isLoading ? <p className="text-sm text-muted">{t('lessons.library.loading')}</p> : null}
      {query.isError ? (
        <p className="sl-warning p-3 text-sm" role="alert">
          {t(`lessons.errors.${errorCode(query.error)}`)}
        </p>
      ) : null}
      {book ? <BookView book={book} /> : null}
    </LessonsShell>
  );
}

function BookView({ book }: { book: LessonBookView }) {
  const { t } = useTranslation();
  const isOwner = useIsOwner();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <div>
          <span className="sl-badge">{book.badge}</span>
          <h1 className="mt-2 text-2xl font-extrabold">
            <bdi>{book.title}</bdi>
          </h1>
          <p className="mt-1 text-sm text-muted">
            {t('lessons.library.meta', { lang: languageName(book.targetLang), level: book.level })}
            {' · '}
            {t('lessons.book.explainIn', { lang: languageName(book.explainLang) })}
          </p>
        </div>
        {isOwner ? <DeleteBook book={book} /> : null}
      </div>
      <BookHome book={book} />
      <details className="group rounded-xl border border-border bg-panel" open={!book.map} data-testid="book-manage">
        <summary className="cursor-pointer list-none px-5 py-3 font-bold">
          <span className="inline-flex items-center gap-2">
            <Icon name="chevronDown" size={16} className="transition-transform group-open:rotate-180" />
            {t('lessons.book.manage')}
          </span>
        </summary>
        <div className="space-y-6 px-4 pb-4">
          {isOwner ? <IngestCard book={book} /> : null}
          <PagesBrowser book={book} />
          {isOwner ? <SourcesCard book={book} /> : null}
        </div>
      </details>
    </div>
  );
}

function useRefresh(slug: string) {
  const queryClient = useQueryClient();
  return (book?: LessonBook) => {
    if (book) queryClient.setQueryData(lessonBookKey(slug), book);
    void queryClient.invalidateQueries({ queryKey: lessonBookKey(slug) });
    void queryClient.invalidateQueries({ queryKey: lessonsKey });
  };
}

function IngestCard({ book }: { book: LessonBookView }) {
  const { t } = useTranslation();
  const refresh = useRefresh(book.slug);
  const [error, setError] = useState<string | null>(null);
  const { ingest } = book;
  const run = (fn: () => Promise<LessonBook>) => {
    setError(null);
    fn()
      .then(refresh)
      .catch((err) => setError(t(`lessons.errors.${errorCode(err)}`)));
  };
  const noText = book.pages.filter((p) => !p.hasText && !p.failed).length;
  const ocrPages = book.pages.filter((p) => p.ocr && p.hasText).length;
  const failed = book.pages.filter((p) => p.failed).length;
  const pending = needsIngest(book);
  const paged = book.sources.some((s) => s.kind !== 'audio');

  return (
    <section className="rounded-xl border border-border bg-surface p-5" data-testid="ingest-card">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold">{t('lessons.ingest.title')}</h2>
        <IngestChip ingest={ingest} />
        <div className="ms-auto flex gap-2">
          {ingest.state === 'running' ? (
            <button
              type="button"
              className="rounded-lg border border-border bg-surface px-3 py-1.5 text-sm hover:border-danger hover:text-danger"
              onClick={() => run(() => lessonsApi.cancelIngest(book.slug))}
              data-testid="ingest-cancel"
            >
              {t('lessons.ingest.cancel')}
            </button>
          ) : pending && paged ? (
            <button
              type="button"
              className="sl-btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium"
              onClick={() => run(() => lessonsApi.startIngest(book.slug))}
              data-testid="ingest-start"
            >
              <Icon name="image" size={16} />
              {ingest.state === 'idle' ? t('lessons.ingest.start') : t('lessons.ingest.resume')}
            </button>
          ) : null}
        </div>
      </div>
      {ingest.state === 'running' ? (
        <div className="mt-4" role="status">
          <ProgressBar value={ingest.total ? ingest.done / ingest.total : 0} label={t('lessons.ingest.title')} />
          <p className="mt-2 text-xs text-muted">{t('lessons.ingest.runningHint')}</p>
        </div>
      ) : null}
      <p className="mt-3 text-sm text-muted">
        {!paged
          ? t('lessons.ingest.noFiles')
          : ingest.state === 'failed'
            ? t(`lessons.errors.${ingest.error ?? 'RENDER_FAILED'}`)
            : ingest.state === 'interrupted'
              ? t('lessons.ingest.interruptedHint')
              : ingest.state === 'canceled'
                ? t('lessons.ingest.canceledHint')
                : ingest.state === 'done' && !pending
                  ? t('lessons.ingest.doneHint', { n: fmtNum(book.pages.length) })
                  : pending && ingest.state === 'done'
                    ? t('lessons.ingest.newFilesHint')
                    : null}
      </p>
      {ingest.state === 'done' && noText ? (
        <div className="sl-warning mt-3 flex flex-wrap items-center gap-3 p-3 text-sm" data-testid="no-text-warning">
          <span className="flex-1">
            {book.ocrAvailable
              ? t('lessons.ingest.noTextOcr', { n: fmtNum(noText) })
              : t('lessons.ingest.noTextWarning', { n: fmtNum(noText) })}
          </span>
          {book.ocrAvailable ? (
            <button
              type="button"
              onClick={() => run(() => lessonsApi.startIngest(book.slug))}
              className="sl-btn-primary rounded-lg px-3 py-1.5 text-sm font-medium"
              data-testid="ingest-ocr"
            >
              {t('lessons.ingest.readScans')}
            </button>
          ) : null}
        </div>
      ) : null}
      {ingest.state === 'done' && ocrPages ? (
        <p className="mt-2 text-xs text-muted" data-testid="ocr-note">
          {t('lessons.ingest.ocrNote', { n: fmtNum(ocrPages) })}
        </p>
      ) : null}
      {failed ? (
        <p className="mt-2 text-sm text-danger">{t('lessons.ingest.failedPages', { n: fmtNum(failed) })}</p>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function PagesBrowser({ book }: { book: LessonBook }) {
  const { t } = useTranslation();
  const kinds = (['book', 'workbook'] as PagedKind[]).filter((k) => book.pages.some((p) => p.kind === k));
  const [kind, setKind] = useState<PagedKind>('book');
  const [open, setOpen] = useState<number | null>(null);
  const active = kinds.includes(kind) ? kind : (kinds[0] ?? 'book');
  const pages = book.pages.filter((p) => p.kind === active);
  if (!kinds.length) return null;

  return (
    <section className="rounded-xl border border-border bg-surface p-5" data-testid="pages-browser">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="me-2 text-lg font-bold">{t('lessons.pages.title')}</h2>
        <div role="tablist" className="flex gap-1">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={k === active}
              onClick={() => setKind(k)}
              className={`rounded-lg border px-3 py-1 text-sm ${
                k === active
                  ? 'border-transparent bg-[var(--sl-primary)] text-[var(--sl-on-primary)]'
                  : 'border-border bg-surface text-muted hover:text-text'
              }`}
            >
              {t(`lessons.pages.${k}`, { n: fmtNum(book.pages.filter((p) => p.kind === k).length) })}
            </button>
          ))}
        </div>
      </div>
      <ul className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-8" data-testid="page-thumbs">
        {pages.map((p, i) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => setOpen(i)}
              className="group block w-full text-center"
              aria-label={t('lessons.pages.open', { label: pageLabel(t, p) })}
            >
              <span className="block aspect-[3/4] overflow-hidden rounded-md border border-border bg-panel group-hover:border-[var(--sl-primary)]">
                {p.failed ? (
                  <Icon name="warning" className="m-auto mt-8 text-danger" />
                ) : (
                  <img
                    src={pageUrl(book.slug, p.id, 'thumb')}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                )}
              </span>
              <span className="mt-1 block text-xs text-muted">
                {fmtNum(p.n)}
                {!p.hasText && !p.failed ? (
                  <span title={t('lessons.pages.noText')}> · {t('lessons.pages.scan')}</span>
                ) : p.ocr ? (
                  <span title={t('lessons.pages.ocrTitle')}> · OCR</span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open !== null && pages[open] ? (
        <PageViewer slug={book.slug} pages={pages} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      ) : null}
    </section>
  );
}

const pageLabel = (t: (k: string, o?: Record<string, unknown>) => string, p: PageEntry) =>
  t(`lessons.pages.label.${p.kind}`, { n: fmtNum(p.n) });

/** One page large, with the previous/next page and the keyboard (← → Esc), BRAND_GUIDE §10. */
function PageViewer({
  slug,
  pages,
  index,
  onIndex,
  onClose,
}: {
  slug: string;
  pages: PageEntry[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const page = pages[index] as PageEntry;
  const rtl = i18n.dir() === 'rtl';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      // In an RTL page the next page is the one towards the line end (ArrowLeft).
      const next = rtl ? 'ArrowLeft' : 'ArrowRight';
      const prev = rtl ? 'ArrowRight' : 'ArrowLeft';
      if (e.key === next && index < pages.length - 1) onIndex(index + 1);
      if (e.key === prev && index > 0) onIndex(index - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, pages.length, onIndex, onClose, rtl]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={pageLabel(t, page)}
      className="fixed inset-0 z-50 flex flex-col bg-black/80 p-4"
      data-testid="page-viewer"
    >
      <div className="mx-auto flex w-full max-w-4xl items-center gap-2 text-white">
        <span className="text-sm font-medium">{pageLabel(t, page)}</span>
        {!page.hasText ? <span className="text-xs opacity-80">· {t('lessons.pages.noText')}</span> : null}
        <span className="ms-auto flex gap-1">
          <IconButton
            icon="chevronBack"
            label={t('lessons.pages.prev')}
            disabled={index === 0}
            onClick={() => onIndex(index - 1)}
            className="text-white hover:bg-white/10 hover:text-white rtl:-scale-x-100"
          />
          <IconButton
            icon="chevronForward"
            label={t('lessons.pages.next')}
            disabled={index === pages.length - 1}
            onClick={() => onIndex(index + 1)}
            className="text-white hover:bg-white/10 hover:text-white rtl:-scale-x-100"
          />
          <IconButton
            icon="close"
            label={t('lessons.pages.close')}
            onClick={onClose}
            className="text-white hover:bg-white/10 hover:text-white"
          />
        </span>
      </div>
      <div className="mx-auto mt-3 min-h-0 w-full max-w-4xl flex-1 overflow-auto rounded-lg bg-white">
        <img src={pageUrl(slug, page.id)} alt={pageLabel(t, page)} className="mx-auto block w-full" />
      </div>
    </div>
  );
}

function SourcesCard({ book }: { book: LessonBook }) {
  const { t } = useTranslation();
  const size = useFileSize();
  const refresh = useRefresh(book.slug);
  const uploader = useUploader();
  const [failures, setFailures] = useState<UploadFailure[]>([]);
  const [error, setError] = useState<string | null>(null);
  const running = book.ingest.state === 'running';

  const add = async (kind: SourceKind, files: File[]) => {
    setError(null);
    const failed = await uploader.send(
      book.slug,
      files.map((file) => ({ kind, file })),
    );
    setFailures(failed);
    refresh();
  };
  const remove = (id: string) =>
    lessonsApi
      .removeSource(book.slug, id)
      .then(refresh)
      .catch((err) => setError(t(`lessons.errors.${errorCode(err)}`)));

  return (
    <section className="rounded-xl border border-border bg-surface p-5" data-testid="sources-card">
      <h2 className="text-lg font-bold">{t('lessons.sources.title')}</h2>
      <p className="mt-1 text-sm text-muted">{t('lessons.sources.hint')}</p>
      {(['book', 'workbook', 'audio'] as SourceKind[]).map((kind) => {
        const list = book.sources.filter((s) => s.kind === kind);
        return (
          <div key={kind} className="mt-4">
            <h3 className="text-sm font-bold">
              {t(`lessons.sources.${kind}`)} <span className="font-normal text-muted">({fmtNum(list.length)})</span>
            </h3>
            {list.length ? (
              <ul className="mt-2 max-h-60 divide-y divide-border overflow-auto rounded-lg border border-border">
                {list.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                    <bdi dir="ltr" className="min-w-0 flex-1 truncate">
                      {s.name}
                    </bdi>
                    <span className="text-xs text-muted">{size(s.size)}</span>
                    <IconButton
                      icon="trash"
                      size={14}
                      label={t('lessons.sources.remove')}
                      disabled={running}
                      onClick={() => void remove(s.id)}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {(['book', 'workbook', 'audio'] as SourceKind[]).map((kind) => (
          <FileDrop
            key={kind}
            kind={kind}
            compact
            disabled={Boolean(uploader.state)}
            onFiles={(f) => void add(kind, f)}
          />
        ))}
      </div>
      {uploader.state ? <UploadProgress state={uploader.state} /> : null}
      {failures.length ? (
        <ul className="sl-warning mt-3 list-disc p-3 ps-8 text-xs" role="alert">
          {failures.map((f) => (
            <li key={f.name}>
              <bdi>{f.name}</bdi> — {t(`lessons.errors.${f.code}`)}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function DeleteBook({ book }: { book: LessonBook }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className="ms-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-muted hover:bg-danger-soft hover:text-danger"
        data-testid="delete-lesson-book"
      >
        <Icon name="trash" size={16} />
        {t('lessons.book.delete')}
      </button>
    );
  return (
    <div className="sl-warning ms-auto flex flex-wrap items-center gap-2 p-2 text-sm" role="alert">
      {t('lessons.book.deleteConfirm')}
      <button
        type="button"
        className="rounded-lg bg-danger px-3 py-1 text-sm text-white"
        onClick={() =>
          void lessonsApi.remove(book.slug).then(async () => {
            await queryClient.invalidateQueries({ queryKey: lessonsKey });
            navigate('/lessons');
          })
        }
        data-testid="delete-lesson-book-confirm"
      >
        {t('lessons.book.deleteYes')}
      </button>
      <button type="button" className="rounded-lg px-3 py-1 text-sm" onClick={() => setAsking(false)}>
        {t('lessons.book.deleteNo')}
      </button>
    </div>
  );
}
