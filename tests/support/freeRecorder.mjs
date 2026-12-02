// The meter's recorder for tests that build a meter but no bots service (the computers', say): a module of its own, so
// they needn't load botDoubles.mjs and the whole bots service with it. botDoubles.mjs's neutral meter uses it too.

/** A recorder that records nothing and refuses nothing. */
export const FREE_RECORDER = Object.freeze({
  open: async () => ({ id: "0" }),
  finish: async () => true,
  release: async () => true,
  startComputation: async () => ({ id: "0" }),
  renewComputation: async () => true,
  finishComputation: async () => true,
  startComputerTime: async () => ({ id: "0" }),
  renewComputerTime: async () => true,
  finishComputerTime: async () => true
});
