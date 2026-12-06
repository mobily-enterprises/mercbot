import assert from "node:assert/strict";
import test from "node:test";
import { createLayerParts } from "../../packages/apps/src/server/layerParts.js";

// The Calendars and Address books parts' asks (D-246, D-249), as the route hands them on: each part asks only what it is
// for, and a layer's failure that isn't a refusal of its own comes back as the part's, in its words. The home's apps and
// the scripts' layer host are stand-ins: the live app's screen holds the part, and the host answers or fails as told.

/** The parts on a live app whose screen "people" holds one part of `type`, its host answering with `answer`. */
function partsWith(type, answer) {
  const asked = [];
  const apps = {
    get: async () => ({ app: { id: "3", workspaceId: "5" }, definition: { screens: { people: { content: [{ type, title: "Yours" }] } } } })
  };
  const scripts = { layerFor: (host) => async (op, args) => (asked.push([host, op, args]), answer()) };
  return { asked, parts: createLayerParts({ apps, scripts }) };
}
const at = (op, input) => ({ slug: "contacts", screen: "people", path: "content/0", op, input });

test("an Address books part never asks where new events go, nor a Calendars part where new contacts go", async () => {
  const books = partsWith("address_books", () => ({ newContacts: null }));
  await assert.rejects(books.parts.ask({}, "address_books", at("newEvents", { id: "4" })), {
    statusCode: 400, code: "apps_address_books_ask", message: "An address books part lists, links, unlinks or syncs address books."
  });
  const calendars = partsWith("calendars", () => ({ newEvents: null }));
  await assert.rejects(calendars.parts.ask({}, "calendars", at("newContacts", { id: "4" })), {
    statusCode: 400, code: "apps_calendars_ask", message: "A calendars part lists, links, unlinks or syncs calendars."
  });
  assert.deepEqual([books.asked, calendars.asked], [[], []], "nothing asked of either layer");
  assert.deepEqual(await books.parts.ask({}, "address_books", at("newContacts", { id: "4" })), { newContacts: null });
  assert.deepEqual(books.asked, [["addressBooks", "newContacts", ["4"]]]);
});

test("a layer's failure that isn't a refusal of its own is the part's refusal, in the layer's words", async () => {
  const { parts } = partsWith("address_books", () => {
    throw new Error("an address book is linked from Google or Outlook or CardDAV");
  });
  await assert.rejects(parts.ask({}, "address_books", at("link", { provider: "Paper" })), {
    statusCode: 422, code: "apps_address_books_refused", message: "an address book is linked from Google or Outlook or CardDAV"
  });
});

// The quality pass (2026-12-06): an app changed while a person had it open (its Builder moved or took away the part)
// says so and what to do, rather than naming what the person never asked for.
test("a part the app's screen no longer has says so, with what to do", async () => {
  const { asked, parts } = partsWith("calendars", () => ({ calendars: [], problems: [] }));
  await assert.rejects(parts.ask({}, "calendars", { ...at("available"), path: "content/1" }), {
    statusCode: 404, code: "apps_calendars_not_found", message: "This screen no longer has these calendars: open the app again to see it as it is now."
  });
  const books = partsWith("calendars", () => ({ books: [], problems: [] }));
  await assert.rejects(books.parts.ask({}, "address_books", at("available")), {
    statusCode: 404, code: "apps_address_books_not_found", message: "This screen no longer has these address books: open the app again to see it as it is now."
  });
  assert.deepEqual([asked, books.asked], [[], []], "nothing asked of either layer");
});
