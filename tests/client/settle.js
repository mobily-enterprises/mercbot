// The work a test's call, press or stand-in's answer started, let run before the test looks at what it left. A test
// whose clock is held (vi.useFakeTimers) moves the clock instead (vi.advanceTimersByTimeAsync).

/** One turn of the event loop (a timer of 0): every answer already given has come in, with what it started. */
export const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Ten promise steps and no turn of the event loop: the answers given and the updates they start, never a timer. */
export async function promiseSteps() {
  for (let step = 0; step < 10; step += 1) await Promise.resolve();
}
