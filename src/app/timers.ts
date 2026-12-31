import { useSyncExternalStore } from 'react';
import { speak } from './speech';

export interface Timer {
  id: string;
  label: string;
  endsAt: number;
  /** How long it was set for, to show how much of it is left. */
  length?: number;
  rang?: boolean;
}

const KEY = 'mise.timers.v1';
let timers: readonly Timer[] = read();
let now = Date.now();
let ticking: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function read(): Timer[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved)
      ? saved.filter((item) => typeof item?.id === 'string' && Number.isFinite(item.endsAt))
      : [];
  } catch {
    return [];
  }
}

function beep(): void {
  navigator.vibrate?.([400, 200, 400, 200, 400]);
  try {
    const audio = new AudioContext();
    for (const start of [0, 0.4, 0.8]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.value = 880;
      volume.gain.value = 0.25;
      tone.connect(volume).connect(audio.destination);
      tone.start(audio.currentTime + start);
      tone.stop(audio.currentTime + start + 0.25);
    }
    setTimeout(() => void audio.close(), 2000);
  } catch {
    /* The timer still shows as done. */
  }
}

function publish(next: readonly Timer[] = timers): void {
  timers = next;
  now = Date.now();
  try {
    sessionStorage.setItem(KEY, JSON.stringify(timers));
  } catch {
    /* Still runs until the page closes. */
  }
  const running = timers.some((timer) => !timer.rang);
  if (running && ticking === undefined) ticking = setInterval(tick, 500);
  if (!running) {
    clearInterval(ticking);
    ticking = undefined;
  }
  snapshot = { timers, now };
  listeners.forEach((listener) => listener());
}

function tick(): void {
  const due = timers.filter((timer) => !timer.rang && timer.endsAt <= Date.now());
  if (due.length) {
    beep();
    speak(`Timer done: ${due.map((timer) => timer.label).join(', ')}`);
  }
  publish(timers.map((timer) => (due.includes(timer) ? { ...timer, rang: true } : timer)));
}

let snapshot = { timers, now };
if (timers.length) publish();

export function useTimers() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

export function startTimer(label: string, minutes: number): void {
  publish([
    ...timers,
    {
      id: crypto.randomUUID(),
      label,
      endsAt: Date.now() + Math.round(minutes * 60_000),
      length: Math.round(minutes * 60_000),
    },
  ]);
}

export function removeTimer(id: string): void {
  publish(timers.filter((timer) => timer.id !== id));
}

export function clearTimers(): void {
  publish([]);
}

export function clock(timer: Timer, now: number): string {
  if (timer.rang) return 'Done';
  const left = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

export function minutesText(minutes: number): string {
  return minutes < 1 ? `${Math.round(minutes * 60)} sec` : `${minutes} min`;
}

/** Minutes named in a step. A range uses its shorter end, when to start checking. */
export function stepMinutes(step: string): number | null {
  const match = step.match(
    /(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?[\s-]*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/i,
  );
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const minutes = unit.startsWith('h') ? amount * 60 : unit.startsWith('s') ? amount / 60 : amount;
  return minutes > 0 && minutes <= 24 * 60 ? minutes : null;
}
