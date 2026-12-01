import type { LessonStateName } from '@dozabaneh/lessons';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { fmtNum, uiDigits } from '../../lib/format';
import { useIsOwner } from '../auth/access';
import type { LessonBookView } from './api';
import { BuildControls } from './BuildControls';

/**
 * «خانهٔ کتاب» (BRAND_GUIDE §5.1): the units and their lessons as cards in two columns — number in a blue square,
 * Persian title, the book's title in grey, state — and the pages outside the lessons. Before a map exists it invites
 * the owner to make one.
 */
export function BookHome({ book }: { book: LessonBookView }) {
  const { t } = useTranslation();
  const isOwner = useIsOwner();
  const map = book.map;
  const ready = book.ingest.state === 'done' && book.pages.length > 0;

  if (!map) {
    return (
      <section className="rounded-xl border border-border bg-surface p-5" data-testid="map-cta">
        <h2 className="text-lg font-bold">{t('lessons.home.noMapTitle')}</h2>
        <p className="mt-1 text-sm text-muted">
          {ready ? t('lessons.home.noMapHint') : t('lessons.home.noMapNeedPages')}
        </p>
        {isOwner && ready ? (
          <Link
            to={`/lessons/${book.slug}/map`}
            className="sl-btn-primary mt-3 inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium"
            data-testid="open-map"
          >
            <Icon name="layers" size={16} />
            {t('lessons.home.makeMap')}
          </Link>
        ) : null}
      </section>
    );
  }

  const approved = map.status === 'approved';
  return (
    <section className="space-y-6" data-testid="book-home">
      <div className="flex flex-wrap items-center gap-3">
        {!approved ? (
          <p className="sl-warning flex-1 p-3 text-sm" data-testid="map-draft-note">
            {t('lessons.home.draftNote')}
          </p>
        ) : null}
        {isOwner ? (
          <Link
            to={`/lessons/${book.slug}/map`}
            className="ms-auto inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm hover:border-[var(--sl-primary)]"
            data-testid="open-map"
          >
            <Icon name="layers" size={16} />
            {approved ? t('lessons.home.editMap') : t('lessons.home.reviewMap')}
          </Link>
        ) : null}
      </div>

      {approved && isOwner ? (
        <div className="rounded-xl border border-border bg-surface p-4" data-testid="build-all">
          <p className="mb-2 font-bold">{t('lessons.build.allTitle')}</p>
          <BuildControls book={book} />
        </div>
      ) : null}

      {map.extras.some((e) => e.kind === 'first_steps') ? (
        <div className="sl-success flex items-center gap-3 p-4" data-testid="first-steps">
          <span className="inline-flex size-9 items-center justify-center rounded-lg bg-[var(--sl-ready)] text-white">
            {uiDigits('0')}
          </span>
          <div>
            <p className="font-bold">{t('lessons.home.firstSteps')}</p>
            <p className="text-sm text-muted">{t('lessons.home.firstStepsHint')}</p>
          </div>
        </div>
      ) : null}

      {map.units.map((unit) => (
        <div key={unit.id}>
          <h2 className="mb-3 flex flex-wrap items-baseline gap-2">
            <span className="rounded-md bg-[var(--sl-primary)] px-2 py-0.5 text-sm font-bold text-[var(--sl-on-primary)]">
              {t('lessons.home.unit', { n: fmtNum(unit.number) })}
            </span>
            <span className="text-lg font-bold">{unit.title.tr}</span>
            {unit.title.target ? (
              <bdi dir="ltr" lang={book.targetLang} className="sl-target text-sm text-muted">
                {unit.title.target}
              </bdi>
            ) : null}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2" data-testid="lesson-cards">
            {unit.lessons.map((lesson) => (
              <li key={lesson.id}>
                <Link
                  to={`/lessons/${book.slug}/l/${lesson.id}`}
                  className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3 transition-colors hover:border-[var(--sl-primary)]"
                >
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--sl-primary)] text-base font-bold text-[var(--sl-on-primary)]">
                    {fmtNum(lesson.number)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{lesson.title.tr || lesson.title.target}</span>
                    {lesson.title.target ? (
                      <bdi dir="ltr" lang={book.targetLang} className="sl-target block truncate text-sm text-muted">
                        {lesson.title.target}
                      </bdi>
                    ) : null}
                  </span>
                  <span className="flex flex-col items-end gap-1 text-xs">
                    <StateLabel state={book.lessonStates[lesson.id]?.state ?? 'none'} />
                    {lesson.tracks.length ? (
                      <span
                        className="inline-flex items-center gap-0.5 text-muted"
                        title={t('lessons.home.tracks', { n: fmtNum(lesson.tracks.length) })}
                      >
                        <Icon name="play" size={12} />
                        {fmtNum(lesson.tracks.length)}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

const STATE_COLOR: Record<LessonStateName, string> = {
  none: 'text-muted',
  queued: 'text-muted',
  building: 'text-[var(--sl-building)]',
  draft: 'text-[var(--sl-draft)]',
  ready: 'text-[var(--sl-ready)]',
  failed: 'text-danger',
  interrupted: 'text-[var(--sl-draft)]',
};

/** «آماده» · «پیش‌نویس» · «در حال ساخت» … — a word, never colour alone (BRAND_GUIDE §10). */
function StateLabel({ state }: { state: LessonStateName }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-flex items-center gap-1 ${STATE_COLOR[state]}`} data-testid="lesson-state">
      {state === 'building' ? (
        <span className="size-2.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
      ) : null}
      {t(`lessons.build.state.${state}`)}
    </span>
  );
}
