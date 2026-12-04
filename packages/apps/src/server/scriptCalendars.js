import { CALENDAR_PROVIDERS, LINKED, createCalendarSync } from "./calendarSync.js";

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
/** Where a provider's notices land: the shared table each call becomes a record of (D-213). */
const NOTICES_TABLE = "calendar_notices";

/**
 * @param {object} dependencies
 * @param {{ forRun: Function }} dependencies.connectedApps scriptConnected.js
 * @param {{ seal: (text: string) => string }} dependencies.webhooks appWebhooks.js, which seals a calendar's token
 */
export function createScriptCalendars({ connectedApps, webhooks }) {
  /**
   * One run's `calendars` host functions.
   * @param {object} run
   * @param {object} run.ctx the run's
   * @param {object} run.limits the run's
   * @param {{ kind: string }} run.row the script's
   * @param {(group: string, name: string, args: unknown[]) => Promise<any>} run.call the run's host as the layer
   *   (scriptLayers.js: its writes pass the layers' locks, D-252), its record calls as many as the run's
   * @param {(operation: string, args: unknown[]) => Promise<any>} run.webhookCall the run's webhooks host
   * @param {(ctx: object, row: object) => Promise<{ id: string } | null>} run.personOfRun the run's person (scriptPeople.js)
   */
  function forRun({ ctx, limits, row, call, webhookCall, personOfRun }) {
    const records = (operation, ...args) => call("records", operation, args);
    const connectedCall = connectedApps.forRun(ctx, { ...limits, connected: CALENDAR_CALLS }, row);
    // A provider's refusal is the calendar's problem, said in words, never a failed run.
    const ask = async (calendar, action, input) => {
      try {
        return await connectedCall("run", [CALENDAR_PROVIDERS[calendar.provider], action, input, calendar.account || ""]);
      } catch (error) {
        return { error: String(error?.message || error), code: String(error?.code || "") };
      }
    };
    const notices = {
      address: (provider) => webhookCall("address", [`calendar_${provider.toLowerCase()}`, { table: NOTICES_TABLE }]),
      // Sealed from the calendar's record, whose id no other calendar of any home has, so a notice naming another
      // calendar proves nothing; any app of the home using the shared calendars checks it alike.
      token: (calendarId) => webhooks.seal(`calendar ${calendarId}`)
    };
    const layer = createCalendarSync({ rec: records, ask, notices, budget: BUDGET[row.kind] || BUDGET.action });

    return async (name, args) => {
      const [first, second] = args;
      if (name === "available") return layer.available();
      if (name === "link") {
        const chosen = first || {};
        if (!LINKED.includes(chosen.provider)) throw new Error(`a calendar is linked from ${LINKED.join(" or ")}`);
        if (!chosen.account || !chosen.id) throw new Error("a calendar to link names its account and its id, as calendars.available() gives them");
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
      if (name === "unlink") return layer.unlink(String(first));
      if (name === "sync") return layer.sync(String(first), BUDGET[row.kind] || BUDGET.action);
      if (name === "change") return layer.changeEvent(String(first), second || {});
      if (name === "remove") return layer.removeEvent(String(first));
      if (name === "takeNotices") return layer.takeNotices(Array.isArray(first) ? first : []);
      if (name === "catchUp") return layer.catchUp({ most: CATCH_UP_MOST });
      if (name === "newEvents") return layer.chooseNewEvents(first ? String(first) : "");
      throw new Error(`calendars.${name} isn't available here`);
    };
  }

  return Object.freeze({ forRun });
}
