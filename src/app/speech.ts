import { useSyncExternalStore } from 'react';

const KEY = 'mise.read-aloud.v1';
let enabled = false;
try {
  enabled = localStorage.getItem(KEY) === 'true';
} catch {
  /* Off unless it can be remembered. */
}
const listeners = new Set<() => void>();

/** Only voices stored on this device: online ones would send the words to a company. */
function localVoice(): SpeechSynthesisVoice | undefined {
  if (!('speechSynthesis' in window)) return undefined;
  const voices = window.speechSynthesis.getVoices().filter((voice) => voice.localService);
  const language = navigator.language.slice(0, 2).toLowerCase();
  return (
    voices.find((voice) => voice.default && voice.lang.toLowerCase().startsWith(language)) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith(language)) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith('en'))
  );
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const speech = 'speechSynthesis' in window ? window.speechSynthesis : null;
  speech?.addEventListener?.('voiceschanged', listener);
  return () => {
    listeners.delete(listener);
    speech?.removeEventListener?.('voiceschanged', listener);
  };
}

export function useReadAloud(): { available: boolean; on: boolean } {
  const available = useSyncExternalStore(subscribe, () => !!localVoice());
  const on = useSyncExternalStore(subscribe, () => enabled);
  return { available, on: on && available };
}

export function setReadAloud(on: boolean): void {
  enabled = on;
  if (!on) stopSpeaking();
  try {
    localStorage.setItem(KEY, String(on));
  } catch {
    /* Still works until the page closes. */
  }
  listeners.forEach((listener) => listener());
}

export function stopSpeaking(): void {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

export function speak(text: string): void {
  const voice = enabled ? localVoice() : undefined;
  if (!voice) return;
  stopSpeaking();
  const words = new SpeechSynthesisUtterance(text.replace(/\*\*|^#+\s*|^\s*[-*•]\s+/gm, ''));
  words.voice = voice;
  words.lang = voice.lang;
  window.speechSynthesis.speak(words);
}
