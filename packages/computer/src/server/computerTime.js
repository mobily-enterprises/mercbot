// A bot's computer is recorded for the time it's awake (D-73, the owner, 2026-12-02), as commands' computation is: a
// first block opened before it starts (computerManager's `withTime`), so a computer that couldn't start counts nothing,
// the next opened before each runs out while it's awake, and the seconds it was awake recorded once it sleeps. One
// whose next block isn't allowed goes to sleep, saying so.

/** What a computer whose next block isn't allowed says as it goes to sleep. */
export const TIME_REFUSED = "Its time ran out: the next ten minutes weren't allowed.";

/**
 * @param {object} dependencies
 * @param {(computerId: string) => Promise<{ blockSeconds: number, renew: () => Promise<boolean>, settle: (seconds: number) => Promise<unknown> }>} dependencies.start
 *   opens a computer's first block before it starts (refused: it throws)
 * @param {(computerId: string, why: string) => Promise<unknown>} dependencies.sleep puts a computer to sleep, saying why
 * @param {() => number} [dependencies.now] the time, in milliseconds
 */
export function createComputerTime({ start, sleep, now = () => Date.now() }) {
  const awake = new Map();

  /** Opens an awake computer's next block; one that isn't allowed puts it to sleep. */
  async function renew(computerId, entry) {
    if (awake.get(computerId) !== entry) return;
    const renewed = await entry.hold.renew().catch(() => false);
    if (!renewed && awake.get(computerId) === entry) await sleep(computerId, TIME_REFUSED).catch(() => {});
  }

  /**
   * Starts a computer with its first block opened, and keeps its time from when `launch` has started it: a start that
   * fails records none.
   * @param {string} computerId
   * @param {() => Promise<unknown>} launch
   */
  async function withTime(computerId, launch) {
    const id = String(computerId);
    const hold = await start(id);
    try {
      await launch();
    } catch (error) {
      await hold.settle(0).catch((failure) => console.warn("Letting go of a computer's time failed; it expires uncounted.", failure));
      throw error;
    }
    const entry = { hold, since: now(), timer: null };
    entry.timer = setInterval(() => renew(id, entry), hold.blockSeconds * 1000);
    entry.timer.unref();
    awake.set(id, entry);
  }

  /** A computer's new state: one that isn't waking or awake has its time recorded, the seconds it was awake. */
  function changed(computerId, state) {
    if (state === "waking" || state === "awake") return;
    const id = String(computerId);
    const entry = awake.get(id);
    if (!entry) return;
    awake.delete(id);
    clearInterval(entry.timer);
    entry.hold.settle((now() - entry.since) / 1000).catch((error) => console.warn("Recording a computer's time failed.", error));
  }

  return Object.freeze({
    withTime,
    changed
  });
}
