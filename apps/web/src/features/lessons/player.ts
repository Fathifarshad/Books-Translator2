import { useSyncExternalStore } from 'react';

/**
 * One audio player for the whole lessons section (BRAND_GUIDE §7): a new sound stops the one playing. Plays a CD track
 * whole or a slice of it (`start`/`end`, for a dialogue line or an exercise), at normal or slow speed.
 */
export interface PlayRequest {
  /** What is playing (a track id, a line id…): buttons compare it to show ⏸. */
  id: string;
  src: string;
  start?: number;
  end?: number;
  rate?: number;
}

export interface PlayerState {
  id: string | null;
  playing: boolean;
  time: number;
  duration: number;
  rate: number;
  error: boolean;
}

let audio: HTMLAudioElement | null = null;
let state: PlayerState = { id: null, playing: false, time: 0, duration: 0, rate: 1, error: false };
let stopAt: number | undefined;
const listeners = new Set<() => void>();

function set(patch: Partial<PlayerState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function element(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'metadata';
  audio.addEventListener('timeupdate', () => {
    const a = audio as HTMLAudioElement;
    if (stopAt !== undefined && a.currentTime >= stopAt) {
      a.pause();
      stopAt = undefined;
    }
    set({ time: a.currentTime });
  });
  audio.addEventListener('loadedmetadata', () => set({ duration: (audio as HTMLAudioElement).duration || 0 }));
  audio.addEventListener('play', () => set({ playing: true, error: false }));
  audio.addEventListener('pause', () => set({ playing: false }));
  audio.addEventListener('ended', () => set({ playing: false }));
  audio.addEventListener('error', () => set({ playing: false, error: true }));
  return audio;
}

export const player = {
  play(req: PlayRequest) {
    const a = element();
    const same = state.id === req.id && a.src.endsWith(req.src);
    if (!same) {
      a.src = req.src;
      set({ id: req.id, time: req.start ?? 0, duration: 0, error: false });
    }
    a.playbackRate = req.rate ?? 1;
    set({ rate: a.playbackRate });
    if (req.start !== undefined && (!same || a.ended || (req.end !== undefined && a.currentTime >= req.end))) {
      a.currentTime = req.start;
    }
    stopAt = req.end;
    void a.play().catch(() => set({ playing: false, error: true }));
  },
  pause() {
    audio?.pause();
  },
  stop() {
    if (!audio) return;
    audio.pause();
    stopAt = undefined;
    set({ id: null, time: 0 });
  },
  seek(seconds: number) {
    if (audio) audio.currentTime = Math.max(0, seconds);
  },
  setRate(rate: number) {
    if (audio) audio.playbackRate = rate;
    set({ rate });
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get: () => state,
};

export function usePlayer(): PlayerState {
  return useSyncExternalStore(player.subscribe, player.get, player.get);
}

/** «۱:۰۵» */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
