import { why } from "./calendarSync.js";
import { NOT_ALLOWED } from "./scriptConnected.js";

// The contacts layer (D-249): address books of a home's Google and Outlook accounts read into the home's shared contacts
// (packages/apps/catalog), each contact keeping where it came from (contact_sources), so every app using the home's
// contacts has the whole address book at once and can say whose it is. It reads one way: a provider's change comes in,
// and what the home changes stays here. A contact already here with the same email is the same person: the book becomes
// one more of its sources and fills only what it lacks, so a person in Google and in Outlook is one contact with two
// sources. A contact the link made follows its book; one the book no longer has is put away, unless another book still
// has it. Each provider answers in the same shapes (accountTools.js `contacts_info`), so nothing here knows Google from
// Outlook but its name. A page's contacts are read and written together: a few calls a page, never a call a contact.

/** An address book's provider, by the `provider` its record keeps, as the connected app it is. */
export const CONTACT_PROVIDERS = Object.freeze({ Google: "google-contacts", Outlook: "outlook" });
/** The provider names an address book is linked by. */
export const LINKED_BOOKS = Object.freeze(Object.keys(CONTACT_PROVIDERS));

const providerName = (book) => (book.provider === "Outlook" ? "Outlook" : "Google");
const firstEmail = (contact) => String(contact.emails?.[0] || "").trim().toLowerCase();
const LINKED_WHERE = { where: "=provider == params.google || provider == params.outlook", params: { google: "Google", outlook: "Outlook" } };

/** A provider's contact as the home's contact's fields, its organisation the home's record of that name. */
function contactValues(contact, organisations) {
  const name = contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(" ") || contact.emails?.[0] || contact.phones?.[0] || "(no name)";
  return {
    name,
    first_name: contact.firstName || "",
    last_name: contact.lastName || "",
    email: contact.emails?.[0] || "",
    phone: contact.phones?.[0] || "",
    organisation: contact.organisation ? organisations.get(contact.organisation) || null : null,
    role: contact.role || "",
    address: contact.address || "",
    birthday: contact.birthday || null
  };
}

/** What a contact here lacks that its book has: the empty fields filled, nothing it has changed. */
function filled(here, values) {
  const changes = {};
  for (const [key, value] of Object.entries(values)) if (value && !here[key]) changes[key] = value;
  return changes;
}

/**
 * @param {object} dependencies
 * @param {(operation: string, table: string, ...args: unknown[]) => Promise<any>} dependencies.rec the home's records, as
 *   a script's `records` reads and writes them (get, list, create, update, createMany, updateMany, markObsoleteMany)
 * @param {(book: { provider: string, account: string }, action: string, input: object) => Promise<any>} dependencies.ask
 *   the book's provider, through the connected app of its account; a refusal comes as `{ error }`
 * @param {{ pages: number, pageSize: number }} [dependencies.budget] how much one sync reads
 * @param {() => Date} [dependencies.now]
 */
export function createContactsSync({ rec, ask, budget = { pages: 4, pageSize: 50 }, now = () => new Date() }) {
  /** The home's organisations by name for a page's contacts, the ones it lacks made. */
  async function organisationsFor(contacts) {
    const names = [...new Set(contacts.map((contact) => contact.organisation).filter(Boolean))];
    if (!names.length) return new Map();
    const found = await rec("list", "organisations", { where: "=name in params.names", params: { names }, limit: 100 });
    const byName = new Map(found.map((organisation) => [organisation.name, organisation.id]));
    const missing = names.filter((name) => !byName.has(name));
    if (missing.length) {
      const made = await rec("createMany", "organisations", missing.map((name) => ({ name })));
      made.forEach((organisation, index) => byName.set(missing[index], organisation.id));
    }
    return byName;
  }

  /** The contacts a page's removals leave without any book, among the ones their link made: those are put away. */
  async function removeAll(gone) {
    if (!gone.length) return 0;
    await rec("markObsoleteMany", "contact_sources", gone.map((source) => source.id));
    const made = [...new Set(gone.filter((source) => source.made).map((source) => source.contact))];
    if (!made.length) return gone.length;
    const left = await rec("list", "contact_sources", { where: "=contact in params.contacts", params: { contacts: made }, limit: 100 });
    const kept = new Set(left.filter((source) => !gone.some((entry) => entry.id === source.id)).map((source) => source.contact));
    const orphans = made.filter((contact) => !kept.has(contact));
    if (orphans.length) await rec("markObsoleteMany", "contacts", orphans);
    return gone.length;
  }

  /** One page of a book's contacts applied here (see above). Answers how many changed. */
  async function applyPage(book, contacts) {
    const ids = contacts.map((contact) => String(contact.id));
    const found = ids.length
      ? await rec("list", "contact_sources", { where: "=address_book == params.book && external_id in params.ids", params: { book: book.id, ids }, limit: 100 })
      : [];
    const sources = new Map(found.map((source) => [source.external_id, source]));
    const fresh = contacts.filter((contact) => sources.get(String(contact.id))?.version !== contact.etag);
    const gone = fresh.filter((contact) => contact.removed && sources.has(String(contact.id)))
      .map((contact) => sources.get(String(contact.id)));
    const kept = fresh.filter((contact) => !contact.removed);
    const organisations = await organisationsFor(kept);

    // A new one's email, matched against the home's contacts: the same person, already here.
    const newOnes = kept.filter((contact) => !sources.has(String(contact.id)));
    // As written and in lower case, so either way a home wrote it matches.
    const emails = [...new Set(newOnes.flatMap((contact) => [String(contact.emails?.[0] || "").trim(), firstEmail(contact)]).filter(Boolean))];
    const known = emails.length ? await rec("list", "contacts", { where: "=email in params.emails", params: { emails }, limit: 100 }) : [];
    const byEmail = new Map(known.map((contact) => [String(contact.email).toLowerCase(), contact]));

    const contactChanges = new Map();
    const sourceChanges = [];
    const toMake = [];
    const making = new Map();
    const newSources = [];
    for (const contact of kept) {
      const values = contactValues(contact, organisations);
      const source = sources.get(String(contact.id));
      if (source) {
        if (source.made) contactChanges.set(source.contact, values);
        sourceChanges.push({ id: source.id, values: { version: contact.etag } });
        continue;
      }
      const here = byEmail.get(firstEmail(contact));
      if (here) {
        const lacking = filled(here, values);
        if (Object.keys(lacking).length && !contactChanges.has(here.id)) contactChanges.set(here.id, lacking);
        newSources.push({ contact: here.id, external_id: String(contact.id), version: contact.etag, made: false });
        continue;
      }
      // Two of a page with one email are one person too: the second a source of the contact the first makes.
      const email = firstEmail(contact);
      const madeSource = { external_id: String(contact.id), version: contact.etag, made: true };
      if (email && making.has(email)) {
        making.get(email).sources.push(madeSource);
      } else {
        const pending = { values, sources: [madeSource] };
        toMake.push(pending);
        if (email) making.set(email, pending);
      }
    }

    const made = toMake.length ? await rec("createMany", "contacts", toMake.map((pending) => pending.values)) : [];
    toMake.forEach((pending, index) => newSources.push(...pending.sources.map((source) => ({ ...source, contact: made[index].id }))));
    if (contactChanges.size) await rec("updateMany", "contacts", [...contactChanges].map(([id, values]) => ({ id, values })));
    if (sourceChanges.length) await rec("updateMany", "contact_sources", sourceChanges);
    if (newSources.length) await rec("createMany", "contact_sources", newSources.map((source) => ({ ...source, address_book: book.id })));
    return kept.length + (await removeAll(gone));
  }

  /**
   * A book brought up to date, at most `pages` pages of `pageSize` contacts: from the page it stopped at, else its cursor
   * (everything again when the provider forgot it). It stops with its place kept, and the next sync carries on. Answers
   * `{ changed, done, total }`, or with `problem` when the provider refused, which the book keeps.
   */
  async function sync(bookId, { pages = budget.pages, pageSize = budget.pageSize } = {}) {
    // Its row first, so a second sync of it at the same moment waits for this one and reads the sources it made.
    await rec("update", "address_books", bookId, { sync_started: now().toISOString() });
    const book = await rec("get", "address_books", bookId);
    if (!book || !LINKED_BOOKS.includes(book.provider)) return { changed: 0, done: true, total: 0, unlinked: true };
    let cursor = book.cursor || "";
    let page = book.page_cursor || "";
    let changed = 0;
    const total = () => Number(book.contacts_in || 0) + changed;
    const changes = () => ask(book, "contacts_info", { action: "changes", bookId: book.external_id, syncToken: cursor, pageToken: page, pageSize });
    for (let read = 0; read < pages; read += 1) {
      let answer = await changes();
      if (answer?.expired) {
        cursor = "";
        page = "";
        answer = await changes();
      }
      if (!answer || answer.error) {
        const problem = `Reading ${providerName(book)} contacts failed: ${why(answer)}. It's tried again every 15 minutes.`;
        await rec("update", "address_books", book.id, { problem });
        return { changed, done: false, total: total(), problem };
      }
      changed += await applyPage(book, answer.contacts || []);
      if (!answer.nextPageToken) {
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
    const [known] = await rec("list", "address_books", {
      where: "=provider == params.provider && account == params.account && external_id == params.id",
      params: { provider, account, id: externalId },
      limit: 1
    });
    const values = { name, provider, account, external_id: externalId, cursor: "", page_cursor: "", contacts_in: 0, problem: "", ...(linkedBy ? { linked_by: linkedBy } : {}) };
    const id = known ? known.id : (await rec("create", "address_books", values)).id;
    if (known) await rec("update", "address_books", id, values);
    return { book: await rec("get", "address_books", id), read: await sync(id) };
  }

  /** A book unlinked: nothing more comes from it, and its contacts stay here as the home's own. */
  async function unlink(bookId) {
    const book = await rec("get", "address_books", bookId);
    if (!book) return false;
    await rec("update", "address_books", book.id, { provider: "This app", cursor: "", page_cursor: "" });
    return true;
  }

  /** Every linked book kept current (each 15 minutes): the ones synced longest ago first, at most `most` a run. */
  async function catchUp({ most = 3 } = {}) {
    const linked = await rec("list", "address_books", { ...LINKED_WHERE, sort: "synced", limit: most });
    for (const book of linked) await sync(book.id);
    return { synced: linked.map((book) => book.id) };
  }

  /**
   * The address books of the home's connected Google and Outlook accounts the app may use (each account's whole contacts
   * and each contact group in it), and, when one is linked here, how its reading stands; a provider the app can't reach is
   * named with why, never left out quietly.
   */
  async function available() {
    const linked = await rec("list", "address_books", { ...LINKED_WHERE, limit: 100 });
    const here = new Map(linked.map((book) => [`${book.provider}\n${book.account}\n${book.external_id}`, book]));
    const books = [];
    const problems = [];
    for (const provider of LINKED_BOOKS) {
      const answer = await ask({ provider, account: "" }, "contacts_info", { action: "books" });
      if (!answer || answer.error) {
        problems.push({ provider, problem: why(answer), notAllowed: answer?.code === NOT_ALLOWED });
        continue;
      }
      for (const { account, books: found = [] } of answer.accounts || []) {
        for (const entry of found) {
          const book = here.get(`${provider}\n${account}\n${entry.id}`);
          books.push({
            provider,
            account,
            id: entry.id,
            name: entry.name || entry.id,
            count: entry.count ?? null,
            primary: Boolean(entry.primary),
            linked: book ? book.id : null,
            status: book ? { synced: book.synced || null, problem: book.problem || "", contactsIn: Number(book.contacts_in || 0), reading: Boolean(book.page_cursor) } : null
          });
        }
      }
    }
    return { books, problems };
  }

  return Object.freeze({
    available,
    sync,
    link,
    unlink,
    catchUp
  });
}
