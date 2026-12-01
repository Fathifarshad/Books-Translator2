import {
  findLesson,
  type LessonBook,
  type MapLesson,
  matchTrack,
  type PageEntry,
  sortTracks,
} from '@dozabaneh/lessons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, type PointerEvent, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/ui';
import { fmtNum } from '../../lib/format';
import { useIsOwner } from '../auth/access';
import { errorCode, type LessonBookView, lessonsApi, pageUrl, useLessonBook } from './api';
import { BuildControls } from './BuildControls';
import { LessonsShell } from './LessonsShell';
import { LessonView } from './renderer/LessonView';
import { TrackPlayer } from './TrackPlayer';

/** Share of the width the lesson takes next to the book page (BRAND_GUIDE §5.2: 55 / 45). */
const DEFAULT_SPLIT = 55;
const SPLIT_KEY = 'lessons.split';

/**
 * A lesson (BRAND_GUIDE §5.2): the lesson on one side, the book's pages on the other — tabs per page, zoom, a picture
 * that stays in view, «open in a new window». Phase 2 shows the lesson's goals and its CD tracks; the lesson itself
 * is built in phase 3.
 */
export function LessonPage() {
  const { t } = useTranslation();
  const { slug = '', lessonId = '' } = useParams();
  const query = useLessonBook(slug);
  const book = query.data;
  const found = book?.map ? findLesson(book.map, lessonId) : null;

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
              <Link to={`/lessons/${slug}`} className="hover:underline">
                <bdi>{book.title}</bdi>
              </Link>
            </>
          ) : null}
          {found
            ? ` / ${t('lessons.lesson.crumb', { unit: fmtNum(found.unit.number), n: fmtNum(found.number) })}`
            : null}
        </>
      }
    >
      {query.isError ? (
        <p className="sl-warning p-3 text-sm" role="alert">
          {t(`lessons.errors.${errorCode(query.error)}`)}
        </p>
      ) : null}
      {book && !found ? (
        <p className="sl-warning p-3 text-sm" role="alert">
          {t('lessons.lesson.notFound')}
        </p>
      ) : null}
      {book && found ? <SplitView book={book} lesson={found} /> : null}
    </LessonsShell>
  );
}

type FoundLesson = NonNullable<ReturnType<typeof findLesson>>;

function SplitView({ book, lesson }: { book: LessonBookView; lesson: FoundLesson }) {
  const { t } = useTranslation();
  const [split, setSplit] = useState(() => Number(localStorage.getItem(SPLIT_KEY)) || DEFAULT_SPLIT);
  const [showBook, setShowBook] = useState(true);
  const [pageId, setPageId] = useState<string | null>(null);
  const onPage = useCallback((id: string) => setPageId(id), []);
  const box = useRef<HTMLDivElement>(null);
  const keep = (v: number) => {
    const next = Math.min(75, Math.max(30, Math.round(v)));
    setSplit(next);
    localStorage.setItem(SPLIT_KEY, String(next));
  };
  // The lesson sits at the inline start (RTL: the far side): the divider's distance from that edge is its share.
  const onDrag = (e: PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!el || !(e.buttons & 1)) return;
    const rect = el.getBoundingClientRect();
    const rtl = getComputedStyle(el).direction === 'rtl';
    keep(((rtl ? rect.right - e.clientX : e.clientX - rect.left) / rect.width) * 100);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    if (e.key === 'ArrowLeft') keep(split + (rtl ? 5 : -5));
    if (e.key === 'ArrowRight') keep(split + (rtl ? -5 : 5));
  };

  return (
    <div ref={box} className="flex flex-col gap-4 lg:flex-row lg:items-start" data-testid="split-view">
      <div className="min-w-0 lg:shrink-0" style={showBook ? { flexBasis: `${split}%` } : { flexBasis: '100%' }}>
        <LessonContent book={book} lesson={lesson} onPage={onPage} />
      </div>
      {showBook ? (
        <>
          {/* biome-ignore lint/a11y/useSemanticElements: a focusable, draggable splitter, not a thematic break */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-valuenow={split}
            aria-valuemin={30}
            aria-valuemax={75}
            aria-label={t('lessons.lesson.resize')}
            tabIndex={0}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={onDrag}
            onKeyDown={onKey}
            className="hidden w-1.5 shrink-0 cursor-col-resize self-stretch rounded-full bg-border hover:bg-[var(--sl-primary)] lg:block"
          />
          <BookPanel
            book={book}
            lesson={lesson}
            pageId={pageId}
            onPageId={setPageId}
            onClose={() => setShowBook(false)}
          />
        </>
      ) : (
        <button
          type="button"
          onClick={() => setShowBook(true)}
          className="fixed bottom-4 end-4 z-10 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-2 text-sm shadow-[var(--shadow-popover)]"
          data-testid="show-book"
        >
          <Icon name="book" size={16} />
          {t('lessons.lesson.showBook')}
        </button>
      )}
    </div>
  );
}

function LessonContent({
  book,
  lesson,
  onPage,
}: {
  book: LessonBookView;
  lesson: FoundLesson;
  onPage: (pageId: string) => void;
}) {
  const { t } = useTranslation();
  const isOwner = useIsOwner();
  const queryClient = useQueryClient();
  const tracks = sortTracks(book.sources.filter((s) => s.kind === 'audio' && lesson.tracks.includes(s.id)));
  const state = book.lessonStates[lesson.id]?.state ?? 'none';
  const built = state === 'draft' || state === 'ready';
  const doc = useQuery({
    queryKey: ['lessons', 'lesson', book.slug, lesson.id, book.lessonStates[lesson.id]?.state],
    queryFn: () => lessonsApi.lesson(book.slug, lesson.id),
    enabled: built,
  });
  // A dialogue or an exercise plays the CD track its printed reference names (else nothing: the lesson's tracks are above).
  const audioFor = (ref?: string) => {
    const track = ref ? matchTrack(ref, tracks) : undefined;
    return track ? (
      <div className="mb-3">
        <TrackPlayer slug={book.slug} track={track} label={t('lessons.lesson.playOriginal', { ref })} />
      </div>
    ) : null;
  };
  const setReady = async (ready: boolean) => {
    await lessonsApi.setLessonReady(book.slug, lesson.id, ready);
    await queryClient.invalidateQueries({ queryKey: ['lessons', 'book', book.slug] });
  };

  return (
    <div className="space-y-4">
      <header className="rounded-xl border border-border bg-surface p-5" data-testid="lesson-header">
        <p className="text-xs text-muted">
          {t('lessons.home.unit', { n: fmtNum(lesson.unit.number) })}
          {lesson.unit.title.tr ? ` — ${lesson.unit.title.tr}` : ''}
          {lesson.unit.title.target ? (
            <>
              {' '}
              (
              <bdi dir="ltr" lang={book.targetLang}>
                {lesson.unit.title.target}
              </bdi>
              )
            </>
          ) : null}
        </p>
        <h1 className="mt-1 text-[26px] font-extrabold leading-tight">
          {t('lessons.lesson.title', { n: fmtNum(lesson.number), title: lesson.title.tr || lesson.title.target })}
        </h1>
        {lesson.title.target ? (
          <p className="sl-target mt-1 text-xl text-[var(--sl-accent)]">
            <bdi dir="ltr" lang={book.targetLang}>
              {lesson.title.target}
            </bdi>
          </p>
        ) : null}
        {!built && lesson.goals.length ? (
          <div className="mt-4" data-testid="lesson-goals">
            <p className="font-bold">{t('lessons.lesson.goals')}</p>
            <ul className="mt-2 space-y-1.5">
              {lesson.goals.map((g) => (
                <li key={g} className="flex gap-2 text-[15px] leading-relaxed">
                  <span className="text-[var(--sl-accent)]" aria-hidden>
                    ‣
                  </span>
                  {g}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {built && isOwner ? (
          <div
            className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-sm"
            data-testid="lesson-status"
          >
            <span className={state === 'ready' ? 'text-[var(--sl-ready)]' : 'text-[var(--sl-draft)]'}>
              {t(`lessons.build.state.${state}`)}
            </span>
            <button
              type="button"
              onClick={() => void setReady(state !== 'ready')}
              className={
                state === 'ready'
                  ? 'rounded-lg px-3 py-1 text-muted hover:text-text'
                  : 'sl-btn-primary rounded-lg px-3 py-1 font-medium'
              }
              data-testid="lesson-ready"
            >
              {state === 'ready' ? t('lessons.build.backToDraft') : t('lessons.build.approve')}
            </button>
          </div>
        ) : null}
      </header>

      <section className="rounded-xl border border-border bg-surface p-5" data-testid="lesson-audio">
        <h2 className="text-lg font-bold">{t('lessons.lesson.audioTitle')}</h2>
        <p className="mt-1 text-sm text-muted">
          {tracks.length ? t('lessons.lesson.audioHint') : t('lessons.lesson.noAudio')}
        </p>
        <ul className="mt-3 space-y-2">
          {tracks.map((track) => (
            <li key={track.id}>
              <TrackPlayer slug={book.slug} track={track} />
            </li>
          ))}
        </ul>
      </section>

      {built && doc.data ? (
        <LessonView lesson={doc.data} lang={book.targetLang} audioFor={audioFor} onPage={onPage} />
      ) : null}

      {isOwner ? (
        <section className="rounded-xl border border-border bg-surface p-5" data-testid="lesson-build">
          <h2 className="font-bold">{built ? t('lessons.build.rebuildTitle') : t('lessons.build.title')}</h2>
          {!built ? <p className="mt-1 text-sm text-muted">{t('lessons.build.hint')}</p> : null}
          <div className="mt-3">
            {book.map?.status === 'approved' ? (
              <BuildControls book={book} lessonId={lesson.id} />
            ) : (
              <p className="text-sm text-[var(--sl-draft)]">{t('lessons.build.needApproval')}</p>
            )}
          </div>
        </section>
      ) : !built ? (
        <p className="sl-tip p-4 text-sm" data-testid="lesson-pending">
          {t('lessons.lesson.pending')}
        </p>
      ) : null}
    </div>
  );
}

/** The book's pages of this lesson: a tab per page, zoom, sticky picture (BRAND_GUIDE §5.2). */
function BookPanel({
  book,
  lesson,
  pageId,
  onPageId,
  onClose,
}: {
  book: LessonBook;
  lesson: MapLesson;
  pageId: string | null;
  onPageId: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const offset = book.map?.pageOffset ?? { book: 0, workbook: 0 };
  const pages: PageEntry[] = [
    ...lesson.bookPages.map((n) => book.pages.find((p) => p.kind === 'book' && p.n === n)),
    ...lesson.workbookPages.map((n) => book.pages.find((p) => p.kind === 'workbook' && p.n === n)),
  ].filter((p): p is PageEntry => Boolean(p));
  const [zoom, setZoom] = useState(1);
  const page = pages.find((p) => p.id === pageId) ?? pages[0];
  const label = (p: PageEntry) => t(`lessons.lesson.tab.${p.kind}`, { n: fmtNum(p.n + offset[p.kind]) });

  return (
    <aside
      className="min-w-0 flex-1 lg:sticky lg:top-4"
      aria-label={t('lessons.lesson.bookPanel')}
      data-testid="book-panel"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="tablist" className="flex flex-wrap gap-1.5">
          {pages.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={p === page}
              onClick={() => onPageId(p.id)}
              className={`rounded-lg border px-2.5 py-1 text-sm ${
                p === page
                  ? 'border-transparent bg-[var(--sl-primary)] text-[var(--sl-on-primary)]'
                  : 'border-border bg-surface text-muted hover:text-text'
              }`}
            >
              {label(p)}
            </button>
          ))}
        </div>
        <span className="ms-auto flex items-center">
          <IconButton icon="close" size={14} label={t('lessons.lesson.hideBook')} onClick={onClose} />
        </span>
      </div>
      {page ? (
        <>
          <div className="mt-2 flex items-center gap-1 text-xs text-muted">
            <button
              type="button"
              className="rounded-md border border-border px-2 py-0.5"
              onClick={() => setZoom((z) => Math.max(1, z - 0.25))}
              aria-label={t('lessons.lesson.zoomOut')}
            >
              −
            </button>
            <button
              type="button"
              className="rounded-md border border-border px-2 py-0.5"
              onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))}
              aria-label={t('lessons.lesson.zoomIn')}
            >
              +
            </button>
            <button type="button" className="rounded-md border border-border px-2 py-0.5" onClick={() => setZoom(1)}>
              {t('lessons.lesson.zoomFit')}
            </button>
            <span className="ms-2">{label(page)}</span>
          </div>
          <div
            className="mt-2 max-h-[calc(100dvh-10rem)] overflow-auto rounded-xl border border-border bg-white"
            data-testid="book-page"
          >
            <img
              src={pageUrl(book.slug, page.id)}
              alt={label(page)}
              style={{ width: `${zoom * 100}%`, maxWidth: 'none' }}
              className="block"
            />
          </div>
          <a
            href={pageUrl(book.slug, page.id)}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-block text-xs text-[var(--sl-primary)] hover:underline"
          >
            {t('lessons.lesson.openWindow')}
          </a>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted">{t('lessons.lesson.noPages')}</p>
      )}
    </aside>
  );
}
