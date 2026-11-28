// A computer held for a hand-over (D-14) stays awake for the person for an hour at most, and 5 minutes before that ends
// its bot is told, so it can keep what's on the screen (D-153). The hold lives on the computer's own entry
// (computerManager.js), in memory on the server running it, as the computer does.

/**
 * The holds of one server's computers, each kept on its entry as `heldUntil`, `warned` and `warning`.
 * @param {object} dependencies
 * @param {number} dependencies.ms How long a hold keeps its computer awake at most.
 * @param {number} dependencies.warningMs How long before a hold ends its bot is told.
 * @param {(computerId: string) => Promise<unknown>} dependencies.holdEnding Told once when a hold ends in `warningMs`; the
 *   computer counts as held until it resolves, and an answer of false (its bot was busy) has it told again at the next
 *   round, while the hold lasts.
 */
export function createComputerHolds({ ms, warningMs, holdEnding }) {
  /** Held from now (the hand-over's card posted), or not (it was answered): either way the computer was just used. */
  function hold(computer, held) {
    Object.assign(computer, { heldUntil: held ? Date.now() + ms : 0, warned: false, lastUsed: Date.now() });
  }

  /** Whether the computer is held now, or its bot is being told its hold is ending: busy either way. */
  const holds = (computer) => Date.now() < (computer.heldUntil || 0) || Boolean(computer.warning);

  /** Each round of the idle timer: an awake computer in its hold's last minutes has its bot told, once per hold. */
  function warnIfEnding(computer) {
    const now = Date.now();
    if (computer.state !== "awake" || computer.warned || now < computer.heldUntil - warningMs || now >= computer.heldUntil) return;
    Object.assign(computer, { warned: true, warning: true });
    Promise.resolve()
      .then(() => holdEnding(computer.computerId))
      .then((told) => {
        if (told === false) computer.warned = false;
      })
      .catch((error) => console.warn(`Telling bot ${computer.computerId} its computer's hold ends soon failed: ${error?.message || error}`))
      .finally(() => {
        computer.warning = false;
      });
  }

  return Object.freeze({
    hold,
    holds,
    warnIfEnding
  });
}

/**
 * Who hears that a held computer's hold ends soon (the bots, to give its bot a turn in its chat): `told(computerId)` tells
 * each listener with the computer's seat in its chat (`placeOf`, records.directory.computerOf's ComputerPlace) and answers
 * once every one has, false when one couldn't start yet; `onHoldEnding(listener)` adds one, answering how to remove it.
 * @param {(computerId: string) => Promise<object | null>} placeOf
 */
export function holdEndingListeners(placeOf) {
  const listeners = new Set();
  return Object.freeze({
    async told(computerId) {
      const place = await placeOf(computerId);
      if (!place) return true;
      const answers = await Promise.all([...listeners].map((listener) => listener({ computerId: String(computerId), place })));
      return !answers.includes(false);
    },
    onHoldEnding(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  });
}
