import { AsyncLocalStorage } from "node:async_hooks";
import { Worker } from "node:worker_threads";
import { ScriptError } from "../shared/sandbox.js";

const inScript = new AsyncLocalStorage();
// Host calls whose wait a run's wall clock doesn't count: a program on the computer keeps its own limit (D-146).
const UNTIMED = Object.freeze(["computer"]);
/** A run's wall time in words: whole seconds, or under one "its limit of less than a second". */
const wallWords = (ms) => {
  const seconds = Math.round(ms / 1000);
  return ms < 1000 ? "its limit of less than a second" : `${seconds} second${seconds === 1 ? "" : "s"}`;
};
// Warm workers nobody has used for this long stop; the next run starts one again (~80 ms).
export const IDLE_MS = 10 * 60 * 1000;

/**
 * The worker threads scripts run in.
 *
 * Worker threads for scripts (D-35). A few stay warm (starting one costs ~80 ms) until no run has ended for
 * IDLE_MS, so an idle server holds none; at most `size`
 * top-level runs at a time per server, the rest wait their turn. A run started while another
 * script's call is being answered (a rule checking that script's write) is nested: it skips the
 * queue, so runs can't wait on each other forever. A watchdog ends a run that outlives its wall
 * time by terminating its worker, and a worker that doesn't start within it; the next run gets a fresh one.
 * @param {{ warm?: number, size?: number }} [options]
 */
export function createScriptPool({ warm = 2, size = 4 } = {}) {
  const idle = [];
  const waiting = [];
  let active = 0;
  let closed = false;
  // Stops the warm workers once IDLE_MS pass with no run ending; each run's end starts the wait again.
  let cooling = null;

  function cool() {
    clearTimeout(cooling);
    cooling = setTimeout(() => {
      cooling = null;
      for (const worker of idle.splice(0)) worker.terminate();
    }, IDLE_MS);
    cooling.unref();
  }

  // A worker's start is bounded by its run's wall time: one that never says it's ready (its thread starved) would
  // otherwise hold the run's place for ever, and once every place held one, no script of the server ran again.
  const spawn = (wallMs) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./scriptWorker.js", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 64 } });
    const late = setTimeout(() => {
      worker.removeAllListeners("message");
      worker.terminate();
      reject(new ScriptError(`the sandbox didn't start within ${wallWords(wallMs)}`));
    }, wallMs);
    worker.once("message", () => {
      clearTimeout(late);
      resolve(worker);
    });
    worker.once("error", (error) => {
      clearTimeout(late);
      reject(error);
    });
  });

  async function take(nested, wallMs) {
    if (closed) throw new ScriptError("scripts are stopping on this server");
    if (!nested) {
      if (active >= size) await new Promise((resolve) => waiting.push(resolve));
      active += 1;
      // The pool closed while this run waited its turn: no worker is started for it.
      if (closed) {
        give(null, false, false);
        throw new ScriptError("scripts are stopping on this server");
      }
    }
    try {
      return idle.pop() || (await spawn(wallMs));
    } catch (error) {
      if (!nested) give(null, false, false);
      throw error;
    }
  }

  function give(worker, nested, healthy) {
    if (!nested) {
      active -= 1;
      waiting.shift()?.();
    }
    if (!worker) return;
    if (healthy && !closed && idle.length < warm) {
      idle.push(worker);
      cool();
    } else {
      worker.terminate();
    }
  }

  /**
   * Runs `code` with `input`; the script's host calls are answered by `call(group, name, args)`. The wall clock stops
   * while a call of an UNTIMED group is answered (a program on the computer, which keeps its own limit, D-146).
   * `today` is the day the script's `today()` answers ("YYYY-MM-DD"), `timeZone` the zone its `homeDay()` is in; its Date
   * reads this server's moment, given as it starts and with each answer (sandbox.js CLOCK). Each host call is answered in
   * this run's own context, as its caller's work: a worker answers in the one it was started in, which may be another
   * run's (a bot's step whose Stop and status line are its own, appWaits.js).
   */
  async function run({ code, input, cpuMs, memory, host, call, wallMs, today = null, timeZone = "UTC" }) {
    const nested = Boolean(inScript.getStore());
    const inRun = AsyncLocalStorage.snapshot();
    const worker = await take(nested, wallMs);
    return new Promise((resolve, reject) => {
      let over = false;
      const end = (healthy) => {
        over = true;
        clearTimeout(timer);
        worker.off("message", onMessage);
        worker.off("error", onFailure);
        worker.off("exit", onFailure);
        give(worker, nested, healthy);
      };
      let left = wallMs;
      let since = Date.now();
      const outOfTime = () => {
        end(false);
        reject(Object.assign(new ScriptError(`it ran longer than ${wallWords(wallMs)}`), { logs: [], calls: 0 }));
      };
      let timer = setTimeout(outOfTime, left);
      const pause = () => {
        clearTimeout(timer);
        left -= Date.now() - since;
      };
      const resume = () => {
        since = Date.now();
        timer = setTimeout(outOfTime, Math.max(left, 0));
      };
      const onFailure = (error) => {
        if (over) return;
        end(false);
        reject(new ScriptError(`the sandbox stopped: ${error?.message || error}`));
      };
      const onMessage = async (message) => {
        if (message.call !== undefined) {
          const paused = UNTIMED.includes(message.group);
          if (paused) pause();
          try {
            const value = await inRun(() => inScript.run(true, () => call(message.group, message.name, message.args)));
            if (!over) worker.postMessage({ answer: message.call, value: value === undefined ? null : value, now: Date.now() });
          } catch (error) {
            if (!over) worker.postMessage({ answer: message.call, error: String(error?.message || error), now: Date.now() });
          } finally {
            if (paused && !over) resume();
          }
          return;
        }
        if (!message.done) return;
        end(!message.retire);
        if (message.error) {
          reject(Object.assign(new ScriptError(message.error), { logs: message.logs, calls: message.calls, cpuMs: message.cpuMs }));
        } else {
          resolve({ value: message.value, logs: message.logs, calls: message.calls, cpuMs: message.cpuMs });
        }
      };
      worker.on("message", onMessage);
      worker.once("error", onFailure);
      worker.once("exit", onFailure);
      worker.postMessage({ run: { code, input, cpuMs, memory, host, today, timeZone, now: Date.now() } });
    });
  }

  async function close() {
    closed = true;
    clearTimeout(cooling);
    await Promise.all(idle.splice(0).map((worker) => worker.terminate()));
  }

  return Object.freeze({
    run,
    close
  });
}
