import { BOOK_RECORDS, createScriptAddressBooks } from "./scriptAddressBooks.js";
import { createScriptCalendars } from "./scriptCalendars.js";

// The home's layers for apps' scripts and their screens' parts: `calendars` (D-246, scriptCalendars.js) and
// `addressBooks` (D-249, scriptAddressBooks.js), each over the home's shared tables through the app's connected apps.

/** The scripts' host groups the layers answer. */
export const LAYERS = Object.freeze(["calendars", "addressBooks"]);

/**
 * @param {object} dependencies
 * @param {{ forRun: Function }} dependencies.connectedApps scriptConnected.js
 * @param {{ seal: (text: string) => string }} dependencies.webhooks appWebhooks.js
 */
export function createScriptLayers({ connectedApps, webhooks }) {
  const calendars = createScriptCalendars({ connectedApps, webhooks });
  const addressBooks = createScriptAddressBooks({ connectedApps });

  /**
   * One run's layers, as `(group, name, args)`.
   * @param {object} run as scriptCalendars.js's, with `hostWith(data)`: a host of the run as the layer (D-252), whose
   *   record calls have an allowance of their own: the run's for calendars, more for address books (their contacts are
   *   many); each made only when its layer is used
   */
  function forRun({ ctx, limits, row, hostWith, webhookCall, personOfRun }) {
    let calendarRecords = null;
    const call = (...args) => (calendarRecords ||= hostWith(limits.data))(...args);
    const calendarsCall = calendars.forRun({ ctx, limits, row, call, webhookCall, personOfRun });
    let bookRecords = null;
    const records = (...args) => (bookRecords ||= hostWith(BOOK_RECORDS))(...args);
    const addressBooksCall = addressBooks.forRun({ ctx, limits, row, records, personOfRun });
    return (group, name, args) => (group === "calendars" ? calendarsCall : addressBooksCall)(name, args);
  }

  return Object.freeze({ forRun });
}
