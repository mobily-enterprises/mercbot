import { UNLINKED, UNSEEN, accountKeyOf, appliedOr, chunked, everyRow, linkedWhere, linkingOf, listUnlisted, providerProblem, refusalWords, takenUp, whileLinked, whileLinking, why } from "./calendarSync.js";
import { cleanValueOf } from "./validate.js";
import { refused } from "./hostRefusal.js";

// The contacts layer (D-249): address books of a home's Google and Outlook accounts read into the home's shared contacts
// (packages/apps/catalog), each contact keeping where it came from (contact_sources), so every app using the home's
// contacts has the whole address book at once and can say whose it is. It reads one way: a provider's change comes in,
// and what the home changes stays here. Each book's entry is a contact of its own, never merged with another (the
// owner, 4 Dec: "show them as two different contacts"): someone in Google and in Outlook is two contacts, each with its
// one source, and one the home added by hand stays its own. A contact follows its book, and one the book no longer has
// is put away. Each provider answers in the same shapes (accountTools.js `contacts_info`), asked by the action ids its
// app offers apps (`contacts_info.books`, `contacts_info.changes`), so nothing here knows Google from Outlook but its name.
// A page's contacts are read and written together: a few calls a page, never a call a contact.

/** An address book's provider, by the `provider` its record keeps, as the connected app it is. */
export const CONTACT_PROVIDERS = Object.freeze({ Google: "google-contacts", Outlook: "outlook", CardDAV: "carddav" });
/** The provider names an address book is linked by. */
export const LINKED_BOOKS = Object.freeze(Object.keys(CONTACT_PROVIDERS));

/** An address book as a sentence names it, by its provider; and its contacts, when reading them failed. */
const BOOK_WORDS = Object.freeze({ Google: "Google Contacts", Outlook: "Outlook Contacts", CardDAV: "the CardDAV address book" });
const READ_WORDS = Object.freeze({ Google: "Google contacts", Outlook: "Outlook contacts", CardDAV: "the CardDAV address book" });
export const bookWords = (book) => BOOK_WORDS[book.provider] || BOOK_WORDS.Google;
/** The home's contact's fields the layer writes back, as the providers name them (the organisation apart: a link). */
const FIELD_NAMES = Object.freeze({
  name: "name",
  first_name: "firstName",
  last_name: "lastName",
  email: "email",
  phone: "phone",
  role: "role",
  address: "address",
  birthday: "birthday"
});
const LINKED_WHERE = linkedWhere(LINKED_BOOKS);
/** The most records one many-record call takes (the data gate's MANY_MAX), and one read answers. */
const PAGE = 100;

/** Each provider as a contact's source starts with it: Contacts and CRM badge a contact by that start. */
const SOURCE_WORDS = Object.freeze({ Google: "Google Contacts", Outlook: "Outlook", CardDAV: "CardDAV" });
/**
 * Where a contact comes from, in the person's words (D-249's source, shown by every app using the home's contacts): its
 * provider, account and address book, "Google Contacts: pat@example.com · Work". It always starts with its provider, which
 * an account's own words do only when several contacts apps are allowed for the call (the account as an address,
 * accountKeyOf, so a renamed account reads the same).
 */
export const sourceWords = (book) => {
  const named = SOURCE_WORDS[book.provider];
  return `${named ? `${named}: ${accountKeyOf(book.account)}` : book.account} · ${book.name}`;
};

/** Whether the home's field of `type` takes `value` (the data gate's own check, validate.js). */
function takes(type, value) {
  try {
    cleanValueOf({ label: type, type }, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * A provider's contact as the home's contact's fields, its organisation the home's record of that name. A book holds
 * what its people typed: its email is the first of the contact's that is an address ("Pat (work)" isn't), and a
 * birthday that isn't a day stays empty, so one odd contact never stops the whole book coming in.
 */
function contactValues(contact, organisations, book) {
  const name = contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(" ") || contact.emails?.[0] || contact.phones?.[0] || "(no name)";
  return {
    name,
    first_name: contact.firstName || "",
    last_name: contact.lastName || "",
    email: (contact.emails || []).find((email) => takes("email", email)) || "",
    phone: contact.phones?.[0] || "",
    organisation: contact.organisation ? organisations.get(contact.organisation) || null : null,
    role: contact.role || "",
    address: contact.address || "",
    birthday: contact.birthday && takes("date", contact.birthday) ? contact.birthday : null,
    comes_from: sourceWords(book)
  };
}

/**
 * @param {object} dependencies
 * @param {(operation: string, table: string, ...args: unknown[]) => Promise<any>} dependencies.rec the home's records, as
 *   a script's `records` reads and writes them (get, list, create, update, createMany, updateMany, markObsoleteMany)
 * @param {(book: { provider: string, account: string }, action: string, input: object) => Promise<any>} dependencies.ask
 *   the book's provider, through the connected app of its account; a refusal comes as `{ error }`
 * @param {{ pages: number, pageSize: number }} [dependencies.budget] how much one sync reads
 * @param {{ note: (book: object) => Promise<void>, forget: (bookId: string) => Promise<void> }} dependencies.schedule
 *   the platform's schedule (layerSchedule.js, D-254), told of each book linked or unlinked
 * @param {() => Date} [dependencies.now]
 * @param {(work: () => Promise<any>) => Promise<any>} [dependencies.together] runs a page's writes in one transaction
 *   (layerAccess.js inOneTransaction), so a page is applied whole or not at all: never its contacts made and their
 *   sources not, which its next read would make again
 */
export function createContactsSync({
  rec, ask, schedule, budget = { pages: 4, pageSize: 50 }, now = () => new Date(), together = (work) => work()
}) {
  const inChunks = chunked(rec);
  /**
   * The rows of `table` whose `field` is one of `values`, every one: a read answers at most PAGE rows, so a page of
   * contacts longer than that (a provider may send more than asked) is read PAGE values at a time.
   */
  async function rowsIn(table, field, values, where = "", params = {}) {
    const found = [];
    for (let start = 0; start < values.length; start += PAGE) {
      const chunk = values.slice(start, start + PAGE);
      found.push(...await rec("list", table, { where: `=${where}${field} in params.values`, params: { ...params, values: chunk }, limit: PAGE }));
    }
    return found;
  }

  /** The home's organisations by name for a page's contacts, the ones it lacks made. */
  async function organisationsFor(contacts) {
    const names = [...new Set(contacts.map((contact) => contact.organisation).filter(Boolean))];
    if (!names.length) return new Map();
    const found = await rowsIn("organisations", "name", names);
    const byName = new Map(found.map((organisation) => [organisation.name, organisation.id]));
    const missing = names.filter((name) => !byName.has(name));
    if (missing.length) {
      const made = await inChunks("createMany", "organisations", missing.map((name) => ({ name })));
      made.forEach((organisation, index) => byName.set(missing[index], organisation.id));
    }
    return byName;
  }

  /**
   * Contacts their book no longer has, put away with their sources, a hundred a call (the most one takes, MANY_MAX): a
   * whole read's end may find thousands gone.
   */
  async function removeAll(gone) {
    for (let start = 0; start < gone.length; start += PAGE) {
      await rec("markObsoleteMany", "contact_sources", gone.slice(start, start + PAGE).map((source) => source.id));
    }
    for (let start = 0; start < gone.length; start += PAGE) {
      await rec("markObsoleteMany", "contacts", gone.slice(start, start + PAGE).map((source) => source.contact));
    }
    return gone.length;
  }

  /**
   * One page of a book's contacts applied here (see above), in one transaction (`together`): its new contacts and their
   * sources are kept both or neither. Answers how many changed, and for its count: `live`, `made` and `gone`.
   */
  async function applyPage(book, contacts) {
    const ids = contacts.map((contact) => String(contact.id));
    const found = await rowsIn("contact_sources", "external_id", ids, "address_book == params.book && ", { book: book.id });
    const sources = new Map(found.map((source) => [source.external_id, source]));
    const fresh = contacts.filter((contact) => sources.get(String(contact.id))?.version !== contact.etag);
    const gone = fresh.filter((contact) => contact.removed && sources.has(String(contact.id)))
      .map((contact) => sources.get(String(contact.id)));
    const kept = fresh.filter((contact) => !contact.removed);
    const organisations = await organisationsFor(kept);

    const contactChanges = [];
    const sourceChanges = [];
    const toMake = [];
    for (const contact of kept) {
      const values = contactValues(contact, organisations, book);
      const source = sources.get(String(contact.id));
      if (source) {
        contactChanges.push({ id: source.contact, values });
        sourceChanges.push({ id: source.id, values: { version: contact.etag } });
      } else {
        toMake.push({ contact, values });
      }
    }

    const made = await inChunks("createMany", "contacts", toMake.map((entry) => entry.values));
    await inChunks("updateMany", "contacts", contactChanges);
    await inChunks("updateMany", "contact_sources", sourceChanges);
    if (made.length) {
      await inChunks("createMany", "contact_sources", toMake.map(({ contact }, index) => ({
        contact: made[index].id,
        address_book: book.id,
        external_id: String(contact.id),
        version: contact.etag
      })));
    }
    const removed = await removeAll(gone);
    // What the page changed, and for the book's count: its contacts there, those new here and those put away here.
    const live = contacts.filter((contact) => !contact.removed).length;
    return { changed: kept.length + removed, live, made: toMake.length, gone: removed };
  }

  /**
   * A book brought up to date, at most `pages` pages of `pageSize` contacts: from the page it stopped at, else its cursor
   * (everything again when the provider forgot it). It stops with its place kept, and the next sync carries on. Answers
   * `{ changed, done, total }`, or with `problem` when the provider refused, which the book keeps.
   */
  async function sync(bookId, { pages = budget.pages, pageSize = budget.pageSize } = {}) {
    // One sync of a book at a time, whatever asks it and on whichever server (D-15): its link's lease, let go of at the
    // end. One finding it held reads nothing and changes nothing (`busy`): the other is reading it.
    const release = await schedule.lease(String(bookId));
    if (!release) {
      const held = await rec("get", "address_books", bookId);
      return { changed: 0, done: false, total: Number(held?.contacts_in || 0), busy: true };
    }
    try {
      return await syncHeld(bookId, { pages, pageSize });
    } finally {
      await release();
    }
  }

  /** A book's sources with an id there, every one: what a whole read marks. */
  const sourcesOf = (book) => everyRow(rec, "contact_sources", { where: "=address_book == params.book && external_id != params.none", params: { book: book.id, none: "" } });
  /** A book's sources a whole read didn't bring again. */
  const unseenOf = (book) => everyRow(rec, "contact_sources", { where: "=address_book == params.book && version == params.unseen", params: { book: book.id, unseen: UNSEEN } });

  /**
   * Before a whole read, each source is marked as not read again yet (UNSEEN): the read gives each it brings its version
   * again, so the ones still marked when it ends are gone from the book (deleted while its place was forgotten, or while
   * it was unlinked), and are put away. A book's whole read is all of it, so nothing is left out by its days.
   */
  async function markUnseen(book) {
    const sources = await sourcesOf(book);
    for (let start = 0; start < sources.length; start += 100) {
      await rec("updateMany", "contact_sources", sources.slice(start, start + 100).map((source) => ({ id: source.id, values: { version: UNSEEN } })));
    }
  }

  async function syncHeld(bookId, { pages, pageSize }) {
    // Its row first, so a second sync of it in a run at the same moment waits for this one and reads the sources it made.
    await rec("update", "address_books", bookId, { sync_started: now().toISOString() });
    const book = await rec("get", "address_books", bookId);
    if (!book || !LINKED_BOOKS.includes(book.provider)) return { changed: 0, done: true, total: 0, unlinked: true };
    let cursor = book.cursor || "";
    let page = book.page_cursor || "";
    let changed = 0;
    // Its count of contacts: a whole read (no cursor) counts what is there, from nothing at its first page; a read of
    // the changes adds the contacts new here and takes off the ones put away, so none is counted twice.
    let count = !cursor && !page ? 0 : Number(book.contacts_in || 0);
    const total = () => count;
    if (!cursor && !page) await markUnseen(book);
    const changes = () => ask(book, "contacts_info.changes", { bookId: book.external_id, syncToken: cursor, pageToken: page, pageSize });
    for (let read = 0; read < pages; read += 1) {
      let answer = await changes();
      if (answer?.expired) {
        cursor = "";
        page = "";
        count = 0;
        await markUnseen(book);
        answer = await changes();
      }
      const stop = async (words) => {
        const problem = `Reading ${READ_WORDS[book.provider] || READ_WORDS.Google} ${words}. It's tried again every 15 minutes.`;
        await rec("update", "address_books", book.id, { problem });
        return { changed, done: false, total: total(), problem };
      };
      if (!answer || answer.error) return stop(`failed: ${why(answer)}`);
      const taken = await appliedOr(() => together(() => whileLinked(rec, "address_books", book, LINKED_BOOKS, () => applyPage(book, answer.contacts || []))), "contacts", (words) => stop(`stopped: ${words}`));
      if (taken.stopped) return taken.stopped;
      if (!taken.applied) return { changed, done: true, total: 0, unlinked: true };
      const { applied } = taken;
      changed += applied.changed;
      count = Math.max(0, count + (cursor ? applied.made - applied.gone : applied.live));
      if (!answer.nextPageToken) {
        // A whole read ended (no place to read the changes from): what it didn't bring again is gone from the book.
        if (!cursor) changed += await removeAll(await unseenOf(book));
        await rec("update", "address_books", book.id, { cursor: answer.syncToken || cursor, page_cursor: "", contacts_in: total(), synced: now().toISOString(), problem: "" });
        return { changed, done: true, total: total() };
      }
      page = answer.nextPageToken;
    }
    await rec("update", "address_books", book.id, { cursor, page_cursor: page, contacts_in: total(), problem: "" });
    return { changed, done: false, total: total() };
  }

  /**
   * An address book of a connected account linked: the home's record of it made, or the one it had taken up again, and
   * its first contacts read in; the rest come by the next syncs.
   * @param {{ provider: string, account: string, externalId: string, name: string, linkedBy?: string }} chosen
   */
  async function link({ provider, account, externalId, name, linkedBy = "" }) {
    // Looked for and made under the link's claim, so a second link of it at once finds it (D-15).
    const book = await whileLinking(schedule, linkingOf(provider, account, externalId), "address book", async () => {
      const [known] = await rec("list", "address_books", { ...takenUp, params: { provider, account, id: externalId, unlinked: UNLINKED }, limit: 1 });
      const values = { name, provider, account, external_id: externalId, cursor: "", page_cursor: "", contacts_in: 0, problem: "", ...(linkedBy ? { linked_by: linkedBy } : {}) };
      const id = known ? known.id : (await rec("create", "address_books", values)).id;
      if (known) await rec("update", "address_books", id, values);
      const made = await rec("get", "address_books", id);
      await schedule.note(made);
      return made;
    });
    return { book, read: await sync(book.id) };
  }

  /** A book unlinked: nothing more comes from it, and its contacts stay here as the home's own. */
  async function unlink(bookId) {
    const book = await rec("get", "address_books", bookId);
    if (!book) return false;
    await schedule.forget(book.id);
    await rec("update", "address_books", book.id, { provider: UNLINKED, cursor: "", page_cursor: "" });
    return true;
  }

  /**
   * Every linked book kept current (each 15 minutes): the ones whose last sync started longest ago first, at most `most`
   * a run, as calendars catch up (calendarSync.js). By when a sync started, which each sets at once, not when one
   * finished: a book whose reads never end (its first whole read still going, or its provider refusing) has no finish to
   * sort by, and would sort last for good, or, put first, keep the others waiting for good.
   */
  async function catchUp({ most = 3 } = {}) {
    const linked = await rec("list", "address_books", { ...LINKED_WHERE, sort: "sync_started", limit: most });
    for (const book of linked) await sync(book.id);
    return { synced: linked.map((book) => book.id) };
  }

  /**
   * The address books of the home's connected Google, Outlook and CardDAV accounts the app may use (each account's whole
   * contacts and each contact group in it), and, when one is linked here, how its reading stands; every provider the app
   * can't reach is named with why, one it may not use yet as such, never left out quietly.
   */
  async function available({ keeperOf = () => ({}) } = {}) {
    const linked = await everyRow(rec, "address_books", LINKED_WHERE);
    const statusOf = (book) => ({
      synced: book.synced || null,
      problem: book.problem || "",
      contactsIn: Number(book.contacts_in || 0),
      reading: Boolean(book.page_cursor),
      newContacts: Boolean(book.new_contacts),
      ...keeperOf(book)
    });
    const here = new Map(linked.map((book) => [`${book.provider}\n${accountKeyOf(book.account)}\n${book.external_id}`, book]));
    const books = [];
    const problems = [];
    for (const provider of LINKED_BOOKS) {
      const answer = await ask({ provider, account: "" }, "contacts_info.books", {});
      if (!answer || answer.error) {
        // Every kind is offered, one the app may not use yet named as such (D-259, amended 2026-12-06).
        problems.push(providerProblem(provider, answer));
        continue;
      }
      for (const { account, books: found = [] } of answer.accounts || []) {
        for (const entry of found) {
          const book = here.get(`${provider}\n${accountKeyOf(account)}\n${entry.id}`);
          books.push({
            provider,
            account,
            id: entry.id,
            name: entry.name || entry.id,
            count: entry.count ?? null,
            primary: Boolean(entry.primary),
            linked: book ? book.id : null,
            status: book ? statusOf(book) : null
          });
        }
      }
    }
    // A linked book none of them listed is still listed, so it can be seen and unlinked (calendarSync.js listUnlisted).
    const shown = new Set(books.map((entry) => String(entry.linked)));
    listUnlisted(linked.filter((book) => !shown.has(String(book.id))), books, problems, "books", (book) => ({
      provider: book.provider,
      account: book.account,
      id: book.external_id,
      name: book.name || book.external_id,
      count: null,
      primary: false,
      linked: book.id,
      status: statusOf(book)
    }));
    return { books, problems };
  }

  /** A contact's link to its book, while that book is linked: `{ source, book }`, or none (D-253). */
  async function sourceOf(contactId) {
    const [source] = await rec("list", "contact_sources", { where: "=contact == params.id", params: { id: String(contactId) }, limit: 1 });
    const book = source?.external_id && source.address_book ? await rec("get", "address_books", source.address_book) : null;
    return book && LINKED_BOOKS.includes(book.provider) ? { source, book } : null;
  }

  /** A home's contact's fields as the provider's change takes them, its organisation by name. */
  async function providerChanges(values) {
    const changes = {};
    for (const [key, provider] of Object.entries(FIELD_NAMES)) if (Object.hasOwn(values, key)) changes[provider] = values[key] ?? "";
    if (Object.hasOwn(values, "organisation")) {
      const organisation = values.organisation ? await rec("get", "organisations", String(values.organisation)) : null;
      changes.organisation = organisation?.name || "";
    }
    return changes;
  }

  /**
   * A linked contact changed (D-253): in its book first, and here only once the book took it; refused, or waiting for
   * the person's yes, nothing changes here and `notify` says why. A contact of no linked book changes here alone.
   * @param {string} contactId
   * @param {Record<string, unknown>} values the contact's fields the layer keeps, by key
   */
  async function changeContact(contactId, values) {
    const linked = await sourceOf(contactId);
    if (linked) {
      const { source, book } = linked;
      const contact = await rec("get", "contacts", String(contactId));
      const answer = await ask(book, "contact_change.change", {
        contactId: source.external_id,
        bookId: book.external_id,
        contact: values.name || contact?.name || "",
        changes: await providerChanges(values)
      });
      const failed = answer?.error ? `: ${why(answer)}` : "";
      const refused = refusalWords(answer, bookWords(book), `didn't take the change, so nothing changed${failed}.`, "nothing has changed here yet: it shows here once it has it");
      if (refused) return { notify: refused, waiting: answer?.status === "waiting_for_approval" };
      // Here, then the version the book keeps, so this change coming back changes nothing; refused here (an app's rule),
      // the version stays the one this contact has, and the next sync brings the book's change in.
      await rec("update", "contacts", String(contactId), values);
      await rec("update", "contact_sources", source.id, { version: String(answer.result?.etag || source.version || "") });
    } else {
      await rec("update", "contacts", String(contactId), values);
    }
    return { notify: linked ? `Changed here and in ${bookWords(linked.book)}.` : "Changed.", changed: true };
  }

  /** A linked contact removed (D-253): deleted in its book first, and only then no longer linked here. */
  async function removeContact(contactId) {
    const linked = await sourceOf(contactId);
    if (!linked) return { notify: "Removed.", removed: true };
    const { source, book } = linked;
    const contact = await rec("get", "contacts", String(contactId));
    const answer = await ask(book, "contact_change.remove", { contactId: source.external_id, contact: contact?.name || "" });
    const refused = refusalWords(answer, bookWords(book), `didn't remove it, so it's still here${answer?.error ? `: ${why(answer)}` : ""}.`, "it's still here: it goes once it has been removed there");
    if (refused) return { notify: refused, waiting: answer?.status === "waiting_for_approval" };
    await rec("update", "contact_sources", source.id, { external_id: "" });
    return { notify: "Removed.", removed: true };
  }

  /**
   * A new contact made in the address book chosen for new contacts (D-253), there first: answers `{ book, externalId,
   * version }` once the book made it, `{ notify, waiting }` when it refused or waits for a yes, or null when no linked
   * book takes new contacts (the contact stays the home's own).
   * @param {Record<string, unknown>} values the new contact's fields, by key
   */
  async function makeThere(values, chosen = undefined) {
    const book = chosen === undefined ? await newContactsBook() : chosen;
    if (!book) return null;
    const answer = await ask(book, "contact_change.add", { bookId: book.external_id, contact: String(values.name || ""), changes: await providerChanges(values) });
    const failed = answer?.error ? `: ${why(answer)}` : "";
    const refused = refusalWords(answer, bookWords(book), `didn't take the new contact, so nothing was added${failed}.`, "nothing has been added yet: it shows here once it has it");
    if (refused) return { notify: refused, waiting: answer?.status === "waiting_for_approval" };
    return { book, externalId: String(answer.result?.id || ""), version: String(answer.result?.etag || "") };
  }

  /** The linked address book a new contact goes to first, or null when none is chosen. */
  async function newContactsBook() {
    const [book] = await rec("list", "address_books", { where: "=new_contacts == params.yes", params: { yes: true }, limit: 1 });
    return book && LINKED_BOOKS.includes(book.provider) ? book : null;
  }

  /**
   * The linked address book new contacts go to (one for the home), or none when `bookId` is empty; one that isn't a linked
   * book changes nothing. Who may choose is the caller's to check (scriptAddressBooks.js, layerLocks.js `keeperChooses`).
   */
  async function chooseNewContacts(bookId) {
    const chosen = await rec("list", "address_books", { where: "=new_contacts == params.yes", params: { yes: true }, limit: 100 });
    const book = bookId ? await rec("get", "address_books", String(bookId)) : null;
    if (bookId && (!book || !LINKED_BOOKS.includes(book.provider))) throw refused("That address book isn't linked any more, so new contacts can't go to it.");
    const leaving = chosen.filter((entry) => String(entry.id) !== String(bookId));
    for (const each of leaving) await rec("update", "address_books", each.id, { new_contacts: false });
    if (!book) return { newContacts: null };
    await rec("update", "address_books", book.id, { new_contacts: true });
    return { newContacts: book.id };
  }

  return Object.freeze({
    available,
    sync,
    link,
    unlink,
    catchUp,
    changeContact,
    removeContact,
    makeThere,
    newContactsBook,
    chooseNewContacts
  });
}
