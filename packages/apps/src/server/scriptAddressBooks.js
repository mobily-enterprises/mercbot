import { homeIdOf } from "./callOptions.js";
import { CONTACT_PROVIDERS, LINKED_BOOKS, createContactsSync } from "./contactsSync.js";
import { keeperChooses, keeperStatus, keeperUnlinks } from "./layerLocks.js";
import { hostWords, refused } from "./hostRefusal.js";

// The contacts layer for apps' scripts (D-249): `addressBooks.available()`, `link({ provider, account, id, name })`,
// `unlink(id)`, `sync(id)` and `catchUp()`, on the home's shared address_books, contact_sources and contacts tables, as
// the run's person, through the app's connected apps (scriptConnected.js), as the calendar layer's are. An address book
// holds thousands of contacts, so the layer's record calls have their own allowance, bounded by the pages it reads, and
// a page's contacts are written in a few calls (createMany, updateMany), never one a contact.

/** The connected-app calls one run's address books may make. */
const BOOK_CALLS = 20;
/** The record calls one run's address books may make: a page's contacts and their sources each count, as in createMany. */
export const BOOK_RECORDS = 1000;
/** What one sync reads: a button's, read while someone waits (the part asks again until it's done), and a job's. */
const BUDGET = Object.freeze({
  action: Object.freeze({ pages: 3, pageSize: 50 }),
  job: Object.freeze({ pages: 2, pageSize: 50 })
});
/** The address books a catch-up brings up to date in one run. */
const CATCH_UP_MOST = 3;

/**
 * @param {object} dependencies
 * @param {{ forRun: Function }} dependencies.connectedApps scriptConnected.js
 * @param {{ forHome: Function }} dependencies.schedule the layers' schedule (layerSchedule.js, D-254), told of each book
 *   linked or unlinked
 */
export function createScriptAddressBooks({ connectedApps, schedule }) {
  /**
   * One run's `addressBooks` host functions.
   * @param {object} run
   * @param {object} run.ctx the run's
   * @param {object} run.limits the run's
   * @param {{ kind: string }} run.row the script's
   * @param {(group: string, name: string, args: unknown[]) => Promise<any>} run.host the run's host as the layer
   *   (scriptLayers.js), its record calls the layer's own allowance (BOOK_RECORDS)
   * @param {(ctx: object, row: object) => Promise<{ id: string } | null>} run.personOfRun the run's person (scriptPeople.js)
   * @param {(work: () => Promise<any>) => Promise<any>} run.together writes a sync's page in one transaction (scripts.js)
   */
  function forRun({ ctx, limits, row, host, personOfRun, together }) {
    const rec = (operation, ...args) => host("records", operation, args);
    const connectedCall = connectedApps.forRun(ctx, { ...limits, connected: BOOK_CALLS }, row);
    // A provider's refusal is the address book's problem, said in words, never a failed run.
    const ask = async (book, action, input) => {
      try {
        return await connectedCall("run", [CONTACT_PROVIDERS[book.provider], action, input, book.account || ""]);
      } catch (error) {
        return { error: hostWords("addressBooks", action, error), code: String(error?.code || "") };
      }
    };
    const layer = createContactsSync({ rec, ask, schedule: schedule.forHome(homeIdOf(ctx.options), "address_books"), budget: BUDGET[row.kind] || BUDGET.action, together });

    return async (name, args) => {
      const [first] = args;
      // Each linked one says who keeps it, for the run's person: whether they may unlink it or choose it (checkKeeper).
      if (name === "available") {
        const person = await personOfRun(ctx, row);
        return layer.available({ keeperOf: (owner) => keeperStatus(person, owner) });
      }
      if (name === "link") {
        const chosen = first || {};
        if (!LINKED_BOOKS.includes(chosen.provider)) throw refused(`an address book is linked from ${LINKED_BOOKS.join(" or ")}`);
        if (!chosen.account || !chosen.id) throw refused("an address book to link names its account and its id, as addressBooks.available() gives them");
        // An address book whose connector keeps its account for themselves is linked by them alone, as a calendar is
        // (D-321, scriptConnected.js mayChange).
        await connectedCall("mayChange", [CONTACT_PROVIDERS[chosen.provider], String(chosen.account)]);
        const me = await personOfRun(ctx, row);
        const { book, read } = await layer.link({
          provider: chosen.provider,
          account: String(chosen.account),
          externalId: String(chosen.id),
          name: String(chosen.name || chosen.id),
          linkedBy: me?.id || ""
        });
        return { id: book.id, ...read };
      }
      // A linked book is unlinked, or chosen for new contacts, by the run's person when they linked it or manage the home
      // (layerLocks.js checkKeeper), checked before anything changes.
      if (name === "unlink") {
        await keeperUnlinks(await personOfRun(ctx, row), "address_books", rec, first);
        return layer.unlink(String(first));
      }
      if (name === "sync") return layer.sync(String(first));
      if (name === "catchUp") return layer.catchUp({ most: CATCH_UP_MOST });
      if (name === "newContacts") {
        await keeperChooses(await personOfRun(ctx, row), "address_books", rec, first ? String(first) : "");
        return layer.chooseNewContacts(first ? String(first) : "");
      }
      throw refused(`addressBooks.${name} isn't available here`);
    };
  }

  return Object.freeze({ forRun });
}
