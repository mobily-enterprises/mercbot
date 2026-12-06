import { randomUUID } from "node:crypto";
import ICAL from "ical.js";
import { addressBookMultiGet, addressBookQuery, createObject, deleteObject, fetchAddressBooks, updateObject } from "tsdav";
import { ConnectedAppError } from "./connectedApps.js";
import { davRefusal, davWork, headersOf, listingFetch, ownAddress, ownObject, syncPage, textOf, unlessBroken } from "./davCommon.js";

// A CardDAV address book (iCloud, Fastmail, Nextcloud and any server speaking the standard, plan item 12), answering what
// the contacts layer and the bots' contact tools ask of Google's and Outlook's (docs/providers.md): its address books,
// their changes a page at a time by WebDAV sync, a contact changed (only the fields asked, the rest the person keeps
// there staying, the new email or phone first), added and removed, and a search by name. Contacts are vCards, read and
// written with ical.js; every address used is the account's own server's (davCommon.js).

const PAGE = 100;
const PAGE_MOST = 200;
const FOUND_MOST = 10;
const VCARD = "text/vcard; charset=utf-8";

const own = (key, address) => ownAddress(key, address, "an address book or a contact", "CardDAV");
/** One contact's own file, never a whole address book (davCommon.js `ownObject`). */
const ownContact = (key, address) => ownObject(key, address, { what: "an address book or a contact", one: "contact", whole: "address book", service: "CardDAV" });

/** A vCard's address as one line: street, town, region, postcode, country. */
const addressLine = (adr) => (Array.isArray(adr) ? adr.slice(2).flat().filter(Boolean).join(", ") : String(adr || ""));
/** The text of a vCard date (BDAY), as YYYY-MM-DD. */
const dayOf = (value) => {
  const text = String(value || "");
  // A day as written ("1980-05-04", "19800504") or unpadded ("1990-5-3", which the vCard reader gives as "1990--5--3").
  const found = /^(\d{4})-*(\d{1,2})-*(\d{1,2})/u.exec(text);
  return found ? `${found[1]}-${found[2].padStart(2, "0")}-${found[3].padStart(2, "0")}` : "";
};

/** A contact as the layer reads it (as Google's and Outlook's are), from its vCard. */
function contactOf(href, etag, data) {
  const card = new ICAL.Component(ICAL.parse(String(data)));
  const [lastName = "", firstName = ""] = card.getFirstPropertyValue("n") || [];
  const org = card.getFirstPropertyValue("org");
  return {
    id: href,
    etag: String(etag || ""),
    removed: false,
    name: String(card.getFirstPropertyValue("fn") || ""),
    firstName: String(firstName || ""),
    lastName: String(lastName || ""),
    emails: card.getAllProperties("email").map((property) => String(property.getFirstValue() || "")).filter(Boolean),
    phones: card.getAllProperties("tel").map((property) => String(property.getFirstValue() || "").replace(/^tel:/u, "")).filter(Boolean),
    organisation: String((Array.isArray(org) ? org[0] : org) || ""),
    role: String(card.getFirstPropertyValue("title") || ""),
    address: addressLine(card.getFirstPropertyValue("adr")),
    birthday: dayOf(card.getFirstPropertyValue("bday"))
  };
}

/** The address books in the account's home, each by its address; the first is its main one. */
export async function addressBooks(key) {
  const home = own(key, key.api);
  const books = await davWork(key, "CardDAV", () =>
    fetchAddressBooks({ account: { accountType: "carddav", homeUrl: home, rootUrl: home }, headers: headersOf(key), fetch: listingFetch(key, "CardDAV") }));
  return books.map((book, index) => ({ id: own(key, book.url), name: String(textOf(book.displayName) || "Contacts"), count: null, primary: index === 0 }));
}

/** One page of what changed in an address book, as Google's `contactChanges` answers: a gone contact `removed`. */
export async function contactChanges(key, { bookId, syncToken = "", pageToken = "", pageSize = PAGE }) {
  const url = own(key, bookId);
  const size = Math.min(Math.max(Number(pageSize) || PAGE, 1), PAGE_MOST);
  const page = await davWork(key, "CardDAV", () => syncPage(key, url, { syncToken, pageToken, size, own: (address) => own(key, address), service: "CardDAV" }));
  if (page.expired) return { expired: true, contacts: [], nextPageToken: "", syncToken: "" };
  const contacts = page.members.filter((member) => member.gone).map((member) => ({ id: member.href, etag: "", removed: true }));
  const wanted = page.members.filter((member) => !member.gone).map((member) => member.href);
  if (wanted.length) {
    const read = await davWork(key, "CardDAV", () => addressBookMultiGet({
      url,
      props: { "d:getetag": {}, "card:address-data": {} },
      objectUrls: wanted,
      depth: "1",
      headers: headersOf(key),
      fetch: listingFetch(key, "CardDAV")
    }));
    for (const card of read) {
      const data = textOf(card.props?.addressData);
      const href = own(key, card.href);
      const contact = data && unlessBroken(() => contactOf(href, textOf(card.props?.getetag), data), null);
      if (contact) contacts.push(contact);
    }
  }
  return { expired: false, contacts, nextPageToken: page.nextPageToken, syncToken: page.syncToken };
}

/** The people whose name holds `name`, in every address book, at most 10, as the bots' find_contact shows them. */
export async function findContacts(key, name) {
  const found = [];
  for (const book of await addressBooks(key)) {
    if (found.length >= FOUND_MOST) break; // the other books aren't read once enough are found
    // A search the server fails is said, never answered as nobody found.
    const answers = await davWork(key, "CardDAV", () => addressBookQuery({
      url: book.id,
      props: { "d:getetag": {}, "card:address-data": {} },
      filters: { "card:prop-filter": { _attributes: { name: "FN" }, "card:text-match": { _attributes: { collation: "i;unicode-casemap", "match-type": "contains" }, _text: String(name) } } },
      depth: "1",
      headers: headersOf(key),
      fetch: listingFetch(key, "CardDAV")
    }));
    for (const answer of answers) {
      const data = textOf(answer.props?.addressData);
      if (!data || found.length >= FOUND_MOST) continue;
      const href = own(key, answer.href);
      const contact = unlessBroken(() => contactOf(href, "", data), null);
      if (!contact) continue;
      found.push({ name: contact.name, emails: contact.emails, phones: contact.phones });
    }
  }
  return found;
}

/** A vCard's fields changed to `changes` (the layer's names): only those given; another email or phone kept after the new. */
function changed(card, changes) {
  const has = (field) => Object.hasOwn(changes, field);
  const set = (name, value) => {
    if (value === "" || value === null || value === undefined) card.removeAllProperties(name);
    else card.updatePropertyWithValue(name, value);
  };
  const first = (name, value) => {
    const existing = card.getAllProperties(name);
    if (!value) {
      if (existing[0]) card.removeProperty(existing[0]);
      return;
    }
    if (existing[0]) existing[0].setValue(value);
    else card.addPropertyWithValue(name, value);
  };
  if (has("firstName") || has("lastName")) {
    const [last = "", given = "", ...rest] = card.getFirstPropertyValue("n") || [];
    card.updatePropertyWithValue("n", [has("lastName") ? String(changes.lastName || "") : last, has("firstName") ? String(changes.firstName || "") : given, ...(rest.length ? rest : ["", "", ""])]);
  }
  if (has("name")) set("fn", String(changes.name || ""));
  if (!card.getFirstPropertyValue("fn")) card.updatePropertyWithValue("fn", [changes.firstName, changes.lastName].filter(Boolean).join(" ") || changes.email || "(no name)");
  if (has("email")) first("email", String(changes.email || ""));
  if (has("phone")) first("tel", String(changes.phone || ""));
  if (has("organisation")) set("org", changes.organisation ? [String(changes.organisation)] : "");
  if (has("role")) set("title", String(changes.role || ""));
  if (has("address")) set("adr", changes.address ? ["", "", String(changes.address), "", "", "", ""] : "");
  if (has("birthday")) set("bday", dayOf(changes.birthday));
  return card;
}

/** A contact changed in its address book, written only if no one changed it there meanwhile (If-Match). */
export async function updateContact(key, { contactId, changes = {} }) {
  const url = ownContact(key, contactId);
  const { data, etag } = await davWork(key, "CardDAV", async () => {
    const response = await key.fetch(url, { method: "GET", headers: headersOf(key) });
    if (response.status === 404) throw new ConnectedAppError("That contact isn't in the address book any more.");
    if (!response.ok) throw davRefusal(response.status, "CardDAV");
    return { data: await response.text(), etag: response.headers.get("etag") || "" };
  });
  const card = changed(new ICAL.Component(ICAL.parse(data)), changes);
  const text = card.toString();
  const saved = await davWork(key, "CardDAV", () => updateObject({ url, data: text, etag, headers: headersOf(key, { "content-type": VCARD }), fetch: key.fetch }), { change: true });
  if (saved.status === 412) throw new ConnectedAppError("The contact changed in the address book meanwhile: read it again, then change it.");
  if (!saved.ok) throw davRefusal(saved.status, "CardDAV", { change: true });
  return contactOf(url, saved.headers.get("etag") || "", text);
}

/** A new contact in an address book. */
export async function createContact(key, { bookId, changes = {} }) {
  // No address book named: the account's main one (its first), as Google's My Contacts is; the home itself holds none.
  const main = bookId ? "" : (await addressBooks(key))[0]?.id;
  if (!bookId && !main) throw new ConnectedAppError("This CardDAV account has no address book to add the contact to.");
  const book = own(key, bookId || main);
  const uid = randomUUID();
  const card = changed(new ICAL.Component(ICAL.parse(["BEGIN:VCARD", "VERSION:3.0", `UID:${uid}`, "END:VCARD", ""].join("\r\n"))), changes);
  const text = card.toString();
  const url = own(key, `${book.replace(/\/?$/u, "/")}${uid}.vcf`);
  const saved = await davWork(key, "CardDAV", () => createObject({ url, data: text, headers: headersOf(key, { "content-type": VCARD, "if-none-match": "*" }), fetch: key.fetch }), { change: true });
  if (!saved.ok) throw davRefusal(saved.status, "CardDAV", { change: true });
  return contactOf(url, saved.headers.get("etag") || "", text);
}

/** A contact removed from its address book. */
export async function deleteContact(key, { contactId }) {
  const url = ownContact(key, contactId);
  const removed = await davWork(key, "CardDAV", () => deleteObject({ url, headers: headersOf(key), fetch: key.fetch }), { change: true });
  if (!removed.ok && removed.status !== 404) throw davRefusal(removed.status, "CardDAV", { change: true });
  return { id: url, removed: true };
}
