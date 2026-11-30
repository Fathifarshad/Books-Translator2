import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { fmtNum, languageName } from '../../lib/format';
import { useIsOwner } from '../auth/access';
import { pageUrl, useLessonBooks } from './api';
import { LessonsShell } from './LessonsShell';
import { IngestChip } from './parts';

/** «کتابخانهٔ من» of the lessons section: one card per textbook. */
export function LessonsLibraryPage() {
  const { t } = useTranslation();
  const isOwner = useIsOwner();
  const books = useLessonBooks();

  return (
    <LessonsShell>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">{t('lessons.library.title')}</h1>
          <p className="mt-1 text-sm text-muted">{t('lessons.library.subtitle')}</p>
        </div>
        {isOwner ? (
          <Link
            to="/lessons/new"
            className="sl-btn-primary ms-auto inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium"
            data-testid="add-lesson-book"
          >
            <Icon name="plus" size={16} />
            {t('lessons.library.add')}
          </Link>
        ) : null}
      </div>

      {books.isLoading ? <p className="text-sm text-muted">{t('lessons.library.loading')}</p> : null}
      {books.isError ? (
        <p className="sl-warning p-3 text-sm" role="alert">
          {t('lessons.errors.NETWORK')}
        </p>
      ) : null}

      {books.data && !books.data.length ? (
        <div
          className="rounded-xl border border-dashed border-border bg-surface p-10 text-center"
          data-testid="lessons-empty"
        >
          <Icon name="book" size={32} className="mx-auto text-muted" />
          <p className="mt-3 font-medium">{t('lessons.library.emptyTitle')}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">{t('lessons.library.emptyHint')}</p>
        </div>
      ) : null}

      <ul className="grid gap-4 sm:grid-cols-2" data-testid="lesson-books">
        {books.data?.map((b) => (
          <li key={b.slug}>
            <Link
              to={`/lessons/${b.slug}`}
              className="flex gap-4 rounded-xl border border-border bg-surface p-4 transition-colors hover:border-[var(--sl-primary)]"
            >
              <div className="flex h-28 w-20 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-panel">
                {b.cover ? (
                  <img
                    src={pageUrl(b.slug, b.cover, 'thumb')}
                    alt=""
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <Icon name="book" className="text-muted" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <span className="sl-badge">{b.badge}</span>
                <p className="mt-1.5 truncate text-base font-bold">
                  <bdi>{b.title}</bdi>
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {t('lessons.library.meta', { lang: languageName(b.targetLang), level: b.level })}
                </p>
                <p className="mt-2 text-xs text-muted">
                  {t('lessons.library.pages', { book: fmtNum(b.pages.book), workbook: fmtNum(b.pages.workbook) })}
                  {b.audioFiles ? ` · ${t('lessons.library.audio', { n: fmtNum(b.audioFiles) })}` : ''}
                </p>
                <div className="mt-2">
                  <IngestChip ingest={b.ingest} />
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </LessonsShell>
  );
}
