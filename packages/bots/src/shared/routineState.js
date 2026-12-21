// A routine's state and why, as people read them wherever it shows: Settings → Recurring tasks (recurringTasks.js) and
// a chat's details or a bot's card (the page's recurringTaskActions.js), so all of them say it the same way (D-132).

/** A routine pauses after this many failed runs in a row (docs/usage-tracking-design.md, question 4). */
export const FAILURES_BEFORE_PAUSE = 5;

/**
 * Running, Paused, or failing when it paused itself after its failed runs; and why it needs attention: those failures,
 * or no bot to run it in its chat until one joins (D-197).
 * @param {{ enabled: boolean, failures?: number, waitingForBot?: boolean, chatTitle?: string | null }} routine
 */
export function routineState(routine) {
  const failing = !routine.enabled && routine.failures >= FAILURES_BEFORE_PAUSE;
  return {
    state: routine.enabled ? "running" : failing ? "failing" : "paused",
    why: failing
      ? `Paused after ${routine.failures} failed runs in a row`
      : routine.waitingForBot ? `Waiting for a bot to join ${routine.chatTitle || "its chat"}: add one there and it takes this over` : null
  };
}
