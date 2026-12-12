// One script run inside QuickJS (D-35, scripts): a fresh runtime and context with memory and stack
// limits, and an interrupt that stops the script once its own running time passes `cpuMs` (time
// spent waiting for the server's answers isn't counted). Only JSON crosses in either direction. Every
// moment the host is in the runtime counts, not only main(): handing values in and reading them out
// runs the guest's own code too (its JSON.parse or stringify, a toJSON, a `then` getter), which would
// otherwise hold the thread, the server's main one for formula functions, for ever.
// Used by the server's worker threads (async scripts with host calls) and, synchronously, for
// formula functions on the server and in the browser.
export class ScriptError extends Error {}

const LOG_LINES = 50;
const LOG_BYTES = 4096;

function limited(quickjs, { memory, stack = 256 * 1024 }) {
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(memory);
  runtime.setMaxStackSize(stack);
  return runtime;
}

function clock(cpuMs) {
  let spent = 0;
  let since = null;
  // Entered again while already in (a host function the guest calls): counted once.
  let depth = 0;
  const enter = () => {
    if ((depth += 1) === 1) since = performance.now();
  };
  const leave = () => {
    if ((depth -= 1) > 0) return;
    if (since !== null) spent += performance.now() - since;
    since = null;
  };
  return {
    enter,
    leave,
    /** Runs `work` on the clock. */
    timed: (work) => {
      enter();
      try {
        return work();
      } finally {
        leave();
      }
    },
    over: () => spent + (since === null ? 0 : performance.now() - since) > cpuMs,
    spent: () => Math.round(spent)
  };
}

function errorText(context, handle) {
  const error = context.dump(handle);
  handle.dispose();
  if (error && typeof error === "object") {
    const message = String(error.message ?? "");
    if (error.name === "InternalError" && message === "interrupted") return "it ran too long";
    if (/out of memory/iu.test(message)) return "it used too much memory";
    if (/stack overflow/iu.test(message)) return "it went too deep (stack overflow)";
    return [error.name, message].filter(Boolean).join(": ") || "it failed";
  }
  return String(error);
}

/** JSON in: a value becomes a handle through the guest's own JSON.parse. */
function toHandle(context, value) {
  const text = context.newString(JSON.stringify(value === undefined ? null : value));
  const json = context.getProp(context.global, "JSON");
  const parse = context.getProp(json, "parse");
  const result = context.callFunction(parse, json, text);
  for (const handle of [text, json, parse]) handle.dispose();
  // Stopped there (out of time or memory): said as any other stop is.
  if (result.error) throw new ScriptError(errorText(context, result.error));
  return result.value;
}

/** JSON out: anything that isn't plain data (functions, cycles) fails here, not later. */
function fromHandle(context, handle) {
  const json = context.getProp(context.global, "JSON");
  const stringify = context.getProp(json, "stringify");
  const result = context.callFunction(stringify, json, handle);
  json.dispose();
  stringify.dispose();
  if (result.error) throw new ScriptError(errorText(context, result.error));
  const text = result.value;
  const value = context.getString(text);
  text.dispose();
  return value === undefined || value === "undefined" ? null : JSON.parse(value);
}

function addConsole(context, logs) {
  let bytes = 0;
  const consoleObject = context.newObject();
  const log = context.newFunction("log", (...handles) => {
    const line = handles.map((handle) => {
      const value = context.dump(handle);
      return typeof value === "string" ? value : JSON.stringify(value);
    }).join(" ");
    if (logs.length < LOG_LINES && bytes < LOG_BYTES) {
      logs.push(line.slice(0, LOG_BYTES - bytes));
      bytes += line.length;
    }
  });
  for (const name of ["log", "info", "warn", "error"]) context.setProp(consoleObject, name, log);
  context.setProp(context.global, "console", consoleObject);
  log.dispose();
  consoleObject.dispose();
}

// A handle still alive when a run ends makes QuickJS refuse to free its runtime (it aborts, printing "Assertion
// failed: list_empty(&rt->gc_obj_list)"): runFunction and runScript free every one they take, however they end. Should
// one ever be left, the memory is the worker's, which is retired (`leaked`).
let leaked = false;
export const hasLeaked = () => leaked;
function release(context, runtime) {
  try {
    context.dispose();
    runtime.dispose();
  } catch {
    leaked = true;
  }
}

function loadMain(context, code, timer) {
  timer.enter();
  const loaded = context.evalCode(String(code), "script.js");
  timer.leave();
  if (loaded.error) throw new ScriptError(errorText(context, loaded.error));
  loaded.value.dispose();
  const main = context.getProp(context.global, "main");
  if (context.typeof(main) !== "function") {
    main.dispose();
    throw new ScriptError("the script must define a function called main");
  }
  return main;
}

/** A synchronous, pure function (formulas): no host calls, a few milliseconds, a small heap. */
export function runFunction(quickjs, code, args, { cpuMs = 100, memory = 8 * 1024 * 1024 } = {}) {
  const runtime = limited(quickjs, { memory });
  const timer = clock(cpuMs);
  runtime.setInterruptHandler(() => timer.over());
  const context = runtime.newContext();
  // All of it on the clock: it runs at once, start to end.
  timer.enter();
  // Every handle it takes, freed however it ends (stopped part way, its runtime couldn't be freed).
  const held = [];
  try {
    const main = loadMain(context, code, timer);
    held.push(main);
    const handles = args.map((value) => toHandle(context, value));
    held.push(...handles);
    const result = context.callFunction(main, context.undefined, ...handles);
    if (result.error) throw new ScriptError(errorText(context, result.error));
    held.push(result.value);
    if (context.typeof(result.value) === "object" && context.getPromiseState(result.value).type) {
      throw new ScriptError("a function used in formulas can't be async");
    }
    return fromHandle(context, result.value);
  } finally {
    for (const handle of held) if (handle.alive) handle.dispose();
    timer.leave();
    release(context, runtime);
  }
}

/** The day ("YYYY-MM-DD") a date and time falls on in a time zone; a date stays as it is; "" for none. */
function dayIn(zone, value) {
  const text = typeof value === "string" ? value : "";
  if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) return text;
  const moment = new Date(text);
  if (!text || Number.isNaN(moment.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(moment);
}

/**
 * A script's `today()`: the day it answers, "YYYY-MM-DD" (D-166, amended); and `homeDay(value)`: the day a date and time
 * falls on in the home's time zone `zone` (a date and time is kept in UTC, so its first ten characters are UTC's day),
 * a date as it is, "" for none, and today() without a value.
 */
function addToday(context, day, zone) {
  const today = context.newFunction("today", () => context.newString(day));
  context.setProp(context.global, "today", today);
  today.dispose();
  const homeDay = context.newFunction("homeDay", (...handles) =>
    context.newString(handles.length && context.typeof(handles[0]) !== "undefined" ? dayIn(zone, context.dump(handles[0])) : day));
  context.setProp(context.global, "homeDay", homeDay);
  homeDay.dispose();
}

// A script's clock (2026-12-12): `Date.now()` and `new Date()` answer the host's moment, as `today()` answers its day,
// so what a script stamps is the server's time, which a test holds still. Any other use of Date is the sandbox's own.
const CLOCK = `(now) => {
  const Real = globalThis.Date;
  const Clock = function Date(...args) {
    if (!new.target) return new Real(now()).toString();
    return args.length ? new Real(...args) : new Real(now());
  };
  Clock.prototype = Real.prototype;
  Real.prototype.constructor = Clock;
  Clock.now = () => now();
  Clock.parse = Real.parse;
  Clock.UTC = Real.UTC;
  globalThis.Date = Clock;
}`;

/** Sets the script's clock to `now()`, the host's moment in ms (CLOCK). */
function addClock(context, now) {
  const clock = context.unwrapResult(context.evalCode(CLOCK));
  const reading = context.newFunction("now", () => context.newNumber(now()));
  context.unwrapResult(context.callFunction(clock, context.undefined, reading)).dispose();
  reading.dispose();
  clock.dispose();
}

/**
 * A script run: `main(input)` may await the host's functions, given as { group: { name: true } }
 * (e.g. { records: { list: true } }) and served one at a time by `call(group, name, args)`. `today` is the day its
 * `today()` answers, "YYYY-MM-DD": the home's (scripts.js), or a test's own; `timeZone` the zone its `homeDay()` is in:
 * the home's, or UTC in a test; `now`, when given, answers the host's moment in ms, which its Date reads (CLOCK).
 */
export async function runScript(quickjs, { code, input, cpuMs = 1000, memory = 32 * 1024 * 1024, host = {}, call, today = null, timeZone = "UTC", now = null }) {
  const runtime = limited(quickjs, { memory });
  const timer = clock(cpuMs);
  runtime.setInterruptHandler(() => timer.over());
  const context = runtime.newContext();
  const logs = [];
  let calls = 0;
  // Calls the script made that haven't been answered yet.
  const unanswered = new Set();
  let queue = Promise.resolve();
  let finish = null;
  let done = false;
  const finished = new Promise((resolve) => (finish = (outcome) => {
    done = true;
    resolve(outcome);
  }));
  let promise = null;
  // The handles it takes besides main()'s promise, freed however it ends (as runFunction's): its main, its input and its
  // answer, each of which a refusal to hand in or read out (a BigInt, a cycle, out of time) would otherwise leave.
  const held = [];

  /** Runs the script's ready work, then sees whether main() has settled or is stuck. */
  const pump = () => {
    if (done || !context.alive) return;
    const jobs = timer.timed(() => runtime.executePendingJobs());
    if (jobs.error) return finish({ error: jobs.error });
    const state = context.getPromiseState(promise);
    // A plain (not async) main's result is the same handle as `promise`, freed with it.
    if (state.type === "fulfilled") finish({ value: state.value, own: !state.notAPromise });
    else if (state.type === "rejected") finish({ error: state.error });
    else if (!unanswered.size) finish({ stuck: true });
  };

  try {
    addConsole(context, logs);
    if (today) addToday(context, today, timeZone);
    if (now) addClock(context, now);
    for (const [group, names] of Object.entries(host)) {
      const object = context.newObject();
      for (const name of Object.keys(names)) {
        const fn = context.newFunction(name, (...handles) => {
          const args = handles.map((handle) => context.dump(handle));
          const deferred = context.newPromise();
          unanswered.add(deferred);
          calls += 1;
          // One call at a time per run: the next starts when the previous has answered.
          // Handing the answer in runs on the clock: resolving reads a `then` the guest may have given every object.
          queue = queue.then(() => call(group, name, args)).then(
            (value) => {
              unanswered.delete(deferred);
              if (!context.alive) return;
              timer.timed(() => {
                const handle = toHandle(context, value);
                deferred.resolve(handle);
                handle.dispose();
              });
            },
            (error) => {
              unanswered.delete(deferred);
              if (!context.alive) return;
              timer.timed(() => {
                const handle = context.newError(String(error?.message || error));
                deferred.reject(handle);
                handle.dispose();
              });
            }
          ).catch((error) => {
            // Handing the answer over failed (it ran out of time or memory doing so): the run ends.
            if (context.alive) finish({ failure: timer.over() ? "it ran too long" : String(error?.message || error) });
          }).then(pump);
          return deferred.handle;
        });
        context.setProp(object, name, fn);
        fn.dispose();
      }
      context.setProp(context.global, group, object);
      object.dispose();
    }
    const started = timer.timed(() => {
      const main = loadMain(context, code, timer);
      held.push(main);
      const inputHandle = toHandle(context, input);
      held.push(inputHandle);
      const called = context.callFunction(main, context.undefined, inputHandle);
      if (called.error) throw new ScriptError(errorText(context, called.error));
      return called;
    });
    promise = started.value;
    pump();
    const outcome = await finished;
    if (outcome.stuck) throw new ScriptError("it waited for something that never happens");
    if (outcome.failure) throw new ScriptError(outcome.failure);
    if (outcome.own) held.push(outcome.value);
    const value = timer.timed(() => {
      if (outcome.error) throw new ScriptError(errorText(context, outcome.error));
      return fromHandle(context, outcome.value);
    });
    return { value, logs, calls, cpuMs: timer.spent() };
  } catch (error) {
    if (error instanceof ScriptError) Object.assign(error, { logs, calls, cpuMs: timer.spent() });
    throw error;
  } finally {
    // Calls the script never awaited are dropped with it.
    for (const deferred of unanswered) deferred.dispose();
    for (const handle of held) if (handle.alive) handle.dispose();
    promise?.dispose();
    release(context, runtime);
  }
}
