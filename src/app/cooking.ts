import { finishSession, getChatActivity, startCooking } from '../ai/conversation';
import { readAiAddress } from '../ai/localAi';
import type { CookingSession } from '../domain/types';
import { go } from './router';
import { stopSpeaking } from './speech';
import { act, kitchen, showToast } from './store';
import { clearTimers } from './timers';

export function moveStep(session: CookingSession, to: number): void {
  const last = (session.recipe?.steps.length ?? 1) - 1;
  if (to < 0 || to > last) return;
  void act((state) =>
    state.cooking?.id === session.id
      ? { ...state, cooking: { ...state.cooking, step: to } }
      : state,
  );
}

/** Finish from the chat or from the last step: the same thing happens either way. */
export async function finishCookingNow(): Promise<void> {
  stopSpeaking();
  const result = await finishSession(readAiAddress(), kitchen);
  if (result === 'updated') {
    clearTimers();
    go('updated');
  } else if (result === 'unclear') {
    // Nothing on record to go by: open a session, so there is something to fill in.
    if (!kitchen.read().cooking && !(await act((state) => startCooking(state)))) return;
    go('used');
  } else if (!getChatActivity().error) showToast({ text: 'That didn’t work. Try again.' });
}
