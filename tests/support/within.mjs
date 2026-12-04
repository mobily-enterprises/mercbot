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
