// What one operation reads and never changes itself, read once for it: an app's test run (appTests.js) reads who runs
// it (their role in the home, which every read and save of a private table asks), the rules each save runs and the
// scripts each screen runs, for every step of every test, and none of them changes while it runs. The memo is a Map
// carried on the gate ctx as `memo` and on a script run's reach, so the copies a call makes of its ctx share it; it is
// made when the operation starts and goes with it, so nothing it holds outlives the operation that read it. A call
// without one reads as it always did.

/** `ctx` with a memo of its own for the operation it starts, or as it is when it already carries one. */
export const withMemo = (ctx) => (ctx.memo ? ctx : { ...ctx, memo: new Map() });

/**
 * What `read` answers, read once per `key` in `memo`; with no memo, read every time. A read that fails is forgotten, so
 * the next asks again.
 * @template T
 * @param {Map<string, Promise<unknown>> | null | undefined} memo
 * @param {string} key
 * @param {() => Promise<T>} read
 * @returns {Promise<T>}
 */
export function remembered(memo, key, read) {
  if (!memo) return read();
  if (!memo.has(key)) {
    const reading = Promise.resolve().then(read);
    memo.set(key, reading);
    reading.catch(() => memo.get(key) === reading && memo.delete(key));
  }
  return /** @type {Promise<T>} */ (memo.get(key));
}
