import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { openable, valueHref, webAddress } from "../../packages/apps/src/shared/addresses.js";
import { scriptRowRefusal } from "../../packages/apps/src/shared/listParts.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { field } from "../support/appFields.mjs";

// A button's steps may open an address, copy words and share (D-334): `open` takes https, http, tel, mailto, sms and
// geo addresses only, `copy` its words, `share` its text and a web address. They happen on the person's device, so the
// server runner hands them back as effects for the browser, an address worked out by a formula checked again there.
const contacts = {
  id: "t_contacts",
  key: "contacts",
  label: "Contacts",
  obsolete: false,
  fields: [field("f_name", "name", "text"), field("f_phone", "phone", "phone"), field("f_email", "email", "email"), field("f_site", "site", "url")]
};
const tables = [contacts];
const screenWith = (steps) => ({
  home: "card",
  screens: {
    card: {
      params: { id: { type: "string" } },
      data: { person: { record: "contacts", id: "=params.id" } },
      content: [{ type: "button", label: "Go", do: steps }]
    }
  }
});
const problems = (steps) => checkApp(screenWith(steps), tables).map((error) => `${error.path}: ${error.message}`);
const OPEN_REFUSED = "is an https, http, tel, mailto, sms or geo address, or a formula giving one.";

test("the save check takes an open of each kind of address, words to copy and a share", () => {
  assert.deepEqual(problems([
    { open: "https://example.com/menu" },
    { open: "http://example.com" },
    { open: "tel:+61400111222" },
    { open: "mailto:pat@example.com" },
    { open: "sms:+61400111222" },
    { open: "geo:-31.95,115.86" },
    { open: '="tel:" + data.person.phone' },
    { copy: "=data.person.email" },
    { copy: "Our address: 1 Main St" },
    { share: { text: '="Call " + data.person.name' } },
    { share: { text: "Our menu", url: "=data.person.site" } },
    { share: { text: "Our menu", url: "https://example.com/menu" } }
  ]), []);
});

test("the save check refuses an open of any other kind of address", () => {
  assert.deepEqual(problems([
    { open: "javascript:alert(1)" },
    { open: "data:text/html,<b>hi</b>" },
    { open: "file:///etc/passwd" },
    { open: "ftp://example.com" },
    { open: "tel:" },
    { open: "example.com" },
    { open: 3 }
  ]), [0, 1, 2, 3, 4, 5, 6].map((index) => `screens.card.content[0].do[${index}].open: ${OPEN_REFUSED}`));
});

test("the save check refuses a share without words, with an address that isn't a web page's, or with other settings", () => {
  assert.deepEqual(problems([
    { share: "Our menu" },
    { share: { url: "https://example.com" } },
    { share: { text: "Our menu", url: "mailto:pat@example.com" } },
    { share: { text: "Our menu", title: "Menu" } },
    { copy: { text: "x" } },
    { open: "=1.0" }
  ]), [
    'screens.card.content[0].do[0].share: is { "text": "<words>", "url"?: "<https address>" }, each words or a formula giving them.',
    "screens.card.content[0].do[1].share.text: is the words to share, or a formula giving them.",
    "screens.card.content[0].do[2].share.url: is an https or http address, or a formula giving one.",
    "screens.card.content[0].do[3].share.title: share has only text and url.",
    "screens.card.content[0].do[4].copy: is the words to copy, or a formula giving them.",
    "screens.card.content[0].do[5].open: must be string, but this formula gives double."
  ]);
});

test("the save check takes them on a public screen and on a script's rows", () => {
  const app = {
    home: "hello",
    public: { home: "hello", tables: {} },
    screens: { hello: { public: true, content: [{ type: "button", label: "Call us", do: [{ open: "tel:+61400111222" }, { copy: "1 Main St" }, { share: { text: "Visit us" } }] }] } }
  };
  assert.deepEqual(checkApp(app, tables), []);
  assert.equal(scriptRowRefusal([{ open: "=row.site" }, { copy: "=row.name" }, { share: { text: "=row.name" } }]), null);
});

test("an older app without them checks as it did", () => {
  assert.deepEqual(problems([{ notify: "Saved" }, { go: { screen: "card", params: { id: "=params.id" } } }]), []);
});

test("a rename reaches the formulas of an open, a copy and a share", () => {
  const steps = [{ open: '="tel:" + data.person.phone' }, { copy: "=data.person.email" }, { share: { text: "=data.person.name", url: "=data.person.site" } }];
  const stored = toIds(screenWith(steps), tables).definition;
  const renamed = [{ ...contacts, fields: contacts.fields.map((entry) => (entry.key === "phone" ? { ...entry, key: "mobile" } : entry)) }];
  assert.deepEqual(toNames(stored, renamed).screens.card.content[0].do, [
    { open: '="tel:" + data.person.mobile' },
    { copy: "=data.person.email" },
    { share: { text: "=data.person.name", url: "=data.person.site" } }
  ]);
});

test("the app's guide says what an open, a copy and a share do", () => {
  const guide = appGuide({ name: "Contacts", definition: screenWith([{ open: "tel:+61400111222" }, { copy: "1 Main St" }, { share: { text: "Visit us", url: "https://example.com" } }]), tables });
  assert.equal(guide.split("\n").find((line) => line.startsWith("- button Go")), "- button Go: opens tel:+61400111222, then copies 1 Main St, then shares Visit us with https://example.com");
});

// The runner works each one out as the button is pressed and hands it to the browser.
const runtimeFor = (steps, record) => createRuntime({
  apps: {
    get: async () => ({
      app: { id: "a_1", slug: "contacts", name: "Contacts", kind: "app" },
      version: { id: "v_1", draft: false },
      definition: { home: "card", screens: { card: { content: [{ type: "list", rows: "=data.people", title: "=row.name", onOpen: steps }], data: { people: { from: "contacts" } } } } },
      tables: [contacts]
    })
  },
  gate: { get: async () => ({ id: "7", f_name: record.name, f_phone: record.phone, f_email: record.email, f_site: record.site }) },
  scripts: { functionsFor: async () => [], runNamed: async () => null },
  practices: {}
});
const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" } };
const PAT = { id: "7", name: "Pat", phone: "+61 400 111 222", email: "pat@example.com", site: "https://pat.example.com" };
const press = (steps, record = PAT) => runtimeFor(steps, record).action(ctx, { slug: "contacts", version: "live", screen: "card", path: "content/0/onOpen", row: "7" });

test("the runner hands an open, a copy and a share to the browser, their formulas worked out", async () => {
  const result = await press([{ open: '="tel:" + row.phone' }, { copy: "=row.email" }, { share: { text: '="Meet " + row.name', url: "=row.site" } }, { share: { text: "Hello" } }]);
  assert.deepEqual(result.effects, [
    { open: "tel:+61 400 111 222" },
    { copy: "pat@example.com" },
    { share: { text: "Meet Pat", url: "https://pat.example.com" } },
    { share: { text: "Hello" } }
  ]);
});

test("the runner opens nothing a formula makes of another kind of address, and says why", async () => {
  const said = "This button can't open that address: it opens only https, http, tel, mailto, sms and geo addresses.";
  const odd = { ...PAT, site: "javascript:alert(1)" };
  assert.deepEqual((await press([{ open: "=row.site" }], odd)).effects, [{ notify: said }]);
  assert.deepEqual((await press([{ share: { text: "Hi", url: "=row.site" } }], odd)).effects, [{ notify: "This button can't share that address: it shares only https and http addresses." }]);
});

// What a stored phone number, email address and web address taps to on a screen (AppField, AppList).
test("a phone number taps to a call, an email address to a mail and a web address to its page", () => {
  assert.deepEqual(
    [valueHref("phone", "+61 (400) 111-222"), valueHref("email", " pat@example.com "), valueHref("url", "https://pat.example.com/a?b=1"), valueHref("url", "http://x.example")],
    ["tel:+61400111222", "mailto:pat@example.com", "https://pat.example.com/a?b=1", "http://x.example"]
  );
});

test("a value that makes no address, or a web address of another kind, taps to nothing", () => {
  assert.deepEqual(
    [valueHref("url", "javascript:alert(1)"), valueHref("url", "example.com"), valueHref("phone", "ask at desk"), valueHref("email", "pat"), valueHref("text", "https://x.example"), valueHref("phone", null)],
    [null, null, null, null, null, null]
  );
  assert.deepEqual([openable("JAVASCRIPT:x"), openable("Tel:+1"), webAddress("geo:1,2"), openable("https://a.example\nb")], [false, true, false, false]);
});
