// An awake computer nobody uses is frozen (D-199): its desktop sandbox paused, everything in it stopped where it is,
// holding its memory and using no CPU, until whatever uses it thaws it. The freeze lives on the computer's own entry
// (computerManager.js), `freezer` (the sandbox's freeze and thaw, from its start) and `frozen` (the freeze, under way or
// done, or null), in memory on the server running it, as the computer does.

/**
 * The freezing of one server's computers.
 * @param {object} dependencies
 * @param {(computer: object) => boolean} dependencies.busy Whether a computer is in use now or was in the last minute.
 * @param {(computer: object) => Promise<void>} dependencies.snapshot The computer's browser snapshotted, as every 30 s.
 * @param {(computerId: string) => Promise<unknown>} dependencies.putToSleep The computer put away.
 */
export function createComputerFreezing({ busy, snapshot, putToSleep }) {
  /**
   * Whether an awake computer may be frozen now: nobody watches its screen, no bot is acting on it and none has in the last
   * minute, nothing records or holds it, no coding run runs on it (busy), and no sign-in the person asked for is open on
   * it, whose pages may be waiting on the person by themselves (a code approved on a phone). `freezing` is the freeze
   * under way that asks, if any.
   */
  const freezable = (computer, freezing = null) => computer.state === "awake" && Boolean(computer.freezer) &&
    computer.frozen === freezing && !computer.starting && !computer.puttingAway && !busy(computer) &&
    !computer.chain?.startedFrom();

  /**
   * Freezes an idle computer: its browser snapshotted first, so what's saved is what's frozen, then every program in its
   * sandbox stopped where it is. A thaw asked for meanwhile, or a snapshot that fails (its browser busy), leaves it as it
   * was until the next round. A sandbox that can't be frozen stays as it was, and isn't tried again until its next wake.
   */
  function freeze(computer) {
    if (!freezable(computer)) return;
    const freezing = { thawing: null, wanted: false };
    computer.frozen = freezing;
    freezing.done = (async () => {
      const snapped = await snapshot(computer).then(() => true, () => false);
      if (!snapped || freezing.wanted || !freezable(computer, freezing)) return false;
      try {
        await computer.freezer.freeze();
        return true;
      } catch (error) {
        console.warn(`Computer ${computer.computerId} couldn't be frozen; it stays awake as it was: ${error.message}`);
        computer.freezer = null;
        return false;
      }
    })().then((frozen) => {
      if (!frozen && computer.frozen === freezing && !freezing.thawing) computer.frozen = null;
      return frozen;
    });
  }

  /** Thaws a frozen computer, once it's frozen if that's under way: everything in it carries on where it stopped. */
  function thaw(computer) {
    const freezing = computer.frozen;
    if (!freezing) return Promise.resolve();
    freezing.wanted = true;
    freezing.thawing ??= freezing.done.then(async (frozen) => {
      if (frozen) await computer.freezer.thaw();
    }).finally(() => {
      if (computer.frozen === freezing) computer.frozen = null;
    });
    return freezing.thawing;
  }

  /**
   * An awake computer, thawed: true, or false once one that couldn't be thawed has been put to sleep, to start afresh
   * on its next wake with the browser saved as it was frozen.
   */
  async function thawed(computer) {
    try {
      await thaw(computer);
      return true;
    } catch (error) {
      console.warn(`Computer ${computer.computerId} couldn't be thawed, so it's put to sleep: ${error.message}`);
      await putToSleep(computer.computerId);
      return false;
    }
  }

  return Object.freeze({
    freeze,
    thaw,
    thawed
  });
}
