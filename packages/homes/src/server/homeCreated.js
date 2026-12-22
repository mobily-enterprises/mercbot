// What a home gets as it's made: JSKIT runs its one workspace-created participant inside the creation's transaction,
// once the home, its owner's membership and its settings are written, and a step that throws undoes the creation. Mercbot
// gives that participant here, and each feature that writes something for a new home adds its step through
// `mercbot.home-created` (the apps: the home's currency, its owner's), as may a copy built on Mercbot.

/**
 * The participant and `homeCreated.step(step)`: each step runs in turn as `step(created, options)`, with JSKIT's
 * `{ workspace, owner }` and the options that join the creation's transaction.
 */
export function createHomeCreated() {
  const steps = [];
  /**
   * @param {{ workspace: object, owner: object }} created
   * @param {{ trx: unknown, context?: object }} options
   */
  async function participant(created, options) {
    for (const step of steps) await step(created, options);
  }
  /** @param {(created: { workspace: object, owner: object }, options: { trx: unknown, context?: object }) => Promise<void>} work */
  function step(work) {
    steps.push(work);
  }
  return Object.freeze({
    participant,
    homeCreated: Object.freeze({ step })
  });
}
