import { AsyncLocalStorage } from "node:async_hooks";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { homeDay, isTimeZone, useDaySource, useTimeZoneSource } from "../shared/index.js";
import { homeIdOf } from "./callOptions.js";
import { GateError } from "./validate.js";

// The home's own time zone for its apps (D-140), which "today" in formulas and filters is in. A call that works in a home
// runs inside inHomeZone, which reads the home's zone (kept a minute per home, and at once after it changes) and holds it
// for everything the call does, awaits included, so formulas evaluated deep in the gate's reads know it. Another server
// learns of a change within the minute.
const KEPT_MS = 60000;
const current = new AsyncLocalStorage();
useTimeZoneSource(() => zoneInUse());
// An app's test that gives its day (D-175, amended) runs on it: today() in formulas, filters and scripts.
const day = new AsyncLocalStorage();
useDaySource(() => day.getStore() ?? null);
/** Runs `work` with today as `fixed` ("YYYY-MM-DD"); without one, on the real day. */
export const onDay = (fixed, work) => (fixed ? day.run(fixed, work) : work());
/** The time zone of the home the call works in (inHomeZone), or "UTC" outside one. */
export const zoneInUse = () => current.getStore() || "UTC";

/**
 * The moment a day ("YYYY-MM-DD") starts in a time zone: its local midnight, on a day the clocks change too.
 * @param {string} day
 * @param {string} zone an IANA time zone, such as "Europe/Rome"
 */
export function dayStart(day, zone) {
  const [year, month, date] = String(day).split("-").map(Number);
  const midnight = Date.UTC(year, month - 1, date);
  const offset = (at) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
        .formatToParts(new Date(at))
        .map((part) => [part.type, Number(part.value)])
    );
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - at;
  };
  // The zone's offset at that midnight read as UTC, then at the moment it gives, which settles a change between them.
  const guess = midnight - offset(midnight);
  return new Date(midnight - offset(guess));
}

/**
 * No home's time zone, for a calendar layer made without one (a test's hand-made parts): a calendar's floating times
 * ("9am") are read on the server's clock, as before the home's zone reached the layers (2026-12-06).
 */
export const NO_ZONE = Object.freeze({ zoneOf: async () => "" });

/**
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources
 *   AppsFeature's handles: appSettings and auditEvents.
 */
export function createHomeZone({ resources }) {
  const { appSettings, auditEvents } = resources;
  const kept = new Map();

  /** The home's time zone, or "UTC" when none is set. */
  async function zoneOf(options) {
    const home = homeIdOf(options);
    const known = kept.get(home);
    if (known && known.until > Date.now()) return known.zone;
    const { records: [settings] } = await appSettings.query({ fields: ["timeZone"], page: { size: 1 } }, passedOn(options));
    const zone = settings?.timeZone || "UTC";
    kept.set(home, { zone, until: Date.now() + KEPT_MS });
    return zone;
  }

  /** Runs `work` with "today" in the home's time zone; a call already inside one keeps it. */
  async function inHomeZone(options, work) {
    if (current.getStore()) return work();
    return current.run(await zoneOf(options), work);
  }

  /** Today's date ("YYYY-MM-DD") in the home's time zone: a script's today() (D-166, amended). */
  const today = (options) => inHomeZone(options, () => day.getStore() ?? homeDay(new Date().toISOString()));

  /** Sets the home's time zone (owners and admins: the route checks who), audited; null goes back to UTC. */
  async function chooseZone(actor, zone, options) {
    const wanted = zone ? String(zone) : null;
    if (wanted && !isTimeZone(wanted)) {
      throw new GateError(400, `"${wanted}" isn't a time zone, such as Europe/Rome.`, { code: "apps_time_zone_invalid", params: { zone: wanted } });
    }
    await appSettings.withTransaction(options, async (txOptions) => {
      // The audit row first: it names the home, so the home is held before the settings row is locked, the order its
      // delete takes them (D-130); the other way round the two deadlocked.
      await auditEvents.create({ actor, via: { kind: "app" }, action: "schema", changes: { timeZone: wanted } }, { ...txOptions, returning: "none" });
      await appSettings.createMany([{ timeZone: wanted }], {
        ...txOptions,
        onConflict: { keys: ["workspaceId"], action: "merge", merge: ["timeZone"] },
        returning: "none"
      });
    });
    kept.delete(homeIdOf(options));
    return wanted || "UTC";
  }

  return Object.freeze({
    zoneOf,
    inHomeZone,
    today,
    chooseZone
  });
}
