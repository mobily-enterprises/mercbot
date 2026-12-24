import { CALENDAR_PROVIDERS, LINKED, createCalendarSync } from "./calendarSync.js";
import { homeIdOf } from "./callOptions.js";
import { keeperChooses, keeperStatus, keeperUnlinks } from "./layerLocks.js";
import { hostWords, refused } from "./hostRefusal.js";

// The calendar layer for apps' scripts (D-246): `calendars.available()`, `link({ provider, account, id, name, colour })`,
// `unlink(id)`, `sync(id)`, `newEvents(id)` (the calendar new events go to, D-253), `change(eventId, values)`,
// `remove(eventId)`, `takeNotices(records)` and `catchUp()`, on the home's shared calendars, calendar_events and events
// tables, as the run's person, through the app's connected apps (scriptConnected.js: what the app may use, the person's
// approval rules, a button's confirmations). A run's calendars
// have their own count of connected calls, as syncing a few calendars asks more of them than a script's own allowance.

/** The connected-app calls one run's calendars may make. */
const CALENDAR_CALLS = 20;
/** What one sync reads: a button's, read while someone waits, and a job's, within its record calls. */
const BUDGET = Object.freeze({
  action: Object.freeze({ pages: 1, pageSize: 12 }),
  job: Object.freeze({ pages: 1, pageSize: 25 })
});
/** The calendars a catch-up brings up to date in one run. */
const CATCH_UP_MOST = 3;

/**
 * @param {object} dependencies
 * @param {{ forRun: Function }} dependencies.connectedApps scriptConnected.js
 * @param {{ seal: (text: string) => string }} dependencies.webhooks appWebhooks.js, which seals a calendar's token
 * @param {{ forHome: Function, address: Function }} dependencies.schedule the layers' schedule (layerSchedule.js, D-254):
 *   told of each calendar linked or unlinked, and the address its notices go to
 * @param {{ zoneOf: (options: object) => Promise<string> }} dependencies.homeZone the home's time zone (homeZone.js),
 *   which a CalDAV calendar's or a feed's floating times are read in
 */
export function createScriptCalendars({ connectedApps, webhooks, schedule, homeZone }) {
  /**
   * One run's `calendars` host functions.
   * @param {object} run
   * @param {object} run.ctx the run's
   * @param {object} run.limits the run's
   * @param {{ kind: string }} run.row the script's
   * @param {(group: string, name: string, args: unknown[]) => Promise<any>} run.host the run's host as the layer
   *   (scriptLayers.js: its writes pass the layers' locks, D-252), its record calls as many as the run's
   * @param {(ctx: object, row: object) => Promise<{ id: string } | null>} run.personOfRun the run's person (scriptPeople.js)
   * @param {(work: () => Promise<any>) => Promise<any>} run.together writes a sync's page in one transaction (scripts.js)
   */
  function forRun({ ctx, limits, row, host, personOfRun, together }) {
    const homeId = homeIdOf(ctx.options);
    const records = (operation, ...args) => host("records", operation, args);
    const connectedCall = connectedApps.forRun(ctx, { ...limits, connected: CALENDAR_CALLS }, row);
    // A provider's refusal is the calendar's problem, said in words, never a failed run.
    const ask = async (calendar, action, input) => {
      try {
        return await connectedCall("run", [CALENDAR_PROVIDERS[calendar.provider], action, input, calendar.account || ""]);
      } catch (error) {
        return { error: hostWords("calendars", action, error), code: String(error?.code || "") };
      }
    };
    const notices = {
      // The platform's address for the calendar (D-254), whose notices bring its turn on the schedule forward.
      address: (_provider, calendarId) => schedule.address(homeId, calendarId),
      // Sealed from the calendar's record, whose id no other calendar of any home has, so a notice naming another
      // calendar proves nothing; any app of the home using the shared calendars checks it alike.
      token: (calendarId) => webhooks.seal(`calendar ${calendarId}`)
    };
    const layer = createCalendarSync({
      rec: records,
      ask,
      notices,
      schedule: schedule.forHome(homeId, "calendars"),
      budget: BUDGET[row.kind] || BUDGET.action,
      zone: () => homeZone.zoneOf(ctx.options),
      together
    });

    return async (name, args) => {
      const [first, second] = args;
      // Each linked one says who keeps it, for the run's person: whether they may unlink it or choose it (checkKeeper).
      if (name === "available") {
        const person = await personOfRun(ctx, row);
        return layer.available({ keeperOf: (owner) => keeperStatus(person, owner) });
      }
      if (name === "link") {
        const chosen = first || {};
        if (!LINKED.includes(chosen.provider)) throw refused(`a calendar is linked from ${LINKED.join(" or ")}`);
        if (!chosen.account || !chosen.id) throw refused("a calendar to link names its account and its id, as calendars.available() gives them");
        // A calendar whose connector keeps its account for themselves is linked by them alone (scriptConnected.js mayChange).
        await connectedCall("mayChange", [CALENDAR_PROVIDERS[chosen.provider], String(chosen.account)]);
        const me = await personOfRun(ctx, row);
        const { calendar, read } = await layer.link({
          provider: chosen.provider,
          account: String(chosen.account),
          externalId: String(chosen.id),
          name: String(chosen.name || chosen.id),
          colour: String(chosen.colour || ""),
          linkedBy: me?.id || ""
        });
        return { id: calendar.id, ...read };
      }
      // A linked calendar is unlinked, or chosen for new events, by the run's person when they linked it or manage the
      // home (layerLocks.js checkKeeper), checked before anything changes.
      if (name === "unlink") {
        await keeperUnlinks(await personOfRun(ctx, row), "calendars", records, first);
        return layer.unlink(String(first));
      }
      if (name === "sync") return layer.sync(String(first), BUDGET[row.kind] || BUDGET.action);
      if (name === "change") return layer.changeEvent(String(first), second || {});
      if (name === "remove") return layer.removeEvent(String(first));
      if (name === "takeNotices") return layer.takeNotices(Array.isArray(first) ? first : []);
      if (name === "catchUp") return layer.catchUp({ most: CATCH_UP_MOST });
      if (name === "newEvents") {
        await keeperChooses(await personOfRun(ctx, row), "calendars", records, first ? String(first) : "");
        return layer.chooseNewEvents(first ? String(first) : "");
      }
      throw refused(`calendars.${name} isn't available here`);
    };
  }

  return Object.freeze({ forRun });
}
