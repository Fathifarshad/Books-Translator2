import type { SourceFile } from '@dozabaneh/lessons';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { uiDigits } from '../../lib/format';
import { audioUrl } from './api';
import { clock, player, usePlayer } from './player';

/** Slow speed of the book's own recording (BRAND_GUIDE §7: «آهسته»). */
export const SLOW_RATE = 0.75;

/**
 * One CD track: ▶/⏸, normal or slow, a seek bar and the time. Every track shares the one player, so starting one
 * stops another.
 */
export function TrackPlayer({ slug, track, label }: { slug: string; track: SourceFile; label?: string }) {
  const { t } = useTranslation();
  const state = usePlayer();
  const active = state.id === track.id;
  const playing = active && state.playing;
  const src = audioUrl(slug, track.id);
  const play = (rate: number) => player.play({ id: track.id, src, rate });

  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2"
      data-testid="track-player"
    >
      <button
        type="button"
        onClick={() => (playing ? player.pause() : play(active ? state.rate : 1))}
        aria-label={playing ? t('lessons.audio.pause') : t('lessons.audio.play')}
        aria-pressed={playing}
        className="sl-btn-primary inline-flex size-8 items-center justify-center rounded-full"
      >
        <Icon name={playing ? 'pause' : 'play'} size={16} />
      </button>
      <button
        type="button"
        onClick={() => (active && state.rate === SLOW_RATE ? player.setRate(1) : play(SLOW_RATE))}
        aria-pressed={active && state.rate === SLOW_RATE}
        className="rounded-md border border-border px-2 py-0.5 text-xs text-muted aria-pressed:border-[var(--sl-primary)] aria-pressed:text-[var(--sl-primary)]"
      >
        {t('lessons.audio.slow')}
      </button>
      <bdi dir="ltr" className="min-w-0 flex-1 truncate text-sm">
        {label ?? track.name}
      </bdi>
      {active ? (
        <span className="flex w-full items-center gap-2 sm:w-auto sm:flex-1" dir="ltr">
          <input
            type="range"
            min={0}
            max={state.duration || 0}
            step={0.1}
            value={Math.min(state.time, state.duration || 0)}
            onChange={(e) => player.seek(Number(e.target.value))}
            aria-label={t('lessons.audio.seek')}
            className="min-w-24 flex-1 accent-[var(--sl-primary)]"
          />
          <span className="text-xs tabular-nums text-muted">
            {uiDigits(clock(state.time))} / {uiDigits(clock(state.duration))}
          </span>
        </span>
      ) : null}
      {active && state.error ? (
        <span className="w-full text-xs text-danger" role="alert">
          {t('lessons.audio.error')}
        </span>
      ) : null}
    </div>
  );
}
