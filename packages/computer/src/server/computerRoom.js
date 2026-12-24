import { existsSync } from "node:fs";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { sleep } from "./helperProcess.js";
import { toldPeople } from "./wakeLimits.js";

// Room for a computer on one server (computerManager.js): a free X display for its desktop, and a place among the
// computers it may run at once, made by putting the least recently used one that isn't busy to sleep (D-88).
const FIRST_DISPLAY = 110;
const LAST_DISPLAY = 499;

function displayInUse(display) {
  return existsSync(`/tmp/.X11-unix/X${display}`) || existsSync(`/tmp/.X${display}-lock`);
}

/**
 * @param {object} dependencies
 * @param {Map<string, object>} dependencies.computers the server's computers, by id
 * @param {number} dependencies.maxAwake how many may be awake (or waking) at once
 * @param {{ holds: (computer: object) => boolean }} dependencies.holds hand-overs' holds (computerHolds.js)
 * @param {{ running: (computer: object) => boolean }} dependencies.coding coding runs (codingRuns.js)
 * @param {(computerId: string) => Promise<unknown>} dependencies.putToSleep puts a computer away
 * @param {(event: object) => void} dependencies.noted told when room is made, or a computer refused for want of it
 */
export function createComputerRoom({ computers, maxAwake, holds, coding, putToSleep, noted }) {
  /** A display no computer here uses and no X server holds, from a random place, so servers on one machine rarely meet. */
  function freeDisplay() {
    const used = new Set([...computers.values()].map((computer) => computer.display).filter(Boolean));
    const start = FIRST_DISPLAY + Math.floor(Math.random() * (LAST_DISPLAY - FIRST_DISPLAY));
    for (let offset = 0; offset <= LAST_DISPLAY - FIRST_DISPLAY; offset += 1) {
      const display = FIRST_DISPLAY + ((start - FIRST_DISPLAY + offset) % (LAST_DISPLAY - FIRST_DISPLAY + 1));
      if (!used.has(display) && !displayInUse(display)) return display;
    }
    throw toldPeople("No free display for another computer.");
  }

  /**
   * A computer in the middle of a bot's work (a step running, or one in the last minute) is busy too, so another bot's
   * wake never closes it mid-task; so is one held for a hand-over, or whose bot is told that hold is ending (D-153), and
   * one still starting (D-280), whose start someone waits for and which putting it away wouldn't stop.
   */
  function busy(computer) {
    return holds.holds(computer) || computer.viewers > 0 || Boolean(computer.recorder?.active) || coding.running(computer) ||
      computer.working > 0 || Date.now() - computer.lastUsed < 60000 || Boolean(computer.starting);
  }

  async function evictIfFull(except, until) {
    // When every computer here is busy, wait up to 90 seconds (and no longer than the wake may take) for one to come free.
    for (const deadline = Math.min(Date.now() + 90000, until); ;) {
      const awake = [...computers.values()].filter((computer) => computer.state !== "asleep" && computer !== except);
      if (awake.length < maxAwake) return;
      const candidates = awake.filter((computer) => !busy(computer)).sort((a, b) => a.lastUsed - b.lastUsed);
      if (candidates[0]) {
        await putToSleep(candidates[0].computerId);
        noted({ kind: "made_room", computerId: candidates[0].computerId });
        return;
      }
      if (Date.now() > deadline) {
        noted({ kind: "refused", computerId: except.computerId, code: "computer_all_busy" });
        throw new AppError(503, `All ${maxAwake} computers are in use right now. Try again in a moment.`, { code: "computer_all_busy" });
      }
      await sleep(2000);
    }
  }

  return Object.freeze({
    freeDisplay,
    busy,
    evictIfFull
  });
}
