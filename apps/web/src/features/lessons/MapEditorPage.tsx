import {
  asciiDigits,
  type BookMap,
  type BookMapEdit,
  EXTRA_KINDS,
  formatPages,
  type LessonBook,
  parsePages,
  type SourceFile,
  sortTracks,
} from '@dozabaneh/lessons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/ui';
import { fmtNum, uiDigits } from '../../lib/format';
import { errorCode, type LessonBookView, lessonBookKey, lessonsApi, lessonsKey, pageUrl, useLessonBook } from './api';
import { LessonsShell } from './LessonsShell';
import { TrackPlayer } from './TrackPlayer';

// ── The editor's own model: page lists and goals as the text the owner types ──────────────────────────────────

interface LessonRow {
  key: string;
  id?: string;
  number: string;
  target: string;
  tr: string;
  book: string;
  workbook: string;
  tracks: string[];
  goals: string;
}
interface UnitRow {
  key: string;
  id?: string;
  number: string;
  target: string;
  tr: string;
  lessons: LessonRow[];
}
interface ExtraRow {
  key: string;
  id?: string;
  target: string;
  tr: string;
  kind: (typeof EXTRA_KINDS)[number];
  book: string;
}
interface Draft {
  offsetBook: string;
  offsetWorkbook: string;
  units: UnitRow[];
  extras: ExtraRow[];
  notes: string[];
}

let seq = 0;
const key = () => `k${++seq}`;
const num = (s: string, fallback = 0) => {
  const n = Number(asciiDigits(s).trim());
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};

function toDraft(map: BookMap): Draft {
  return {
    offsetBook: String(map.pageOffset.book),
    offsetWorkbook: String(map.pageOffset.workbook),
    units: map.units.map((u) => ({
      key: key(),
      id: u.id,
      number: String(u.number),
      target: u.title.target,
      tr: u.title.tr,
      lessons: u.lessons.map((l) => ({
        key: key(),
        id: l.id,
        number: String(l.number),
        target: l.title.target,
        tr: l.title.tr,
        book: formatPages(l.bookPages, map.pageOffset.book),
        workbook: formatPages(l.workbookPages, map.pageOffset.workbook),
        tracks: l.tracks,
        goals: l.goals.join('\n'),
      })),
    })),
    extras: map.extras.map((e) => ({
      key: key(),
      id: e.id,
      target: e.title.target,
      tr: e.title.tr,
      kind: e.kind,
      book: formatPages(e.bookPages, map.pageOffset.book),
    })),
    notes: map.notes,
  };
}

function fromDraft(d: Draft): BookMapEdit {
  const offset = { book: num(d.offsetBook), workbook: num(d.offsetWorkbook) };
  return {
    pageOffset: offset,
    units: d.units.map((u) => ({
      ...(u.id ? { id: u.id } : {}),
      number: num(u.number),
      title: { target: u.target.trim(), tr: u.tr.trim() },
      lessons: u.lessons.map((l) => ({
        ...(l.id ? { id: l.id } : {}),
        number: num(l.number),
        title: { target: l.target.trim(), tr: l.tr.trim() },
        bookPages: parsePages(l.book, offset.book),
        workbookPages: parsePages(l.workbook, offset.workbook),
        tracks: l.tracks,
        goals: l.goals
          .split('\n')
          .map((g) => g.trim())
          .filter(Boolean),
      })),
    })),
    extras: d.extras.map((e) => ({
      ...(e.id ? { id: e.id } : {}),
      title: { target: e.target.trim(), tr: e.tr.trim() },
      kind: e.kind,
      bookPages: parsePages(e.book, offset.book),
    })),
    notes: d.notes,
  };
}

const emptyLesson = (n: number): LessonRow => ({
  key: key(),
  number: String(n),
  target: '',
  tr: '',
  book: '',
  workbook: '',
  tracks: [],
  goals: '',
});

const move = <T,>(list: T[], i: number, by: -1 | 1): T[] => {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j] as T, next[i] as T];
  return next;
};

const input =
  'w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm focus:border-[var(--sl-primary)] focus:outline-none';

// ── Page ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** «نقشهٔ کتاب» (PRD §5.2): propose, edit and approve units, lessons, pages and CD tracks. */
export function MapEditorPage() {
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
              <Link to={`/lessons/${slug}`} className="hover:underline">
                <bdi>{book.title}</bdi>
              </Link>
            </>
          ) : null}
          {' / '}
          {t('lessons.map.title')}
        </>
      }
    >
      {query.isError ? (
        <p className="sl-warning p-3 text-sm" role="alert">
          {t(`lessons.errors.${errorCode(query.error)}`)}
        </p>
      ) : null}
      {book ? <MapEditor book={book} /> : null}
    </LessonsShell>
  );
}

function MapEditor({ book }: { book: LessonBookView }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(book.map ? toDraft(book.map) : null);
  const [savedJson, setSavedJson] = useState(() => (book.map ? JSON.stringify(fromDraft(toDraft(book.map))) : ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const mapStamp = book.map?.updatedAt;

  // A new proposal arrives (the server wrote a new map): show it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new map from the server replaces the draft
  useEffect(() => {
    if (book.map && mapStamp) {
      setDraft(toDraft(book.map));
      setSavedJson(JSON.stringify(fromDraft(toDraft(book.map))));
    }
  }, [mapStamp]);

  const dirty = draft ? JSON.stringify(fromDraft(draft)) !== savedJson : false;
  const approved = book.map?.status === 'approved';
  const audio = useMemo(() => sortTracks(book.sources.filter((s) => s.kind === 'audio')), [book.sources]);

  const store = (b: LessonBookView) => {
    queryClient.setQueryData(lessonBookKey(book.slug), b);
    void queryClient.invalidateQueries({ queryKey: lessonsKey });
  };

  const save = async (): Promise<LessonBookView | null> => {
    if (!draft) return null;
    setError(null);
    setBusy(true);
    try {
      const b = await lessonsApi.saveMap(book.slug, fromDraft(draft));
      store(b);
      setSavedAt(Date.now());
      return b;
    } catch (err) {
      setError(t(`lessons.errors.${errorCode(err)}`));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (dirty && !(await save())) return;
    setBusy(true);
    try {
      store(await lessonsApi.approveMap(book.slug));
      navigate(`/lessons/${book.slug}`);
    } catch (err) {
      setError(t(`lessons.errors.${errorCode(err)}`));
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    try {
      store(await lessonsApi.reopenMap(book.slug));
    } catch (err) {
      setError(t(`lessons.errors.${errorCode(err)}`));
    }
  };

  const update = (fn: (d: Draft) => Draft) => setDraft((d) => (d ? fn(d) : d));
  const updateUnit = (ui: number, fn: (u: UnitRow) => UnitRow) =>
    update((d) => ({ ...d, units: d.units.map((u, i) => (i === ui ? fn(u) : u)) }));
  const updateLesson = (ui: number, li: number, fn: (l: LessonRow) => LessonRow) =>
    updateUnit(ui, (u) => ({ ...u, lessons: u.lessons.map((l, i) => (i === li ? fn(l) : l)) }));
  const lessonCount = draft?.units.reduce((n, u) => n + u.lessons.length, 0) ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <span className="sl-badge">{book.badge}</span>
          <h1 className="mt-2 text-2xl font-extrabold">{t('lessons.map.title')}</h1>
          <p className="mt-1 text-sm text-muted">{t('lessons.map.hint')}</p>
        </div>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {book.map ? (
            <span
              className={`text-sm font-medium ${approved ? 'text-[var(--sl-ready)]' : 'text-[var(--sl-draft)]'}`}
              data-testid="map-status"
            >
              {approved ? t('lessons.map.approved') : t('lessons.map.draft')}
            </span>
          ) : null}
          {draft ? (
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || !dirty}
              className="rounded-lg border border-border bg-surface px-3 py-1.5 text-sm disabled:opacity-50"
              data-testid="map-save"
            >
              {dirty ? t('lessons.map.save') : savedAt ? t('lessons.map.saved') : t('lessons.map.save')}
            </button>
          ) : null}
          {draft && !approved ? (
            <button
              type="button"
              onClick={() => void approve()}
              disabled={busy || lessonCount === 0}
              className="sl-btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium disabled:opacity-50"
              data-testid="map-approve"
            >
              <Icon name="check" size={16} />
              {t('lessons.map.approve')}
            </button>
          ) : null}
          {approved ? (
            <button
              type="button"
              onClick={() => void reopen()}
              className="rounded-lg px-3 py-1.5 text-sm text-muted hover:text-text"
            >
              {t('lessons.map.reopen')}
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className="sl-warning p-3 text-sm" role="alert">
          {error}
        </p>
      ) : null}

      <SuggestCard book={book} hasDraft={Boolean(draft)} onManual={() => setDraft(manualDraft())} onBook={store} />

      {draft ? (
        <>
          {draft.notes.length ? (
            <section className="sl-tip p-4 text-sm" data-testid="map-notes">
              <p className="font-bold">{t('lessons.map.notes')}</p>
              <ul className="mt-1 list-disc ps-5">
                {draft.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </section>
          ) : null}

          <OffsetCard draft={draft} onChange={(patch) => update((d) => ({ ...d, ...patch }))} />

          <fieldset disabled={approved} className="space-y-4" data-testid="map-units">
            {draft.units.map((u, ui) => (
              <section key={u.key} className="rounded-xl border border-border bg-surface p-4" data-testid="map-unit">
                <div className="flex flex-wrap items-end gap-2">
                  <span className="rounded-md bg-[var(--sl-primary)] px-2 py-1 text-xs font-bold text-[var(--sl-on-primary)]">
                    {t('lessons.map.unit')}
                  </span>
                  <Field label={t('lessons.map.number')} className="w-20">
                    <input
                      className={input}
                      value={u.number}
                      inputMode="numeric"
                      onChange={(e) => updateUnit(ui, (x) => ({ ...x, number: e.target.value }))}
                    />
                  </Field>
                  <Field label={t('lessons.map.titleTarget')} className="min-w-40 flex-1">
                    <input
                      className={`${input} sl-target`}
                      dir="ltr"
                      value={u.target}
                      onChange={(e) => updateUnit(ui, (x) => ({ ...x, target: e.target.value }))}
                    />
                  </Field>
                  <Field label={t('lessons.map.titleTr')} className="min-w-40 flex-1">
                    <input
                      className={input}
                      value={u.tr}
                      onChange={(e) => updateUnit(ui, (x) => ({ ...x, tr: e.target.value }))}
                    />
                  </Field>
                  <span className="flex">
                    <IconButton
                      icon="mergeUp"
                      label={t('lessons.map.moveUp')}
                      onClick={() => update((d) => ({ ...d, units: move(d.units, ui, -1) }))}
                    />
                    <IconButton
                      icon="mergeDown"
                      label={t('lessons.map.moveDown')}
                      onClick={() => update((d) => ({ ...d, units: move(d.units, ui, 1) }))}
                    />
                    <IconButton
                      icon="trash"
                      label={t('lessons.map.removeUnit')}
                      onClick={() => update((d) => ({ ...d, units: d.units.filter((_, i) => i !== ui) }))}
                    />
                  </span>
                </div>
                <ol className="mt-3 space-y-3">
                  {u.lessons.map((l, li) => (
                    <LessonEditor
                      key={l.key}
                      book={book}
                      lesson={l}
                      draft={draft}
                      audio={audio}
                      onChange={(fn) => updateLesson(ui, li, fn)}
                      onMove={(by) => updateUnit(ui, (x) => ({ ...x, lessons: move(x.lessons, li, by) }))}
                      onRemove={() => updateUnit(ui, (x) => ({ ...x, lessons: x.lessons.filter((_, i) => i !== li) }))}
                    />
                  ))}
                </ol>
                <button
                  type="button"
                  onClick={() =>
                    updateUnit(ui, (x) => ({ ...x, lessons: [...x.lessons, emptyLesson(nextLessonNumber(draft))] }))
                  }
                  className="mt-3 inline-flex items-center gap-1 text-sm text-[var(--sl-primary)] hover:underline"
                >
                  <Icon name="plus" size={14} />
                  {t('lessons.map.addLesson')}
                </button>
              </section>
            ))}
            <button
              type="button"
              onClick={() =>
                update((d) => ({
                  ...d,
                  units: [
                    ...d.units,
                    { key: key(), number: String(d.units.length + 1), target: '', tr: '', lessons: [] },
                  ],
                }))
              }
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted hover:text-text"
            >
              <Icon name="plus" size={14} />
              {t('lessons.map.addUnit')}
            </button>

            <ExtrasEditor draft={draft} onChange={(extras) => update((d) => ({ ...d, extras }))} />
          </fieldset>

          <TracksOverview book={book} draft={draft} audio={audio} />
        </>
      ) : null}
    </div>
  );
}

const nextLessonNumber = (d: Draft) => Math.max(0, ...d.units.flatMap((u) => u.lessons.map((l) => num(l.number)))) + 1;
const manualDraft = (): Draft => ({
  offsetBook: '0',
  offsetWorkbook: '0',
  units: [{ key: key(), number: '1', target: '', tr: '', lessons: [emptyLesson(1)] }],
  extras: [],
  notes: [],
});

function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is the children
    <label className={`block text-xs text-muted ${className}`}>
      {label}
      <span className="mt-0.5 block text-text">{children}</span>
    </label>
  );
}

/** Who proposes the map: an AI engine or the app's own detection. */
function SuggestCard({
  book,
  hasDraft,
  onManual,
  onBook,
}: {
  book: LessonBookView;
  hasDraft: boolean;
  onManual: () => void;
  onBook: (b: LessonBookView) => void;
}) {
  const { t } = useTranslation();
  const engines = useQuery({ queryKey: ['lessons', 'map-engines'], queryFn: lessonsApi.mapEngines, staleTime: 30_000 });
  const [engine, setEngine] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chosen = engine ?? engines.data?.default ?? 'detect';
  const job = book.mapJob;
  const approved = book.map?.status === 'approved';
  const noPages = book.pages.length === 0;

  const suggest = async () => {
    setError(null);
    if (approved && !window.confirm(t('lessons.map.replaceConfirm'))) return;
    try {
      onBook(await lessonsApi.suggestMap(book.slug, chosen, approved));
    } catch (err) {
      setError(t(`lessons.errors.${errorCode(err)}`));
    }
  };

  return (
    <section className="rounded-xl border border-border bg-surface p-4" data-testid="map-suggest">
      <h2 className="font-bold">{hasDraft ? t('lessons.map.suggestAgain') : t('lessons.map.suggestTitle')}</h2>
      <p className="mt-1 text-sm text-muted">{t('lessons.map.suggestHint')}</p>
      {noPages ? <p className="mt-2 text-sm text-danger">{t('lessons.map.needPages')}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="text-sm">
          <span className="sr-only">{t('lessons.map.engine')}</span>
          <select
            className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm"
            value={chosen}
            onChange={(e) => setEngine(e.target.value)}
            data-testid="map-engine"
          >
            {(engines.data?.engines ?? [{ id: 'detect', ready: true }]).map((e) => (
              <option key={e.id} value={e.id} disabled={!e.ready}>
                {t(`lessons.map.engines.${e.id}`)}
                {e.model && e.id !== 'claude_code' ? ` · ${e.model}` : ''}
                {e.ready ? '' : ` (${t('lessons.map.notConnected')})`}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void suggest()}
          disabled={noPages || job?.state === 'running'}
          className="sl-btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium disabled:opacity-50"
          data-testid="map-suggest-run"
        >
          <Icon name="sparkle" size={16} />
          {t('lessons.map.suggest')}
        </button>
        {!hasDraft ? (
          <button
            type="button"
            onClick={onManual}
            className="rounded-lg px-3 py-1.5 text-sm text-muted hover:text-text"
            data-testid="map-manual"
          >
            {t('lessons.map.manual')}
          </button>
        ) : null}
      </div>
      {job?.state === 'running' ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-[var(--sl-building)]" role="status">
          <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
          {t('lessons.map.running', { engine: t(`lessons.map.engines.${job.engine}`) })}
        </p>
      ) : null}
      {job?.state === 'failed' ? (
        <p className="mt-3 text-sm text-danger" role="alert">
          {t(`lessons.errors.${job.error ?? 'MAP_FAILED'}`)}
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function OffsetCard({ draft, onChange }: { draft: Draft; onChange: (p: Partial<Draft>) => void }) {
  const { t } = useTranslation();
  return (
    <section className="flex flex-wrap items-end gap-4 rounded-xl border border-border bg-surface p-4">
      <p className="w-full text-sm text-muted">{t('lessons.map.offsetHint')}</p>
      <Field label={t('lessons.map.offsetBook')} className="w-40">
        <input
          className={input}
          inputMode="numeric"
          value={draft.offsetBook}
          onChange={(e) => onChange({ offsetBook: e.target.value })}
          data-testid="offset-book"
        />
      </Field>
      <Field label={t('lessons.map.offsetWorkbook')} className="w-40">
        <input
          className={input}
          inputMode="numeric"
          value={draft.offsetWorkbook}
          onChange={(e) => onChange({ offsetWorkbook: e.target.value })}
        />
      </Field>
    </section>
  );
}

function LessonEditor({
  book,
  lesson: l,
  draft,
  audio,
  onChange,
  onMove,
  onRemove,
}: {
  book: LessonBook;
  lesson: LessonRow;
  draft: Draft;
  audio: SourceFile[];
  onChange: (fn: (l: LessonRow) => LessonRow) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState(false);
  const set = (patch: Partial<LessonRow>) => onChange((x) => ({ ...x, ...patch }));
  const free = audio.filter((a) => !l.tracks.includes(a.id));
  return (
    <li className="rounded-lg border border-border bg-bg p-3" data-testid="map-lesson">
      <div className="flex flex-wrap items-end gap-2">
        <span className="inline-flex size-8 items-center justify-center rounded-md bg-[var(--sl-primary)] text-sm font-bold text-[var(--sl-on-primary)]">
          {uiDigits(l.number || '?')}
        </span>
        <Field label={t('lessons.map.number')} className="w-16">
          <input
            className={input}
            inputMode="numeric"
            value={l.number}
            onChange={(e) => set({ number: e.target.value })}
            data-testid="lesson-number"
          />
        </Field>
        <Field label={t('lessons.map.titleTarget')} className="min-w-40 flex-1">
          <input
            className={`${input} sl-target`}
            dir="ltr"
            value={l.target}
            onChange={(e) => set({ target: e.target.value })}
            data-testid="lesson-target"
          />
        </Field>
        <Field label={t('lessons.map.titleTr')} className="min-w-40 flex-1">
          <input className={input} value={l.tr} onChange={(e) => set({ tr: e.target.value })} data-testid="lesson-tr" />
        </Field>
        <span className="flex">
          <IconButton
            icon="eye"
            label={t('lessons.map.preview')}
            aria-pressed={preview}
            onClick={() => setPreview((p) => !p)}
          />
          <IconButton icon="mergeUp" label={t('lessons.map.moveUp')} onClick={() => onMove(-1)} />
          <IconButton icon="mergeDown" label={t('lessons.map.moveDown')} onClick={() => onMove(1)} />
          <IconButton icon="trash" label={t('lessons.map.removeLesson')} onClick={onRemove} />
        </span>
      </div>
      <div className="mt-2 grid gap-2 md:grid-cols-3">
        <Field label={t('lessons.map.bookPages')}>
          <input
            className={input}
            dir="ltr"
            placeholder="38-39"
            value={l.book}
            onChange={(e) => set({ book: e.target.value })}
            data-testid="lesson-book-pages"
          />
        </Field>
        <Field label={t('lessons.map.workbookPages')}>
          <input
            className={input}
            dir="ltr"
            placeholder="22-23"
            value={l.workbook}
            onChange={(e) => set({ workbook: e.target.value })}
          />
        </Field>
        <div className="text-xs text-muted">
          {t('lessons.map.tracks')}
          <div className="mt-0.5 flex flex-wrap items-center gap-1">
            {l.tracks.map((id) => {
              const track = audio.find((a) => a.id === id);
              return (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--sl-primary-soft)] px-2 py-0.5 text-xs text-text"
                >
                  <bdi dir="ltr">{track?.name ?? id}</bdi>
                  <button
                    type="button"
                    aria-label={t('lessons.map.removeTrack')}
                    onClick={() => set({ tracks: l.tracks.filter((x) => x !== id) })}
                    className="text-muted hover:text-danger"
                  >
                    <Icon name="close" size={12} />
                  </button>
                </span>
              );
            })}
            {free.length ? (
              <select
                className="rounded-md border border-border bg-surface px-1 py-0.5 text-xs"
                value=""
                onChange={(e) => e.target.value && set({ tracks: [...l.tracks, e.target.value] })}
                aria-label={t('lessons.map.addTrack')}
                data-testid="lesson-add-track"
              >
                <option value="">{t('lessons.map.addTrack')}</option>
                {free.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : l.tracks.length ? null : (
              <span>{t('lessons.map.noAudio')}</span>
            )}
          </div>
        </div>
      </div>
      <Field label={t('lessons.map.goals')} className="mt-2">
        <textarea
          className={`${input} min-h-16`}
          value={l.goals}
          placeholder={t('lessons.map.goalsPlaceholder')}
          onChange={(e) => set({ goals: e.target.value })}
        />
      </Field>
      {preview ? <LessonPreview book={book} lesson={l} draft={draft} /> : null}
    </li>
  );
}

/** The lesson's pages as thumbnails with their printed numbers: what the owner checks the ranges against. */
function LessonPreview({ book, lesson, draft }: { book: LessonBook; lesson: LessonRow; draft: Draft }) {
  const { t } = useTranslation();
  const offset = { book: num(draft.offsetBook), workbook: num(draft.offsetWorkbook) };
  const pages = [
    ...parsePages(lesson.book, offset.book).map((n) => ({ kind: 'book' as const, n })),
    ...parsePages(lesson.workbook, offset.workbook).map((n) => ({ kind: 'workbook' as const, n })),
  ]
    .map(({ kind, n }) => ({ kind, n, page: book.pages.find((p) => p.kind === kind && p.n === n) }))
    .filter((x) => x.page);
  if (!pages.length) return <p className="mt-2 text-xs text-muted">{t('lessons.map.noPreview')}</p>;
  return (
    <ul className="mt-3 flex gap-2 overflow-x-auto pb-1" data-testid="lesson-preview">
      {pages.map(({ kind, n, page }) => (
        <li key={`${kind}${n}`} className="shrink-0 text-center">
          <img
            src={pageUrl(book.slug, page?.id ?? '', 'thumb')}
            alt=""
            className="h-36 rounded border border-border bg-white"
            loading="lazy"
          />
          <span className="mt-0.5 block text-xs text-muted">
            {t(`lessons.map.pageShort.${kind}`, { n: fmtNum(n + offset[kind]) })}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ExtrasEditor({ draft, onChange }: { draft: Draft; onChange: (extras: ExtraRow[]) => void }) {
  const { t } = useTranslation();
  const set = (i: number, patch: Partial<ExtraRow>) =>
    onChange(draft.extras.map((e, k) => (k === i ? { ...e, ...patch } : e)));
  return (
    <section className="rounded-xl border border-border bg-surface p-4" data-testid="map-extras">
      <h2 className="font-bold">{t('lessons.map.extras')}</h2>
      <p className="mt-1 text-sm text-muted">{t('lessons.map.extrasHint')}</p>
      <ul className="mt-3 space-y-2">
        {draft.extras.map((e, i) => (
          <li key={e.key} className="flex flex-wrap items-end gap-2">
            <Field label={t('lessons.map.extraKind')} className="w-40">
              <select
                className={input}
                value={e.kind}
                onChange={(ev) => set(i, { kind: ev.target.value as ExtraRow['kind'] })}
              >
                {EXTRA_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`lessons.map.extraKinds.${k}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('lessons.map.titleTr')} className="min-w-40 flex-1">
              <input className={input} value={e.tr} onChange={(ev) => set(i, { tr: ev.target.value })} />
            </Field>
            <Field label={t('lessons.map.bookPages')} className="w-40">
              <input className={input} dir="ltr" value={e.book} onChange={(ev) => set(i, { book: ev.target.value })} />
            </Field>
            <IconButton
              icon="trash"
              label={t('lessons.map.removeExtra')}
              onClick={() => onChange(draft.extras.filter((_, k) => k !== i))}
            />
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => onChange([...draft.extras, { key: key(), target: '', tr: '', kind: 'other', book: '' }])}
        className="mt-3 inline-flex items-center gap-1 text-sm text-[var(--sl-primary)] hover:underline"
      >
        <Icon name="plus" size={14} />
        {t('lessons.map.addExtra')}
      </button>
    </section>
  );
}

/** Every CD track, playable, with the lessons it belongs to — a track no lesson uses stands out. */
function TracksOverview({ book, draft, audio }: { book: LessonBook; draft: Draft; audio: SourceFile[] }) {
  const { t } = useTranslation();
  if (!audio.length) {
    return (
      <section className="rounded-xl border border-dashed border-border bg-surface p-4 text-sm text-muted">
        {t('lessons.map.noTracksYet')}{' '}
        <Link to={`/lessons/${book.slug}`} className="text-[var(--sl-primary)] underline">
          {t('lessons.map.addTracksLink')}
        </Link>
      </section>
    );
  }
  const owners = (id: string) =>
    draft.units.flatMap((u) => u.lessons.filter((l) => l.tracks.includes(id)).map((l) => l.number));
  return (
    <section className="rounded-xl border border-border bg-surface p-4" data-testid="map-tracks">
      <h2 className="font-bold">{t('lessons.map.tracksTitle')}</h2>
      <p className="mt-1 text-sm text-muted">{t('lessons.map.tracksHint')}</p>
      <ul className="mt-3 space-y-2">
        {audio.map((a) => {
          const used = owners(a.id);
          return (
            <li key={a.id} className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <TrackPlayer slug={book.slug} track={a} />
              </div>
              <span className={`w-28 text-xs ${used.length ? 'text-muted' : 'text-[var(--sl-draft)]'}`}>
                {used.length
                  ? t('lessons.map.inLessons', { list: used.map((n) => uiDigits(n)).join(t('lessons.map.listSep')) })
                  : t('lessons.map.unused')}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
