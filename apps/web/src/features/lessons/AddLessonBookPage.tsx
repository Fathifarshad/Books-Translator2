import { LESSON_LANGUAGE_CODES, LEVELS, type Level, type SourceKind } from '@dozabaneh/lessons';
import { LANGUAGES } from '@dozabaneh/text';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { Icon } from '../../components/Icon';
import { fmtNum, languageName } from '../../lib/format';
import { errorCode, lessonsApi, lessonsKey } from './api';
import { FileDrop } from './FileDrop';
import { LessonsShell } from './LessonsShell';
import { FileList, UploadProgress } from './parts';
import { type PendingFile, type UploadFailure, useUploader } from './uploads';

const KINDS: SourceKind[] = ['book', 'workbook', 'audio'];
const field =
  'mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm focus:border-[var(--sl-primary)] focus:outline-none';

/** «افزودن کتاب» (PRD §5.1): the book's settings and its files, then the pages are drawn on the book's page. */
export function AddLessonBookPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const uploader = useUploader();
  const [title, setTitle] = useState('');
  const [badge, setBadge] = useState('');
  const [targetLang, setTargetLang] = useState<string>('fr');
  const [level, setLevel] = useState<Level>('A1');
  const [explainLang, setExplainLang] = useState('fa');
  const [secondLang, setSecondLang] = useState<string>('en');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState<UploadFailure[]>([]);

  const add = (kind: SourceKind, list: File[]) =>
    setFiles((prev) => [
      ...prev,
      ...list.filter((f) => !prev.some((p) => p.kind === kind && p.file === f)).map((file) => ({ kind, file })),
    ]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const book = await lessonsApi.create({
        title,
        badge: badge || title.slice(0, 16),
        targetLang,
        level,
        explainLang,
        secondLang: secondLang === 'off' ? null : secondLang,
      });
      const failed = await uploader.send(book.slug, files);
      setFailures(failed);
      if (files.some((f) => f.kind !== 'audio')) await lessonsApi.startIngest(book.slug).catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: lessonsKey });
      if (!failed.length) navigate(`/lessons/${book.slug}`);
      else setError(t('lessons.add.someFailed', { count: failed.length }));
    } catch (err) {
      setError(t(`lessons.errors.${errorCode(err)}`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <LessonsShell
      crumbs={
        <>
          <Link to="/lessons" className="hover:underline">
            {t('lessons.library.title')}
          </Link>
          {' / '}
          {t('lessons.add.title')}
        </>
      }
    >
      <form onSubmit={submit} className="mx-auto max-w-3xl" data-testid="add-lesson-book">
        <h1 className="text-2xl font-extrabold">{t('lessons.add.title')}</h1>
        <p className="mt-2 text-sm text-muted">{t('lessons.add.hint')}</p>

        <section className="mt-6 grid gap-4 rounded-xl border border-border bg-surface p-5 sm:grid-cols-2">
          <label className="text-sm font-medium sm:col-span-2">
            {t('lessons.add.bookTitle')}
            <input
              className={field}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={120}
              placeholder={t('lessons.add.bookTitlePlaceholder')}
              data-testid="lesson-title"
            />
          </label>
          <label className="text-sm font-medium">
            {t('lessons.add.badge')}
            <input
              className={`${field} uppercase`}
              dir="ltr"
              value={badge}
              onChange={(e) => setBadge(e.target.value.toUpperCase())}
              maxLength={16}
              placeholder="TAXI 1"
              data-testid="lesson-badge"
            />
            <span className="mt-1 block text-xs font-normal text-muted">{t('lessons.add.badgeHint')}</span>
          </label>
          <label className="text-sm font-medium">
            {t('lessons.add.targetLang')}
            <select
              className={field}
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              data-testid="lesson-lang"
            >
              {LESSON_LANGUAGE_CODES.map((code) => (
                <option key={code} value={code}>
                  {languageName(code)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium">
            {t('lessons.add.level')}
            <select className={field} value={level} onChange={(e) => setLevel(e.target.value as Level)} dir="ltr">
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium">
            {t('lessons.add.explainLang')}
            <select className={field} value={explainLang} onChange={(e) => setExplainLang(e.target.value)}>
              {Object.keys(LANGUAGES).map((code) => (
                <option key={code} value={code}>
                  {languageName(code)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium sm:col-span-2">
            {t('lessons.add.secondLang')}
            <select className={field} value={secondLang} onChange={(e) => setSecondLang(e.target.value)}>
              <option value="en">{languageName('en')}</option>
              <option value="off">{t('lessons.add.secondLangOff')}</option>
            </select>
          </label>
        </section>

        <section className="mt-6">
          <h2 className="text-lg font-bold">{t('lessons.add.filesTitle')}</h2>
          <p className="mt-1 text-sm text-muted">{t('lessons.add.filesHint')}</p>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {KINDS.map((kind) => (
              <FileDrop key={kind} kind={kind} onFiles={(list) => add(kind, list)} disabled={busy} />
            ))}
          </div>
          <FileList
            files={files}
            onRemove={busy ? undefined : (f) => setFiles((prev) => prev.filter((p) => p !== f))}
          />
          <p className="sl-tip mt-4 flex items-start gap-2 p-3 text-xs text-muted">
            <Icon name="info" size={16} className="mt-0.5 shrink-0 text-[var(--sl-primary)]" />
            {t('lessons.add.copyright')}
          </p>
        </section>

        {uploader.state ? <UploadProgress state={uploader.state} /> : null}
        {error ? (
          <div className="sl-warning mt-4 p-3 text-sm" role="alert">
            {error}
            {failures.length ? (
              <ul className="mt-2 list-disc ps-5 text-xs">
                {failures.map((f) => (
                  <li key={f.name}>
                    <bdi>{f.name}</bdi> — {t(`lessons.errors.${f.code}`)}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        <div className="mt-6 flex items-center gap-3">
          <button
            type="submit"
            disabled={busy || !title.trim()}
            className="sl-btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-sm font-medium disabled:opacity-50"
            data-testid="lesson-create"
          >
            <Icon name="check" size={16} />
            {files.length
              ? t('lessons.add.createWithFiles', { count: files.length, n: fmtNum(files.length) })
              : t('lessons.add.create')}
          </button>
          <Link to="/lessons" className="text-sm text-muted hover:text-text">
            {t('lessons.add.cancel')}
          </Link>
        </div>
      </form>
    </LessonsShell>
  );
}
