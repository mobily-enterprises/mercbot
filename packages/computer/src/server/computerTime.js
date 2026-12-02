// A bot's computer is recorded for the time it's awake (D-206), as commands' computation is: a first block opened
// before it starts (computerManager's `withTime`), let go if it couldn't start, so it counts nothing,
// the next opened before each runs out while it's awake, and the seconds it was awake recorded once it sleeps. One
// whose next block isn't allowed goes to sleep, saying so. A server that stops (D-19) records the time of each computer
// still awake there before its shutdown is done, as it puts them away without each going to sleep.

/** What a computer whose next block isn't allowed says as it goes to sleep. */
export const TIME_REFUSED = "Its time ran out: the next ten minutes weren't allowed.";

/**
 * @param {object} dependencies
 * @param {(computerId: string) => Promise<{ blockSeconds: number, renew: () => Promise<boolean>, settle: (seconds: number) => Promise<unknown>, release: () => Promise<unknown> }>} dependencies.start
 *   opens a computer's first block before it starts (refused: it throws)
 * @param {(computerId: string, why: string) => Promise<unknown>} dependencies.sleep puts a computer to sleep, saying why
 * @param {() => number} [dependencies.now] the time, in milliseconds, on a clock that only moves forward
 */
export function createComputerTime({ start, sleep, now = () => performance.now() }) {
  const awake = new Map();
  const recording = new Set();

  /** Opens an awake computer's next block; one that isn't allowed puts it to sleep. */
  async function renew(computerId, entry) {
    if (awake.get(computerId) !== entry) return;
    const renewed = await entry.hold.renew().catch(() => false);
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

  /** Records an awake computer's time, the seconds it was awake, once. */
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

  /** A computer's new state: one that isn't waking or awake has its time recorded, the seconds it was awake. */
  function changed(computerId, state) {
    if (state !== "waking" && state !== "awake") record(String(computerId));
  }

  /** The server is stopping: each computer still awake here has its time recorded, up to now, and every record is written. */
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
