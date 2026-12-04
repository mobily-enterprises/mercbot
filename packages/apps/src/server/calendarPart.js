import { GateError } from "./validate.js";

// The ready-made Calendars part (D-246) on an app's screen: what it asks of the calendar layer, as the member using the
// app. It reads the calendars of the home's connected Google and Outlook accounts the app may use, and links, unlinks or
// syncs one, through the same `calendars` host an app's scripts use (scriptCalendars.js): the member's connected accounts,
// the app's connected access, a run's limits. Only on the live app, and only where its screen has the part.

/** What the part asks, and the arguments each takes from its input. */
const ASKS = Object.freeze({
  available: () => [],
  link: (input) => [input],
  unlink: (input) => [String(input.id ?? "")],
  sync: (input) => [String(input.id ?? "")]
});

/** The part a path points at ("content/1/content/0"), or undefined. */
function partAt(screen, path) {
  let node = screen;
  for (const step of String(path || "").split("/").filter(Boolean)) node = Array.isArray(node) ? node[Number(step)] : node?.[step];
  return node;
}

/**
 * @param {object} dependencies
 * @param {{ get: Function }} dependencies.apps the home's apps (apps.js)
 * @param {{ calendarsFor: Function, limits: object }} dependencies.scripts the scripts' runner (scripts.js)
 */
export function createCalendarPart({ apps, scripts }) {
  /**
   * One ask of a screen's Calendars part, as the member behind `options`.
   * @param {object} options the member's call options
   * @param {{ slug: string, screen: string, path: string, op: string, input?: Record<string, unknown> }} asked
   */
  async function ask(options, { slug, screen: screenKey, path, op, input = {} }) {
    if (!Object.hasOwn(ASKS, String(op))) throw new GateError(400, "A calendars part lists, links, unlinks or syncs calendars.", { code: "apps_calendars_ask" });
    const { app, definition } = await apps.get(slug, { version: "live", running: true }, options);
    if (partAt(definition?.screens?.[screenKey], path)?.type !== "calendars") {
      throw new GateError(404, "That isn't a calendars part.", { code: "apps_calendars_not_found" });
    }
    const ctx = { options, actor: { type: "script", id: "calendars", name: "Calendars" }, via: { kind: "screen", appId: app.id, screen: screenKey, script: "calendars" } };
    const row = { id: "calendars", kind: "action", appId: app.id, workspaceId: app.workspaceId, key: "calendars", summary: "Calendars" };
    try {
      return await scripts.calendarsFor(ctx, row)(String(op), ASKS[op](input));
    } catch (error) {
      if (error instanceof GateError) throw error;
      throw new GateError(422, String(error?.message || error), { code: "apps_calendars_refused" });
    }
  }

  return Object.freeze({ ask });
}
