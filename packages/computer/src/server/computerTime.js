// A bot's computer is recorded for the time it's awake (D-206), as commands' computation is: a first block opened
// before it starts (computerManager's `withTime`), let go if it couldn't start, so it counts nothing, and the next
// opened before each runs out while it's awake, each renewal recording the whole seconds since the last record, so a
// server that crashes loses at most one block; the rest is recorded once it sleeps. One whose next block isn't allowed
// goes to sleep, saying so. A server that stops (D-19) records the rest of each computer still awake there before its
// shutdown is done, as it puts them away without each going to sleep.

/** What a computer whose next block isn't allowed says as it goes to sleep. */
export const TIME_REFUSED =
  "It went to sleep because your copy of Mercbot allowed it no more time. Wake it to try again, or ask whoever runs your copy about its limits.";

/**
 * @param {object} dependencies
 * @param {(computerId: string) => Promise<{ blockSeconds: number, renew: (seconds: number) => Promise<boolean>, settle: (seconds: number) => Promise<unknown>, release: () => Promise<unknown> }>} dependencies.start
 *   opens a computer's first block before it starts (refused: it throws); `renew(seconds)` records the whole seconds
 *   awake since the last record and opens the next block, `settle(seconds)` records the rest
 * @param {(computerId: string, why: string) => Promise<unknown>} dependencies.sleep puts a computer to sleep, saying why
 * @param {() => number} [dependencies.now] the time, in milliseconds, on a clock that only moves forward
 */
export function createComputerTime({ start, sleep, now = () => performance.now() }) {
  const awake = new Map();
  const recording = new Set();

  /**
   * Records an awake computer's whole seconds since its last record and opens its next block; one that isn't allowed
   * puts it to sleep. Seconds a renewal couldn't record are still owed, and recorded with the rest.
   */
  async function renew(computerId, entry) {
    if (awake.get(computerId) !== entry) return;
    const seconds = Math.floor((now() - entry.since) / 1000);
    entry.since += seconds * 1000;
    const renewed = await entry.hold.renew(seconds).catch(() => {
      entry.since -= seconds * 1000;
      return false;
    });
    if (!renewed && awake.get(computerId) === entry) await sleep(computerId, TIME_REFUSED).catch(() => {});
  }

  /**
   * Starts a computer with its first block opened, and keeps its time from when `launch` has started it: a start that
   * fails lets its block go, and records nothing.
   * @param {string} computerId
   * @param {() => Promise<unknown>} launch
   */
  async function withTime(computerId, launch) {
    const id = String(computerId);
    const hold = await start(id);
    try {
      await launch();
    } catch (error) {
      await hold.release().catch((failure) => console.warn("Letting go of a computer's time failed; it expires uncounted.", failure));
      throw error;
    }
    const entry = { hold, since: now(), timer: null };
    entry.timer = setInterval(() => renew(id, entry), hold.blockSeconds * 1000);
    entry.timer.unref();
    awake.set(id, entry);
  }

  /** Records the rest of an awake computer's time, the seconds since its last record, once. */
  function record(id) {
    const entry = awake.get(id);
    if (!entry) return;
    awake.delete(id);
    clearInterval(entry.timer);
    const done = entry.hold.settle((now() - entry.since) / 1000)
      .catch((error) => console.warn("Recording a computer's time failed.", error))
      .finally(() => recording.delete(done));
    recording.add(done);
  }

  /** A computer's new state: one that isn't waking or awake has the rest of its time recorded. */
  function changed(computerId, state) {
    if (state !== "waking" && state !== "awake") record(String(computerId));
  }

  /** The server is stopping: each computer still awake here has the rest of its time recorded, up to now, and every record is written. */
  async function stop() {
    for (const id of [...awake.keys()]) record(id);
    await Promise.all([...recording]);
  }

  return Object.freeze({
    withTime,
    changed,
    stop
  });
}
