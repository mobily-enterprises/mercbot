/**
 * `promise`'s value, or `otherwise` once `ms` have passed without one: a wait that ends a test by its own words rather
 * than hanging it.
 * @template T, U
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {U} otherwise
 * @returns {Promise<T | U>}
 */
export function within(promise, ms, otherwise) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, otherwise);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * `promise`, or a failure once `ms` of real time pass without it: a time limit only for a hang. `what` names what didn't
 * happen ("<what> didn't happen within 10 seconds"), or is a function answering the failure's whole message, read when it
 * fails. The failure is the waiter's; it is never unhandled when no one waits.
 * @template T
 * @param {Promise<T>} promise
 * @param {string | (() => string)} what
 * @param {number} [ms]
 * @returns {Promise<T>}
 */
export function withinOrFail(promise, what, ms = 10_000) {
  let timer;
  const limit = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(typeof what === "function" ? what() : `${what} didn't happen within ${ms / 1000} seconds`)), ms);
  });
  const settled = Promise.race([promise, limit]).finally(() => clearTimeout(timer));
  settled.catch(() => {});
  return settled;
}
