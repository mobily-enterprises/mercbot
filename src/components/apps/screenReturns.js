// A screen comes back as the person left it (D-292): its own values (the shops picked, a search, a chosen tab) are kept
// as they leave it, and given back when they return to it with Back, Forward or Up, never when a button or the
// navigation opens it afresh. Only the values come back: its data is read again with them, so what changed meanwhile
// (a thing ticked off in the shop's walk) shows as it is now.

/** Whether the move just made returns to a screen: a step through history, or the shell's Up, which carries its scroll. */
export const returns = ({ popped, historyState }) => Boolean(popped || historyState?.restoreScroll);

/** The values of the screens an app's frame has shown, by screen and params, until the person returns to them. */
export function screenMemory() {
  const left = new Map();
  const at = (key, params) => `${key} ${JSON.stringify(params || {})}`;
  return {
    /** The screen `key` with `params` is left with these values. */
    leave(key, params, values) {
      left.set(at(key, params), { ...values });
    },
    /** The values the screen was left with, once: it is on show again, and is kept again as it is next left. */
    returnTo(key, params) {
      const values = left.get(at(key, params)) ?? null;
      left.delete(at(key, params));
      return values;
    }
  };
}
