// The way a background loop waits for work (D-15, D-222): it looks when the writer of its work wakes it (a notice, which
// reaches every server), and otherwise sleeps until the time its last look named, the earliest due time or lease end
// it knows of, or at most FALLBACK_MS: the slow look that finds what no notice told of, such as a lease a stopped
// server left. A loop that waits for nothing sends its database nothing between its looks.

/** The longest a loop sleeps: a stopped server's lease is taken over at most this long after it ends. */
export const FALLBACK_MS = 60_000;
/** After a look that failed (the database unreachable), the next one. */
export const RETRY_MS = 5_000;
/**
 * A due time already past when the look that named it ended: work another server holds the lock of right now, or one
 * the database's clock doesn't think due yet. Looked at again this soon, not at once, so the loop never spins.
 */
export const PAST_DUE_MS = 1_000;
/** Past a whole minute, for loops whose work falls due on whole minutes (a schedule's): the clocks may differ that much. */
const MINUTE_MARGIN_MS = 1_000;
/** The longest delay Node's timers keep (2^31 - 1 ms, about 24.8 days): a longer one runs after 1 ms, not when asked. */
export const LONGEST_TIMER_MS = 2 ** 31 - 1;

/**
 * The delay a timer for `at` is set with at `now` (both milliseconds since 1970): none for a time past, and at most
 * LONGEST_TIMER_MS, so a time far off never runs at once; an owner whose timer ends before `at` sets it again then.
 * `now` is the caller's own Date.now(), so a test's clock for the caller (moduleClock) moves it too.
 * @param {number} at
 * @param {number} now
 */
export const delayUntil = (at, now) => Math.min(Math.max(0, at - now), LONGEST_TIMER_MS);

/**
 * The first of some times (Dates, ISO strings or milliseconds; missing ones left out), as a Date, or null when there
 * are none: when a loop's next piece of work falls due, from a read's measures.
 * @param {...(Date | string | number | null | undefined)} times
 */
export function earliest(...times) {
  const known = times.filter((time) => time != null).map((time) => new Date(time).getTime()).filter(Number.isFinite);
  return known.length ? new Date(Math.min(...known)) : null;
}

/**
 * Starts a loop that looks at once, then whenever it's woken and whenever its sleep ends. `look` does the work it finds
 * and answers when to look again: a time (milliseconds since 1970, or a Date) or nothing, for the fallback. A wake while
 * a look runs has it look again as soon as it ends. With `onTheMinute`, the fallback ends just past the next whole
 * minute, so work due on a whole minute (a routine's or a timetable's next run) is found when it falls due. `looked`
 * settles once its first look (and any look a wake during it asked for) has ended, whatever it answered: what the loop
 * had to claim as it started is claimed by then.
 * @param {object} settings
 * @param {() => Promise<number | Date | null | undefined>} settings.look
 * @param {(error: unknown) => void} [settings.failed] hears a look that threw; it's tried again after RETRY_MS
 * @param {boolean} [settings.onTheMinute]
 * @returns {{ wake: () => void, wakeAt: (at: number) => void, stop: () => Promise<void>, looked: Promise<void> }}
 */
export function startWakeLoop({ look, failed = () => {}, onTheMinute = false }) {
  let stopped = false;
  let running = null;
  let again = false;
  let timer = null;
  let timerAt = Infinity;
  // A time wakeAt named while a look ran: the sleep after it ends no later.
  let asked = Infinity;
  let lookedOnce;
  const looked = new Promise((resolve) => {
    lookedOnce = resolve;
  });

  /** Sleeps until `at`, a time in milliseconds, unless already asleep until sooner. */
  function sleepUntil(at) {
    if (stopped || running || at >= timerAt) return;
    clearTimeout(timer);
    timerAt = at;
    // A wake earlier than `at` (a time past the longest timer) only looks sooner.
    timer = setTimeout(wake, delayUntil(at, Date.now()));
    timer.unref();
  }

  /** When a look that answered `next` sleeps until. */
  function nextLook(next) {
    const now = Date.now();
    const fallback = onTheMinute ? Math.ceil((now + 1) / 60_000) * 60_000 + MINUTE_MARGIN_MS : now + FALLBACK_MS;
    const due = next instanceof Date ? next.getTime() : Number(next);
    if (next == null || !Number.isFinite(due)) return fallback;
    return due <= now ? now + PAST_DUE_MS : Math.min(due, fallback);
  }

  /** Looks now, or, while a look runs, once more as soon as it ends. */
  function wake() {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    clearTimeout(timer);
    timer = null;
    timerAt = Infinity;
    running = (async () => {
      for (;;) {
        again = false;
        let next;
        try {
          next = nextLook(await look());
        } catch (error) {
          failed(error);
          next = Date.now() + RETRY_MS;
        }
        if (!again || stopped) return next;
      }
    })().then((next) => {
      running = null;
      lookedOnce();
      const at = Math.min(next, asked);
      asked = Infinity;
      sleepUntil(at);
    });
  }

  /** Brings the next look forward to `at` (milliseconds since 1970), when it would come later: work known to fall due then. */
  function wakeAt(at) {
    if (at <= Date.now()) wake();
    else if (running) asked = Math.min(asked, at);
    else sleepUntil(at);
  }

  /** Looks no more; answers once the look in progress, if any, has ended. */
  async function stop() {
    stopped = true;
    clearTimeout(timer);
    timer = null;
    await running;
  }

  wake();
  return Object.freeze({
    wake,
    wakeAt,
    stop,
    looked
  });
}
