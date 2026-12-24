/**
 * The live streams (server-sent events) one server keeps open, counted by whose they are (a home and a person,
 * "<home>:<person>"): each holds subscriptions and a keep-alive for as long as its page is open, so one person keeps a
 * few at a time (one a page) and no more than `most`. A server counts its own: each holds its own connections (D-15).
 * The answer to `whose` takes one of their places, or is null when they have `most` open already; calling it gives the
 * place back, once, however often it's called.
 * @param {number} most
 * @returns {(whose: string) => (() => void) | null}
 */
export function streamPlaces(most) {
  const open = new Map();
  return (whose) => {
    if ((open.get(whose) ?? 0) >= most) return null;
    open.set(whose, (open.get(whose) ?? 0) + 1);
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const left = open.get(whose) - 1;
      if (left > 0) open.set(whose, left);
      else open.delete(whose);
    };
  };
}
