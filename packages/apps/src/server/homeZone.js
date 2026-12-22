import { AsyncLocalStorage } from "node:async_hooks";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { homeDay, isCurrency, isTimeZone, useCurrencySource, useDaySource, useTimeZoneSource } from "../shared/index.js";
import { homeIdOf } from "./callOptions.js";
import { GateError } from "./validate.js";

// The home's own time zone for its apps (D-140), which "today" in formulas and filters is in. A call that works in a home
// runs inside inHomeZone, which reads the home's zone (kept a minute per home, and at once after it changes) and holds it
// for everything the call does, awaits included, so formulas evaluated deep in the gate's reads know it. Another server
// learns of a change within the minute. The home's currency for its apps' money is kept and held beside it, so money in
// formulas, values and checks shows in it.
const KEPT_MS = 60000;
const current = new AsyncLocalStorage();
useTimeZoneSource(() => zoneInUse());
useCurrencySource(() => currencyInUse());
// An app's test that gives its day (D-175, amended) runs on it: today() in formulas, filters and scripts.
const day = new AsyncLocalStorage();
useDaySource(() => day.getStore() ?? null);
/** Runs `work` with today as `fixed` ("YYYY-MM-DD"); without one, on the real day. */
export const onDay = (fixed, work) => (fixed ? day.run(fixed, work) : work());
/** The time zone of the home the call works in (inHomeZone), or "UTC" outside one. */
export const zoneInUse = () => current.getStore()?.zone || "UTC";
/** The currency of the home the call works in (inHomeZone), or null outside one or where none is set. */
export const currencyInUse = () => current.getStore()?.currency ?? null;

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
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources
 *   AppsFeature's handles: appSettings and auditEvents.
 */
export function createHomeZone({ resources }) {
  const { appSettings, auditEvents } = resources;
  const kept = new Map();
  /** Writes `values` on the home's settings row, made when it has none. */
  const keepSettings = (values, options) => appSettings.createMany([values], {
    ...options,
    onConflict: { keys: ["workspaceId"], action: "merge", merge: Object.keys(values) },
    returning: "none"
  });

  /**
   * The home's stored time zone: `zone`, "UTC" when none is set, and whether one was `chosen` (UTC too); and its
   * `currency`, null when none is set.
   */
  async function storedZone(options) {
    const home = homeIdOf(options);
    const known = kept.get(home);
    if (known && known.until > Date.now()) return known;
    const { records: [settings] } = await appSettings.query({ fields: ["timeZone", "currency"], page: { size: 1 } }, passedOn(options));
    const stored = {
      zone: settings?.timeZone || "UTC",
      chosen: Boolean(settings?.timeZone),
      currency: settings?.currency || null,
      until: Date.now() + KEPT_MS
    };
    kept.set(home, stored);
    return stored;
  }

  /** The home's time zone, or "UTC" when none is set. */
  const zoneOf = async (options) => (await storedZone(options)).zone;

  /**
   * Whether anyone chose the home's time zone (D-140, amended): until someone does, an owner's or admin's page sets it
   * from their browser's, so a home's apps take their creator's zone rather than UTC.
   */
  const zoneChosen = async (options) => (await storedZone(options)).chosen;

  /** The home's currency for its apps' money ("EUR"), or null when none is set. */
  const currencyOf = async (options) => (await storedZone(options)).currency;

  /** Runs `work` with "today" in the home's time zone and money in its currency; a call already inside one keeps them. */
  async function inHomeZone(options, work) {
    if (current.getStore()) return work();
    const { zone, currency } = await storedZone(options);
    return current.run({ zone, currency }, work);
  }

  /** Today's date ("YYYY-MM-DD") in the home's time zone: a script's today() (D-166, amended). */
  const today = (options) => inHomeZone(options, () => day.getStore() ?? homeDay(new Date().toISOString()));

  /**
   * Sets the home's time zone (owners and admins: the route checks who), audited; null goes back to UTC. With
   * `unlessChosen` (a page filling it from its browser's, D-140 amended) a zone already chosen stays, read from the
   * database: another server's minute-old answer that none was chosen never undoes one. Answers the zone in use.
   */
  async function chooseZone(actor, zone, options, { unlessChosen = false } = {}) {
    const wanted = zone ? String(zone) : null;
    if (wanted && !isTimeZone(wanted)) {
      throw new GateError(400, `"${wanted}" isn't a time zone, such as Europe/Rome.`, { code: "apps_time_zone_invalid", params: { zone: wanted } });
    }
    const inUse = await appSettings.withTransaction(options, async (txOptions) => {
      if (unlessChosen) {
        const { records: [settings] } = await appSettings.query({ fields: ["timeZone"], page: { size: 1 } }, txOptions);
        if (settings?.timeZone) return settings.timeZone;
      }
      // The audit row first: it names the home, so the home is held before the settings row is locked, the order its
      // delete takes them (D-130); the other way round the two deadlocked.
      await auditEvents.create({ actor, via: { kind: "app" }, action: "schema", changes: { timeZone: wanted } }, { ...txOptions, returning: "none" });
      await keepSettings({ timeZone: wanted }, txOptions);
      return wanted || "UTC";
    });
    kept.delete(homeIdOf(options));
    return inUse;
  }

  /**
   * Sets the home's currency for its apps' money (owners and admins: the route checks who), audited. Answers it.
   * @param {object} actor
   * @param {string} currency an ISO 4217 code the system knows, such as "EUR"
   * @param {object} options
   */
  async function chooseCurrency(actor, currency, options) {
    const wanted = typeof currency === "string" ? currency.trim().toUpperCase() : "";
    if (!isCurrency(wanted)) {
      throw new GateError(400, `"${currency ?? ""}" isn't a currency: use its three-letter code, such as EUR.`, { code: "apps_currency_invalid", params: { currency: String(currency ?? "") } });
    }
    await appSettings.withTransaction(options, async (txOptions) => {
      // The audit row first, as chooseZone's: the home is held before the settings row is locked (D-130).
      await auditEvents.create({ actor, via: { kind: "app" }, action: "schema", changes: { currency: wanted } }, { ...txOptions, returning: "none" });
      await keepSettings({ currency: wanted }, txOptions);
    });
    kept.delete(homeIdOf(options));
    return wanted;
  }

  /**
   * A new home's currency, its owner's preferred one, in the home's making (its options join that transaction): none
   * when theirs isn't a currency the system knows. Nobody chose it, so it isn't audited.
   * @param {string | null | undefined} currency
   * @param {object} options the home's options, in the making's transaction
   */
  async function startCurrency(currency, options) {
    if (isCurrency(currency)) await keepSettings({ currency }, options);
  }

  return Object.freeze({
    zoneOf,
    zoneChosen,
    currencyOf,
    chooseCurrency,
    startCurrency,
    inHomeZone,
    today,
    chooseZone
  });
}
