import assert from "node:assert/strict";
import test from "node:test";
import { noticesOnInstall, templateNamed } from "../../packages/apps/src/server/templates.js";

// Which ready-made apps have their notices switched on as an owner or admin installs them (D-309): those whose own jobs
// notify the home's members (notify.member), and nothing else of theirs sends a notice. Email (to people outside the home)
// and a form's notices (sent at a visitor's say-so) keep waiting for an owner or admin in the app's Logic tab. Installing
// itself, by whom and what it switches on, is appsTemplateNotices.integration.test.js's.

const job = (code) => ({ key: "morning", kind: "job", summary: "Says something each morning", settings: { every: "day", at: "07:30" }, code });
const NOTIFIES = job("async function main() { await notify.member({ to: \"owners\", text: \"Morning\" }); return {}; }");
const formSending = (send) => ({
  screens: { add: { content: [{ type: "form", table: "enquiries", onSubmit: [send] }] } }
});

test("a template whose jobs notify the home's members has its notices switched on at install", () => {
  assert.equal(noticesOnInstall(templateNamed("shopping_list")), true);
});

test("a template whose jobs only email keeps its notices off at install", () => {
  const emails = job("async function main() { await notify.email({ to: \"sam@example.com\", subject: \"Hi\", text: \"Hi\" }); return {}; }");
  assert.equal(noticesOnInstall({ key: "mailer", scripts: [emails], definition: {} }), false);
});

test("a template whose notices come from a form keeps them off at install", () => {
  assert.equal(noticesOnInstall(templateNamed("contact_form")), false);
});

test("a template whose jobs notify and whose form notifies too keeps its notices off at install", () => {
  const both = { key: "desk", scripts: [NOTIFIES], definition: formSending({ notify: { to: "owners", text: "=record.name" } }) };
  assert.equal(noticesOnInstall(both), false);
});

test("a template whose jobs notify and whose form only emails has its notices switched on at install", () => {
  const emailing = { key: "desk", scripts: [NOTIFIES], definition: formSending({ email: { to: "=record.email", subject: "Thanks", text: "Thanks" } }) };
  assert.equal(noticesOnInstall(emailing), true);
});

test("a template whose button names notify.member has its notices off at install", () => {
  const button = { ...NOTIFIES, kind: "action" };
  assert.equal(noticesOnInstall({ key: "desk", scripts: [button], definition: {} }), false);
});
