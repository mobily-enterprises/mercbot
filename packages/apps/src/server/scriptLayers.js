import { homeIdOf } from "./callOptions.js";
import { BOOK_RECORDS, createScriptAddressBooks } from "./scriptAddressBooks.js";
import { createScriptCalendars } from "./scriptCalendars.js";
import { refused } from "./scriptConnected.js";
import { createScriptMail } from "./scriptMail.js";

// The home's layers for apps' scripts and their screens' parts: `calendars` (D-246, scriptCalendars.js) and
// `addressBooks` (D-249, scriptAddressBooks.js), each over the home's shared tables through the app's connected apps;
// and `layers.refresh(kind, id?)` (D-254), an app's nudge: the platform keeps them current on its schedule, and a nudge
// brings a linked calendar's or address book's turn (or every one of a kind) forward to now. And `mail` (D-256,
// scriptMail.js), the mail interface: no layer table, the home's mailboxes read when a script asks.

/** The scripts' host groups the layers answer. */
export const LAYERS = Object.freeze(["calendars", "addressBooks", "layers", "mail"]);
/** What `layers.refresh` names, as the schedule keeps it. */
const KINDS = Object.freeze({ calendars: "calendars", addressBooks: "address_books" });

/**
 * @param {object} dependencies
 * @param {{ forRun: Function }} dependencies.connectedApps scriptConnected.js
 * @param {{ seal: (text: string) => string }} dependencies.webhooks appWebhooks.js
 * @param {{ forHome: Function, address: Function, nudge: Function }} dependencies.schedule the layers' schedule
 *   (layerSchedule.js)
 * @param {{ zoneOf: (options: object) => Promise<string> }} dependencies.homeZone the home's time zone, which its
 *   calendars' floating times are read in (scriptCalendars.js)
 */
export function createScriptLayers({ connectedApps, webhooks, schedule, homeZone }) {
  const calendars = createScriptCalendars({ connectedApps, webhooks, schedule, homeZone });
  const addressBooks = createScriptAddressBooks({ connectedApps, schedule });
  const mail = createScriptMail({ connectedApps });

  /** An app's nudge: `layers.refresh("calendars" | "addressBooks", id?)`. */
  async function refresh(ctx, [kind, id]) {
    // The layers never act for a visitor (as their connected calls refuse one, scriptConnected.js).
    if (ctx.visitor) throw refused("the home's calendars and address books are for the home's people: a public app's visitors can't use them");
    if (!Object.hasOwn(KINDS, String(kind))) throw new Error(`layers.refresh takes "calendars" or "addressBooks", and maybe one's id`);
    await schedule.nudge(homeIdOf(ctx.options), KINDS[kind], id ? String(id) : "");
    return { refreshing: true };
  }

  /**
   * One run's layers, as `(group, name, args)`.
   * @param {object} run as scriptCalendars.js's, with `hostWith(data)`: a host of the run as the layer (D-252), whose
   *   record calls have an allowance of their own: the run's for calendars, more for address books (their contacts are
   *   many); each made only when its layer is used, and `together(work)`, which writes a sync's page in one transaction
   */
  function forRun({ ctx, limits, row, hostWith, personOfRun, together }) {
    /** A host of the run as the layer with `allowance` record calls, made the first time it's called. */
    const hostOnUse = (allowance) => {
      let made = null;
      return (...args) => (made ||= hostWith(allowance))(...args);
    };
    const calendarsCall = calendars.forRun({ ctx, limits, row, host: hostOnUse(limits.data), personOfRun, together });
    const addressBooksCall = addressBooks.forRun({ ctx, limits, row, host: hostOnUse(BOOK_RECORDS), personOfRun, together });
    const mailCall = mail.forRun({ ctx, limits, row });
    return (group, name, args) => {
      if (group === "mail") return mailCall(name, args);
      if (group === "layers") {
        if (name !== "refresh") throw new Error(`layers.${name} isn't available here`);
        return refresh(ctx, args);
      }
      return (group === "calendars" ? calendarsCall : addressBooksCall)(name, args);
    };
  }

  return Object.freeze({ forRun });
}
