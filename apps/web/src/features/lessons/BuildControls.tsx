import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { ProgressBar } from '../../components/ui';
import { fmtNum } from '../../lib/format';
import { errorCode, type LessonBookView, lessonBookKey, lessonsApi, lessonsKey } from './api';

/**
 * «ساخت درسنامه» (PRD §5.3): choose the engine, start one lesson or the whole book, follow the steps, stop. Lessons
 * are built one after another in book order, so each can refer to the ones before it.
 */
export function BuildControls({ book, lessonId }: { book: LessonBookView; lessonId?: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const engines = useQuery({
    queryKey: ['lessons', 'build-engines'],
    queryFn: lessonsApi.buildEngines,
    staleTime: 30_000,
  });
  const [engine, setEngine] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chosen = engine ?? engines.data?.default ?? '';
  const state = lessonId ? book.lessonStates[lessonId] : undefined;
  const busy = state?.state === 'queued' || state?.state === 'building';
  const states = Object.values(book.lessonStates);
  const anyBusy = states.some((s) => s.state === 'queued' || s.state === 'building');
  const built = lessonId ? state?.state === 'draft' || state?.state === 'ready' : false;

  const store = (b: LessonBookView) => {
    queryClient.setQueryData(lessonBookKey(book.slug), b);
    void queryClient.invalidateQueries({ queryKey: lessonsKey });
    if (lessonId) void queryClient.invalidateQueries({ queryKey: ['lessons', 'lesson', book.slug, lessonId] });
  };
  const start = async () => {
    setError(null);
    if (built && !window.confirm(t('lessons.build.rebuildConfirm'))) return;
    try {
      store(await lessonsApi.build(book.slug, lessonId ? [lessonId] : 'all', chosen));
    } catch (err) {
      setError(t(`lessons.errors.${errorCode(err)}`));
    }
  };
  const cancel = async () => {
    try {
      store(await lessonsApi.cancelBuild(book.slug, lessonId));
    } catch (err) {
      setError(t(`lessons.errors.${errorCode(err)}`));
    }
  };

  return (
    <div className="space-y-2" data-testid="build-controls">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm"
          value={chosen}
          onChange={(e) => setEngine(e.target.value)}
          aria-label={t('lessons.build.engine')}
          data-testid="build-engine"
        >
          {(engines.data?.engines ?? []).map((e) => (
            <option key={e.id} value={e.id} disabled={!e.ready}>
              {t(`lessons.build.engines.${e.id}`, { defaultValue: e.id })}
              {e.model && e.id !== 'claude_code' ? ` · ${e.model}` : ''}
              {e.ready ? '' : ` (${t('lessons.map.notConnected')})`}
            </option>
          ))}
        </select>
        {busy || (!lessonId && anyBusy) ? (
          <button
            type="button"
            onClick={() => void cancel()}
            className="rounded-lg border border-border px-3 py-1.5 text-sm hover:text-danger"
            data-testid="build-cancel"
          >
            {t('lessons.build.cancel')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void start()}
            disabled={!chosen}
            className="sl-btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium disabled:opacity-50"
            data-testid="build-start"
          >
            <Icon name="sparkle" size={16} />
            {lessonId ? (built ? t('lessons.build.rebuild') : t('lessons.build.one')) : t('lessons.build.all')}
          </button>
        )}
      </div>
      {state?.state === 'building' ? (
        <div role="status" data-testid="build-progress">
          <ProgressBar value={(state.step ?? 0) / (state.total || 1)} label={t('lessons.build.progress')} />
          <p className="mt-1 text-xs text-[var(--sl-building)]">
            {t('lessons.build.step', {
              step: fmtNum((state.step ?? 0) + 1),
              total: fmtNum(state.total ?? 0),
              part: t(`lessons.build.parts.${state.part ?? 'collect'}`, { defaultValue: state.part ?? '' }),
            })}
          </p>
        </div>
      ) : null}
      {state?.state === 'queued' ? <p className="text-xs text-muted">{t('lessons.build.queued')}</p> : null}
      {state?.state === 'failed' ? (
        <p className="text-sm text-danger" role="alert">
          {t(`lessons.errors.${state.error ?? 'BUILD_FAILED'}`, { defaultValue: t('lessons.errors.BUILD_FAILED') })}
        </p>
      ) : null}
      {state?.state === 'interrupted' ? (
        <p className="text-sm text-[var(--sl-draft)]">{t('lessons.build.interrupted')}</p>
      ) : null}
      {!lessonId ? <p className="text-xs text-muted">{t('lessons.build.allHint')}</p> : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
