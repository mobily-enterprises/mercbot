import { GateError } from "./validate.js";

// The ready-made parts of the home's layers on an app's screen: Calendars (D-246) and Address books (D-249). What each
// asks of its layer, as the member using the app: the calendars or address books of the home's connected Google,
// Outlook, CalDAV or CardDAV accounts and calendar feeds the app may use, each kind it may not use yet named as such,
// and one linked, unlinked or synced, through the same host an app's scripts use (scriptCalendars.js,
// scriptAddressBooks.js): the member's connected accounts, the app's connected access, a run's limits. Only on the live
// app, and only where its screen has the part.

/** Each part: its words, its scripts' host, and what it asks, with the arguments each takes from its input. */
const PARTS = Object.freeze({
  calendars: Object.freeze({ words: "calendars", part: "a calendars part", host: "calendars", name: "Calendars" }),
  address_books: Object.freeze({ words: "address books", part: "an address books part", host: "addressBooks", name: "Address books" })
});
const ASKS = Object.freeze({
  available: () => [],
  link: (input) => [input],
  unlink: (input) => [String(input.id ?? "")],
  sync: (input) => [String(input.id ?? "")],
  // The calendar new events go to (D-253): a calendars part's alone; and the address book new contacts go to.
  newEvents: (input) => [String(input.id ?? "")],
  newContacts: (input) => [String(input.id ?? "")]
});

/**
 * The server's own failure, never a layer's refusal: a fault in the code (a TypeError and its kind) or the database's
 * error (its severity and routine, its words naming the query). It goes on as the server's, answered as an internal
 * error and logged, so a member never reads it.
 */
const isInternal = (error) =>
  [TypeError, RangeError, ReferenceError, SyntaxError].some((kind) => error instanceof kind) || Boolean(error?.severity && error?.routine);

/** The part a path points at ("content/1/content/0"), or undefined. */
function partAt(screen, path) {
  let node = screen;
  for (const step of String(path || "").split("/").filter(Boolean)) node = Array.isArray(node) ? node[Number(step)] : node?.[step];
  return node;
}

/**
 * @param {object} dependencies
 * @param {{ get: Function }} dependencies.apps the home's apps (apps.js)
 * @param {{ layerFor: Function }} dependencies.scripts the scripts' runner (scripts.js)
 */
export function createLayerParts({ apps, scripts }) {
  /**
   * One ask of a screen's layer part, as the member behind `options`.
   * @param {object} options the member's call options
   * @param {"calendars" | "address_books"} type the part's
   * @param {{ slug: string, screen: string, path: string, op: string, input?: Record<string, unknown> }} asked
   */
  async function ask(options, type, { slug, screen: screenKey, path, op, input: given }) {
    // What the part asks with is an object of its fields; anything else asks with none.
    const input = given && typeof given === "object" && !Array.isArray(given) ? given : {};
    const part = PARTS[type];
    const code = `apps_${type}`;
    const wrongPart = (op === "newEvents" && type !== "calendars") || (op === "newContacts" && type !== "address_books");
    if (!Object.hasOwn(ASKS, String(op)) || wrongPart) throw new GateError(400, `${part.part[0].toUpperCase()}${part.part.slice(1)} lists, links, unlinks or syncs ${part.words}.`, { code: `${code}_ask` });
    const { app, definition } = await apps.get(slug, { version: "live", running: true }, options);
    // A part the screen no longer has: the app changed (its Builder moved or took the part away) while it was open.
    if (partAt(definition?.screens?.[screenKey], path)?.type !== type) {
      throw new GateError(404, `This screen no longer has these ${part.words}: open the app again to see it as it is now.`, { code: `${code}_not_found` });
    }
    const ctx = { options, actor: { type: "script", id: type, name: part.name }, via: { kind: "screen", appId: app.id, screen: screenKey, script: type } };
    const row = { id: type, kind: "action", appId: app.id, workspaceId: app.workspaceId, key: type, summary: part.name };
    try {
      return await scripts.layerFor(part.host, ctx, row)(String(op), ASKS[op](input));
    } catch (error) {
      if (error instanceof GateError || isInternal(error)) throw error;
      throw new GateError(422, String(error?.message || error), { code: `${code}_refused` });
    }
  }

  return Object.freeze({ ask });
}
