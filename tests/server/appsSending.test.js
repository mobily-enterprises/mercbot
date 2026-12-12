import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { field } from "../support/appFields.mjs";

// What a create form sends on submit (D-137): the save check names what each send needs, an edit form has none, its
// formulas see the record as `record` and are stored by field ids, and on a public screen they read only what visitors
// may read besides the record they added.
const tables = [
  { id: "t_s", key: "signups", label: "Sign-ups", obsolete: false, titleFieldId: "f_n", fields: [field("f_n", "name", "text"), field("f_e", "email", "email")] },
  { id: "t_v", key: "venues", label: "Venues", obsolete: false, titleFieldId: "f_a", fields: [field("f_a", "address", "text"), field("f_c", "code", "text")] }
];
const thanks = { email: { to: "=record.email", subject: "You're in", text: '="See you, " + record.name' } };
const form = (onSubmit, extra = {}) => ({ type: "form", table: "signups", fields: ["name", "email"], buttons: [], onSubmit, ...extra });
const app = (part, extra = {}) => ({ home: "signup", screens: { signup: { data: { venue: { record: "venues", id: "=\"1\"" } }, content: [part], ...extra.screen } }, ...extra.app });
const errors = (definition) => checkApp(definition, tables).map((error) => [error.path, error.message]);
const sends = "screens.signup.content[0].onSubmit";

test("a create form's email and owners' notice pass the save check", () => {
  assert.deepEqual(checkApp(app(form([thanks, { notify: { to: "owners", text: '="New: " + record.name' } }])), tables), []);
});

test("a create form's email needs its text", () => {
  assert.deepEqual(errors(app(form([{ email: { to: "=record.email", subject: "Hi" } }]))), [[`${sends}[0].email.text`, "email needs text."]]);
});

test("a create form's send is an email or a notice, nothing else", () => {
  assert.deepEqual(errors(app(form([{ sms: { to: "x" } }]))), [[`${sends}[0]`, 'is { "email": { to, subject, text } } or { "notify": { to, text } }.']]);
});

test("a create form's email has only to, subject and text", () => {
  assert.deepEqual(errors(app(form([{ email: { ...thanks.email, cc: "x" } }]))), [[`${sends}[0].email.cc`, "email has only to, subject, text."]]);
});

test("a create form's send names only its record's fields", () => {
  assert.deepEqual(errors(app(form([{ email: { ...thanks.email, to: "=record.phone" } }]))), [[`${sends}[0].email.to`, 'signups has no field "phone".']]);
});

test("a create form sends at most 3 on submit", () => {
  // Four sends as a definition arrives, from JSON: each its own object.
  assert.deepEqual(errors(app(form(Array.from({ length: 4 }, () => structuredClone(thanks))))), [
    [sends, 'is a list of up to 3 sends: { "email": { to, subject, text } } or { "notify": { to, text } }.']
  ]);
});

test("an edit form sends nothing on submit", () => {
  assert.deepEqual(errors(app({ type: "form", record: "=data.venue", fields: ["address"], buttons: [], onSubmit: [thanks] })), [[sends, "only a form that adds a record (table) sends on submit."]]);
});

test("a create form's sends are stored by field ids", () => {
  const stored = toIds(app(form([thanks])), tables).definition.screens.signup.content[0].onSubmit[0].email;
  assert.deepEqual([stored.to, stored.text], ["=record.f_e", '="See you, " + record.f_n']);
});

test("a create form's sends stored by ids read back by names as they were", () => {
  assert.deepEqual(toNames(toIds(app(form([thanks])), tables).definition, tables).screens.signup.content[0].onSubmit[0], thanks);
});

test("on a public screen, a send reads only what visitors may read, besides the record they added", () => {
  const open = (send) => app(form([send]), {
    screen: { public: true },
    app: { public: { home: "signup", tables: { signups: { can: ["create"], write: ["name", "email"] }, venues: { can: ["get"], rows: "all", read: ["address"] } } } }
  });
  assert.deepEqual(checkApp(open({ email: { ...thanks.email, text: '="Meet at " + data.venue.address' } }), tables), [], "the venue's address is theirs to read");
  assert.deepEqual(errors(open({ email: { ...thanks.email, text: '="The door code is " + data.venue.code' } })), [
    [`${sends}[0].email.text`, 'visitors can\'t read venues.code: add "code" to public.tables.venues.read.']
  ], "the door code isn't");
});
