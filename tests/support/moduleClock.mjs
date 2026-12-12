// A clock a test moves, for the timers one module of Mercbot sets itself: the module's own pauses (a heartbeat, the
// wait for a check to come back, a reconnect) pass in one step, at their real length, never waited out in real time
// and never shortened by an option the product takes only for its tests.
const HELPER = import.meta.filename;
// The longest delay Node's timers keep (2^31 - 1 ms, about 24.8 days); a longer one runs after 1 ms.
const TIMEOUT_MAX = 2 ** 31 - 1;
// How long passTimeout waits, in real time, for the module to set the timeout it passes: a bound that only catches a
// module that never sets it (a sandbox or a browser starting first takes seconds). In a node test JSKIT's 10 s a test
// ends such a wait first; this bound ends the Test Preview's (testPreviewClock.mjs), which no test's limit times.
const HANG_MS = 60_000;

/**
 * Holds every setTimeout and setInterval that `file` (the end of its path, as a stack names it) calls itself until
 * `advance(ms)` passes their time, and answers its own performance.now() with the moved clock; every other timer and
 * reading (the database driver's, the test's own) runs as usual. A held timer takes its delay as Node's do (below 1 ms
 * or past TIMEOUT_MAX, 1 ms), answers unref, ref and hasRef as Node's do, and clearing it takes it away. The mocks end
 * with the test.
 *
 * With `within`, the timers a library sets while the module calls it are the module's too (a browser library's limit on
 * a wait the module asks for, set as the module calls it); with `dates`, the module's own Date.now() reads the moved
 * clock as well, from the real time when the clock was made.
 * @param {{ mock: { method: (object: object, name: string, implementation: Function) => unknown } }} context
 * @param {string | string[]} file one file, or several that share the clock (a server's background loops)
 * @param {{ within?: boolean, dates?: boolean }} [options]
 */
export function moduleClock(context, file, { within = false, dates = false } = {}) {
  const real = { setTimeout, setInterval, clearTimeout, clearInterval, now: performance.now.bind(performance), date: Date.now };
  const pending = new Set();
  const made = [];
  const held = new WeakSet();
  const startedAt = real.date();
  let now = 0;
  // The frames of a call, past this helper and Node's own: `depth` of them, else as many as a stack has.
  const frames = (depth = Error.stackTraceLimit) => {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = depth;
    try {
      return String(new Error().stack).split("\n").slice(1).filter((line) => !line.includes(HELPER) && !line.includes("node:"));
    } finally {
      Error.stackTraceLimit = limit;
    }
  };
  // The module called it itself, not code it called into: the first frame. Several files share one clock as one module.
  const files = [file].flat();
  const inModule = (line) => files.some((name) => line.includes(name));
  const own = () => {
    const first = frames()[0];
    return first ? inModule(first) : false;
  };
  // A timer is the module's when it set it itself or, `within`, when it's set anywhere in a call the module made.
  const ours = within ? () => frames(60).some(inModule) : own;

  function hold(work, ms, args, repeats) {
    // Node's own rule for a delay: one below 1 ms, or past the longest it can time, is 1 ms, the latter with its warning.
    const asked = Number(ms);
    if (asked > TIMEOUT_MAX) process.emitWarning(`${asked} does not fit into a 32-bit signed integer.\nTimeout duration was set to 1.`, "TimeoutOverflowWarning");
    const delay = asked >= 1 && asked <= TIMEOUT_MAX ? asked : 1;
    let referenced = true;
    const timer = {
      at: now + delay,
      every: repeats ? delay : 0,
      run: () => work(...args),
      unref: () => ((referenced = false), timer),
      ref: () => ((referenced = true), timer),
      hasRef: () => referenced
    };
    held.add(timer);
    pending.add(timer);
    made.push(timer);
    return timer;
  }
  const clear = (realClear) => (timer) => (held.has(timer) ? pending.delete(timer) : realClear(timer));
  context.mock.method(globalThis, "setTimeout", (work, ms, ...args) => (ours() ? hold(work, ms, args, false) : real.setTimeout(work, ms, ...args)));
  context.mock.method(globalThis, "setInterval", (work, ms, ...args) => (ours() ? hold(work, ms, args, true) : real.setInterval(work, ms, ...args)));
  context.mock.method(globalThis, "clearTimeout", clear(real.clearTimeout));
  context.mock.method(globalThis, "clearInterval", clear(real.clearInterval));
  context.mock.method(performance, "now", () => (own() ? now : real.now()));
  if (dates) context.mock.method(Date, "now", () => (own() ? startedAt + now : real.date()));

  const due = (end) => [...pending].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
  const timeouts = () => [...pending].filter((timer) => !timer.every);
  /** Moves the clock `ms` on: each timer whose time comes runs, in order, and what it starts gets a turn of the event loop. */
  async function advance(ms) {
    const end = now + ms;
    for (let timer = due(end); timer; timer = due(end)) {
      now = timer.at;
      if (timer.every) timer.at += timer.every;
      else pending.delete(timer);
      timer.run();
      await new Promise((resolve) => setImmediate(resolve));
    }
    now = end;
  }
  return {
    /** The module's timers still waiting (an interval waits until cleared). */
    pending,
    /** Every timer the module set. */
    made,
    /** How many of its setTimeouts wait now. */
    timeouts: () => timeouts().length,
    /** How far the clock has moved. */
    now: () => now,
    advance,
    /**
     * Waits, a turn of the event loop at a time, until the module has set a timeout (a wait it begins next), then moves
     * the clock `ms` on. Answers the timeouts that were waiting then and wait still: none when `ms` was their length.
     * Fails, naming the module's files, when the module sets none in HANG_MS of real time.
     */
    async passTimeout(ms) {
      const giveUpAt = real.now() + HANG_MS;
      while (!timeouts().length) {
        if (real.now() > giveUpAt) throw new Error(`passTimeout(${ms}) waited ${HANG_MS / 1000} s for a timeout from ${files.join(", ")}, and it set none.`);
        await new Promise((resolve) => setImmediate(resolve));
      }
      const waiting = timeouts();
      await advance(ms);
      return waiting.filter((timer) => pending.has(timer));
    }
  };
}
