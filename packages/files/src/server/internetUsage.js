import { sizeText } from "./gateway.js";

// Bots' commands' internet limits that outlast one command (D-127), kept in the database since a home's bots run on
// several servers (D-15): the home's internet a day (`internet_days`, one row per home and UTC day, both ways added
// up) and each bot's new connections a minute (`internet_minutes`, one row per bot). A command's gateway (gateway.js)
// lets bytes through only from a share of the home's day it took first: SHARE_BYTES at a time, in one statement on
// the day's row, granted only while the day's taken bytes are below its limit, so the home's gateways, on this server
// or another, take from one figure and together never let through more than the day, however slowly anything is
// written; the last share is cut to what the day has left, and a chunk past it passes only in part. Taking waits:
// the gateway holds that connection's bytes until it has. What it let through it counts, and writes in one statement
// at a time: every FLUSH_MS while bytes move, once FLUSH_BYTES are waiting, and when it closes, never once a
// connection; as it closes it gives back what it took and didn't use. A bot's connections are taken from its
// minute a few at a time (LEASE_MOST at most), and what a gateway took but didn't use goes back when it closes. A
// write that fails is tried again after a pause, FLUSH_MS and twice as long each time up to RETRY_MOST_MS, never at
// once: a database that refuses isn't asked again with every chunk. While the database can't give a share, a gateway
// lets through one share of its own at most, then refuses (uncountedMessage) until a share is taken again.

const MB = 1024 ** 2;
const MINUTE_MS = 60 * 1000;
const FLUSH_MS = 10 * 1000;
const FLUSH_BYTES = 64 * MB;
const SHARE_BYTES = 64 * MB;
const RETRY_MOST_MS = 5 * MINUTE_MS;
const LEASE_MOST = 16;
/** A home's days are kept this long, then removed (the shell's hourly sweep). */
const DAYS_KEPT = 14;

/** The limits' Env names, and their defaults when a name is unset (D-127). */
export const INTERNET_ENV = Object.freeze({
  MERCBOT_INTERNET_COMMAND_IN_MB: 2048,
  MERCBOT_INTERNET_COMMAND_OUT_MB: 200,
  MERCBOT_INTERNET_CONNECTIONS_PER_MINUTE: 120,
  MERCBOT_INTERNET_HOME_DAY_MB: 20480
});

/** The search entries internet_days and internet_minutes add. */
export const INTERNET_DAY_FILTERS = Object.freeze({
  dayBefore: { type: "date", actualField: "day", filterOperator: "<" },
  takenBelow: { type: "integer", actualField: "bytesTaken", filterOperator: "<" }
});
export const INTERNET_MINUTE_FILTERS = Object.freeze({
  minuteBefore: { type: "integer", actualField: "minute", filterOperator: "<" },
  connectionsAtMost: { type: "integer", actualField: "connections", filterOperator: "<=" }
});

/**
 * The limits from the server's env: each name's positive number, else its default (a value that isn't one is said
 * once, as the server starts). Bytes, and connections a minute.
 * @param {Record<string, string | undefined>} env
 * @returns {{ commandIn: number, commandOut: number, perMinute: number, homeDay: number }}
 */
export function internetLimits(env = {}) {
  const read = (name) => {
    const fallback = INTERNET_ENV[name];
    const given = env[name];
    if (given == null || String(given).trim() === "") return fallback;
    const value = Number(given);
    if (Number.isFinite(value) && value > 0) return value;
    console.warn(`${name} is "${given}", which isn't a positive number, so its default, ${fallback}, applies.`);
    return fallback;
  };
  return Object.freeze({
    commandIn: Math.round(read("MERCBOT_INTERNET_COMMAND_IN_MB") * MB),
    commandOut: Math.round(read("MERCBOT_INTERNET_COMMAND_OUT_MB") * MB),
    perMinute: Math.max(1, Math.floor(read("MERCBOT_INTERNET_CONNECTIONS_PER_MINUTE"))),
    homeDay: Math.round(read("MERCBOT_INTERNET_HOME_DAY_MB") * MB)
  });
}

/** The day (UTC) a moment is in, "YYYY-MM-DD". */
const dayOf = (at) => at.toISOString().slice(0, 10);
/** The next midnight UTC after a moment. */
const midnightAfter = (at) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1));

/** How long until a moment, as people read it: "3 h 5 min", "12 min", "less than a minute". */
function untilText(ms) {
  const minutes = Math.ceil(ms / MINUTE_MS);
  if (ms < MINUTE_MS) return "less than a minute";
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${minutes} min`;
}

/**
 * What a bot is told when its home's day is spent: why a connection was refused, or why its connections ended.
 * @param {number} homeDay
 * @param {Date} at
 * @param {"refused" | "ended"} how
 */
export function dayMessage(homeDay, at, how) {
  const what = how === "ended" ? "ended this command's internet connections" : "refused a connection";
  return `Mercbot's gateway ${what}: this home's commands have used ${sizeText(homeDay)} of internet today, the most a ` +
    `home's commands may use in a day. It starts again at midnight UTC, in ${untilText(midnightAfter(at) - at)}.`;
}

/** What a bot is told when it opens more connections in a minute than it may. */
export function minuteMessage(perMinute, at) {
  const seconds = Math.max(1, Math.ceil((MINUTE_MS - (at.getTime() % MINUTE_MS)) / 1000));
  return `Mercbot's gateway refused a connection: slow down. This bot opened ${perMinute} new internet connections ` +
    `this minute, the most a bot may; try again in ${seconds} s.`;
}

/**
 * What a bot is told when its home's day can't be taken from (the database refuses) and its gateway's own share is
 * spent: why a connection was refused, or why its connections ended.
 * @param {"refused" | "ended"} how
 */
export function uncountedMessage(how) {
  const what = how === "ended" ? "ended this command's internet connections" : "refused a connection";
  return `Mercbot's gateway ${what}: Mercbot can't count this home's internet right now. Try again in a few minutes.`;
}

/**
 * @param {object} dependencies
 * @param {object} dependencies.internetDays the internet_days handle
 * @param {object} dependencies.internetMinutes the internet_minutes handle
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {ReturnType<typeof internetLimits>} dependencies.limits
 * @param {() => Date} [dependencies.now]
 */
export function createInternetUsage({ internetDays, internetMinutes, systemContext, limits, now = () => new Date() }) {
  const inHome = (workspaceId) => ({
    context: systemContext("count and limit the internet a home's bot commands use, in that home").forWorkspace(String(workspaceId))
  });
  const plus = (handle, field, amount) => handle.raw("?? + ?", [handle.column(field, ""), amount]);

  /** The home's day, read: its row's totals, or none yet. */
  async function readDay(workspaceId, day, options = inHome(workspaceId)) {
    const [row] = await internetDays.queryAll({ filters: { day }, fields: ["bytesIn", "bytesOut", "connections"], take: 1 }, options);
    return { bytesIn: Number(row?.bytesIn) || 0, bytesOut: Number(row?.bytesOut) || 0, connections: Number(row?.connections) || 0 };
  }

  /**
   * Adds to the home's day, and gives back `givenBack` of what its gateway took, one statement unless it's the day's
   * first: the row changed in place, or created with these amounts, and when another server created it meanwhile,
   * changed in place after all.
   */
  async function addToDay(workspaceId, day, amounts, givenBack = 0) {
    const options = inHome(workspaceId);
    const added = Object.fromEntries(Object.entries(amounts).map(([field, amount]) => [field, plus(internetDays, field, amount)]));
    if (givenBack) added.bytesTaken = internetDays.raw("GREATEST(?? - ?, 0)", [internetDays.column("bytesTaken", ""), givenBack]);
    const patched = () => internetDays.patchWhere({ day }, added, { ...options, returning: "count" });
    if (await patched()) return;
    const created = await internetDays.createMany([{ day, ...amounts }], {
      ...options, onConflict: { keys: ["workspaceId", "day"], action: "ignore" }, returning: "count"
    });
    if (!created) await patched();
  }

  /**
   * Takes `size` bytes of the home's day, one statement unless it's the day's first, only while what its gateways took
   * is below the day: `got`, how many it may let through (the share cut to what the day has left, 0 when the day is
   * spent), and `over`, what it took past the day, which goes back with what it doesn't use.
   */
  async function takeFromDay(workspaceId, day, size) {
    const options = inHome(workspaceId);
    const taken = async () => (await internetDays.patchWhere(
      { day, takenBelow: limits.homeDay },
      { bytesTaken: plus(internetDays, "bytesTaken", size) },
      { ...options, returning: "records" }
    ))[0] ?? null;
    let row = await taken();
    if (!row) {
      const created = await internetDays.createMany([{ day, bytesTaken: size }], {
        ...options, onConflict: { keys: ["workspaceId", "day"], action: "ignore" }, returning: "count"
      });
      row = created ? { bytesTaken: size } : await taken();
    }
    if (!row) return { got: 0, over: 0 };
    const over = Math.min(size, Math.max(0, Number(row.bytesTaken) - limits.homeDay));
    return { got: size - over, over };
  }

  /**
   * Takes up to `wanted` of a bot's connections in `minute` (minutes since 1970, UTC): how many it got, 0 when the
   * minute has none left. The bot's one row holds its present minute; an older one starts again.
   */
  async function take(workspaceId, botId, minute, wanted) {
    const options = inHome(workspaceId);
    const most = Math.min(wanted, limits.perMinute);
    const inMinute = (count) => internetMinutes.patchWhere(
      { botId, minute, connectionsAtMost: limits.perMinute - count },
      { connections: plus(internetMinutes, "connections", count) },
      { ...options, returning: "count" }
    );
    for (const count of new Set([most, 1])) if (await inMinute(count)) return count;
    if (await internetMinutes.patchWhere({ botId, minuteBefore: minute }, { minute, connections: most }, { ...options, returning: "count" })) return most;
    const created = await internetMinutes.createMany([{ botId, minute, connections: most }], {
      ...options, onConflict: { keys: ["workspaceId", "botId"], action: "ignore" }, returning: "count"
    });
    if (created) return most;
    return (await inMinute(1)) ? 1 : 0;
  }

  /** Gives back connections a gateway took in `minute` and didn't use. */
  function giveBack(workspaceId, botId, minute, count) {
    return internetMinutes.patchWhere(
      { botId, minute },
      { connections: internetMinutes.raw("GREATEST(?? - ?, 0)", [internetMinutes.column("connections", ""), count]) },
      { ...inHome(workspaceId), returning: "none" }
    );
  }

  /**
   * One gateway's meter (gateway.js): a command's, or a computer's session's, for a bot (`botId`, whose minute its
   * connections are taken from) in a home. A failed read or write is said: a share it couldn't take is its own, once
   * (its first such share), and past it the gateway refuses new connections and ends its open ones until the database
   * gives a share again; what it couldn't write is written next time, after a pause that doubles while its writes keep
   * failing.
   * @param {{ workspaceId: string | number, botId?: string | number | null }} owner
   */
  function forGateway({ workspaceId, botId = null }) {
    const home = String(workspaceId);
    const bot = botId == null ? null : String(botId);
    const zero = () => ({ bytesIn: 0, bytesOut: 0, connections: 0 });
    // What this gateway let through and hasn't written yet, and the write under way.
    let waiting = zero();
    let writing = null;
    let timer = null;
    let closed = false;
    // The pause before the next write since the last one failed, 0 once one is written.
    let pausing = 0;
    // What it may still let through of the home's day it took from and what it took past the day, both going back as
    // it closes, but for `own`, the shares the database couldn't give, which were never taken from the day; the share
    // being taken, and the day found spent.
    let share = { day: "", left: 0, over: 0, own: 0 };
    let taking = null;
    let spentOn = "";
    // Whether it has had its one share of its own, and whether the last take failed past it.
    let hadOwn = false;
    let uncounted = false;
    // The connections taken from the bot's minute: how many are left and how many were taken last; the minute
    // refused, until it ends.
    let lease = { minute: -1, left: 0, size: 0 };
    let refusedIn = -1;
    const waitingBytes = () => waiting.bytesIn + waiting.bytesOut;

    const anyWaiting = () => Boolean(waitingBytes() || waiting.connections);
    /** The bot's minute is spent: the connection is refused, saying when it may try again. */
    const minuteRefusal = (at) => ({ status: "429 Too Many Requests", key: "minute", message: minuteMessage(limits.perMinute, at) });

    /** What's waiting is written now once `FLUSH_BYTES` have gathered (unless writes are pausing after a failure), else later. */
    function writeSoon() {
      if (waitingBytes() >= FLUSH_BYTES && !pausing) write();
      else later();
    }

    /** Writes what's waiting, and gives back `givenBack` of today's share, one write at a time: resolves to whether it was written. */
    function write(givenBack = 0) {
      if (writing) return writing;
      if (!anyWaiting() && !givenBack) return Promise.resolve(true);
      const amounts = waiting;
      waiting = zero();
      writing = addToDay(home, dayOf(now()), amounts, givenBack).then(() => {
        pausing = 0;
        return true;
      }, (error) => {
        for (const field of Object.keys(amounts)) waiting[field] += amounts[field];
        pausing = Math.min(Math.max(pausing * 2, FLUSH_MS), RETRY_MOST_MS);
        console.warn(`Writing home ${home}'s internet use failed; it's written next time: ${error?.message}`);
        // The next try waits the whole pause, not a timer set before this write failed.
        clearTimeout(timer);
        timer = null;
        return false;
      }).finally(() => {
        writing = null;
        writeSoon();
      });
      return writing;
    }

    function later() {
      if (timer || closed || !anyWaiting()) return;
      timer = setTimeout(() => {
        timer = null;
        write();
      }, pausing || FLUSH_MS);
      timer.unref();
    }

    /** Takes another share of `day`, one at a time however many connections wait for it. */
    function takeShare(day) {
      taking ??= takeFromDay(home, day, SHARE_BYTES).catch((error) => {
        if (hadOwn) {
          console.warn(`Taking from home ${home}'s internet day failed again; its gateway refuses until it can: ${error?.message}`);
          return { got: 0, over: 0, failed: true };
        }
        hadOwn = true;
        console.warn(`Taking from home ${home}'s internet day failed; its gateway goes on with one share of its own: ${error?.message}`);
        return { got: SHARE_BYTES, over: 0, own: SHARE_BYTES };
      }).then(({ got, over, own = 0, failed = false }) => {
        uncounted = failed;
        if (failed) return;
        if (share.day !== day) share = { day, left: 0, over: 0, own: 0 };
        share.left += got;
        share.over += over;
        share.own += own;
        if (!got) spentOn = day;
      }).finally(() => {
        taking = null;
      });
      return taking;
    }

    /**
     * Whether `bytes` may pass from today's share, taking more of the day until they may, it's spent or it can't be
     * taken from (`uncounted`).
     */
    async function cover(day, bytes) {
      while (spentOn !== day && !(share.day === day && share.left >= bytes)) {
        await takeShare(day);
        if (uncounted) break;
      }
      return share.day === day && share.left >= bytes;
    }

    /** `bytesIn` and `bytesOut` let through: counted, and taken from today's share. */
    function pass(bytesIn, bytesOut) {
      share.left -= bytesIn + bytesOut;
      waiting.bytesIn += bytesIn;
      waiting.bytesOut += bytesOut;
      writeSoon();
    }

    return Object.freeze({
      /** Before a connection: a refusal, when the home's day is spent or the bot's minute is, else null. */
      async connection() {
        const at = now();
        const day = dayOf(at);
        if (!(await cover(day, 1))) {
          return uncounted
            ? { status: "503 Service Unavailable", key: "uncounted", message: uncountedMessage("refused") }
            : { status: "403 Forbidden", key: "day", message: dayMessage(limits.homeDay, at, "refused") };
        }
        if (bot) {
          const minute = Math.floor(at.getTime() / MINUTE_MS);
          if (refusedIn === minute) return minuteRefusal(at);
          if (lease.minute !== minute) lease = { minute, left: 0, size: 0 };
          if (!lease.left) {
            const wanted = Math.min(LEASE_MOST, Math.max(1, lease.size * 2));
            const got = await take(home, bot, minute, wanted).catch((error) => {
              console.warn(`Taking bot ${bot}'s connections failed; its connection goes on: ${error?.message}`);
              return 1;
            });
            if (!got) {
              refusedIn = minute;
              return minuteRefusal(at);
            }
            if (lease.minute === minute) {
              lease.left += got;
              lease.size = got;
            }
          }
          lease.left = Math.max(0, lease.left - 1);
        }
        waiting.connections += 1;
        later();
        return null;
      },
      /**
       * A chunk one way (`bytesIn` received or `bytesOut` sent), before it passes: null when all of it may, now; else
       * `{ passes, ended, key }`, how much of it may (what's left of the home's day, or of the gateway's own share) and
       * why the connections end ("day", or "uncounted" when the day can't be taken from), or a promise of either while
       * more of the day is taken.
       */
      add(bytesIn, bytesOut) {
        const day = dayOf(now());
        const bytes = bytesIn + bytesOut;
        if (share.day === day && share.left >= bytes) {
          pass(bytesIn, bytesOut);
          return null;
        }
        return cover(day, bytes).then((covered) => {
          if (covered) {
            pass(bytesIn, bytesOut);
            return null;
          }
          const passes = share.day === day ? Math.max(0, share.left) : 0;
          pass(bytesIn && passes, bytesOut && passes);
          return uncounted
            ? { passes, ended: uncountedMessage("ended"), key: "uncounted" }
            : { passes, ended: dayMessage(limits.homeDay, now(), "ended"), key: "day" };
        });
      },
      /**
       * The gateway closed: what it counted is written, what it took of today and didn't use goes back, and so do the
       * bot's connections.
       */
      async close() {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        timer = null;
        while (taking) await taking;
        // Only what it took from the day goes back: its own shares are kept out of what's left, so never more than it took.
        let givenBack = share.day === dayOf(now()) ? Math.max(0, share.left - share.own) + share.over : 0;
        share = { day: "", left: 0, over: 0, own: 0 };
        // Until nothing waits, unless a write fails (it's said; the rest is lost with the gateway).
        while (writing || anyWaiting() || givenBack) {
          if (writing) {
            if (!(await writing)) break;
            continue;
          }
          const next = write(givenBack);
          givenBack = 0;
          if (!(await next)) break;
        }
        const minute = Math.floor(now().getTime() / MINUTE_MS);
        if (bot && lease.left && lease.minute === minute) {
          await giveBack(home, bot, minute, lease.left).catch((error) => console.warn(`Giving back bot ${bot}'s connections failed: ${error?.message}`));
        }
      }
    });
  }

  /**
   * The home's internet today, for Settings → Spending, read as the person (`options`): what its commands received and
   * sent, the most they may, and when it starts again.
   * @param {object} options the person's call options in the home
   * @param {string | number} workspaceId
   */
  async function today(options, workspaceId) {
    const at = now();
    const day = dayOf(at);
    const used = await readDay(workspaceId, day, options);
    return {
      day,
      received: used.bytesIn,
      sent: used.bytesOut,
      connections: used.connections,
      homeDay: limits.homeDay,
      commandIn: limits.commandIn,
      commandOut: limits.commandOut,
      perMinute: limits.perMinute,
      startsAgainAt: midnightAfter(at).toISOString()
    };
  }

  /** Removes the days older than DAYS_KEPT, in every home. */
  function removeOld() {
    const before = dayOf(new Date(now().getTime() - DAYS_KEPT * 24 * 60 * MINUTE_MS));
    return internetDays.deleteWhere({ dayBefore: before }, {
      context: systemContext("remove homes' internet use of days older than two weeks, in every home"),
      returning: "count"
    });
  }

  return Object.freeze({
    limits,
    forGateway,
    today,
    removeOld
  });
}

/** Pure helpers and data the tests reach directly (rule 64). */
export const __testables = Object.freeze({ untilText, FLUSH_BYTES, FLUSH_MS, SHARE_BYTES, LEASE_MOST, DAYS_KEPT });
