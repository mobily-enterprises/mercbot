// What the toolbox tests of a home's own storage mounts (driveMount and ownStorageIdle) share: the mount's clock is moved
// (moduleClock), never waited out, while its rclone, a real process, gets real time to start in.

/** This process's child processes still running (the mounts' rclones, and any stand-in a test runs as one). */
export const childProcesses = () => process.getActiveResourcesInfo().filter((kind) => kind === "ProcessWrap").length;

/**
 * Runs the mount's `work`, moving its clock past each short pause it takes on the way: while it waits for its rclone, a
 * real process, to start answering, that process gets real time to start in.
 * @template T
 * @param {{ timeouts: () => number, advance: (ms: number) => Promise<void> }} clock the mount's (moduleClock)
 * @param {Promise<T>} work
 * @returns {Promise<T>}
 */
export async function moving(clock, work) {
  let done = false;
  const going = work.finally(() => (done = true));
  while (!done) {
    if (clock.timeouts()) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await clock.advance(150);
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return going;
}
