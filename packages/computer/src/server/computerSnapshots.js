import { readBotTab } from "./browserTabs.js";
import { readApps } from "./openApps.js";

/**
 * Every 30 seconds an awake computer's cookies, open tabs, office apps and bot's tab are snapshotted, kept only when they
 * changed, so a machine that dies without warning loses at most that much of them (D-19, D-181, D-182). A frozen
 * computer is passed over (D-199): nothing in it can change until it's thawed, and it was snapshotted just before.
 * @param {object} dependencies
 * @param {Map<string, object>} dependencies.computers The server's computers, by id (computerManager.js).
 * @param {object} dependencies.apps The office apps on the desktop (computerManager.js `apps`).
 * @param {{ snapshot: (computerId: string, now: object) => Promise<string> }} dependencies.state Keeps a snapshot when
 *   it changed, and says what it holds (browserState.js).
 */
export function createComputerSnapshots({ computers, apps, state }) {
  /** One computer's snapshot now; one at a time, joined by whoever asks while it's taken. */
  function snapshot(computer) {
    computer.snapshotting ??= (async () => {
      const { cookies } = await computer.cdp.send("Storage.getCookies");
      await Promise.all([readApps(computer, apps), readBotTab(computer)]);
      computer.snapshotHeld = await state.snapshot(computer.computerId, {
        cookies,
        profileDir: computer.profile,
        url: computer.url,
        kept: computer.kept,
        last: computer.snapshotHeld
      });
    })().finally(() => (computer.snapshotting = null));
    return computer.snapshotting;
  }

  const timer = setInterval(async () => {
    for (const computer of computers.values()) {
      if (computer.state !== "awake" || !computer.cdp || computer.frozen) continue;
      try {
        await snapshot(computer);
      } catch {
        // The browser is busy or closing; the next round tries again.
      }
    }
  }, 30000);
  timer.unref();

  /** The server is shutting down: no more snapshots. */
  function stop() {
    clearInterval(timer);
  }

  return Object.freeze({
    snapshot,
    stop
  });
}
