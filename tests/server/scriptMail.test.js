import assert from "node:assert/strict";
import test from "node:test";
import { createScriptMail } from "../../packages/apps/src/server/scriptMail.js";

// The mail interface for apps' scripts (D-256), its own rules, without a database: what each provider's answer becomes
// in the one shape scripts read, which call reaches which provider, and what is refused in words before any call. The
// connected apps (scriptConnected.js) are a stand-in answering as their `run` does, each call kept; that a job's draft is
// refused, the allowance of calls and what an app may use are appsScriptMail.integration.test.js's.

/** One run's `mail`, on a stand-in of the connected apps answering `answers` by "app action". */
function mailFor(answers) {
  const asked = [];
  const connectedApps = {
    forRun: () => async (name, [app, action, input, account]) => {
      asked.push([name, app, action, input, account]);
      const answer = answers[`${app} ${action}`];
      if (answer instanceof Error) throw answer;
      return answer ?? { error: `no answer for ${app} ${action}` };
    }
  };
  const mail = createScriptMail({ connectedApps }).forRun({ ctx: {}, limits: { data: 200, web: 5, connected: 5 }, row: { kind: "action" } });
  return { mail, asked };
}

const SEDNA = { provider: "Sedna", account: "", id: "11", name: "Chartering" };
const GMAIL = { provider: "Gmail", account: "pat@example.com", id: "INBOX", name: "INBOX" };

test("a Sedna message is read in the one shape, and a draft there is saved in its team, never sent", async () => {
  const { mail, asked } = mailFor({
    "sedna sedna_messages.read": { result: { id: 1001, from: "Kim Broker <kim@brokers.example>", to: "ops@example.com", subject: "Fixture recap", received: "2026-11-19T08:00:00Z", text: "Agreed at 40." } },
    "sedna sedna_mail.save_draft": { status: "done", result: { id: "d9" } }
  });
  assert.deepEqual(await mail("read", [SEDNA, "1001"]), {
    id: "1001", from: "Kim Broker <kim@brokers.example>", to: "ops@example.com", cc: "", subject: "Fixture recap", date: "2026-11-19T08:00:00Z", text: "Agreed at 40."
  });
  assert.deepEqual(await mail("draft", [SEDNA, { to: "kim@brokers.example, ana@brokers.example", cc: ["ops@example.com"], subject: "Re: Fixture recap", text: "Thanks" }]), { status: "done", result: { id: "d9" } });
  assert.deepEqual(asked, [
    ["run", "sedna", "sedna_messages.read", { id: "1001" }, ""],
    ["run", "sedna", "sedna_mail.save_draft", { to: "kim@brokers.example, ana@brokers.example", cc: "ops@example.com", subject: "Re: Fixture recap", text: "Thanks", team: "11" }, ""]
  ]);
});

test("a draft that names no one it's to is refused in words, and nothing is asked", async () => {
  const { mail, asked } = mailFor({});
  for (const to of [[], "", " , "]) {
    await assert.rejects(mail("draft", [GMAIL, { to, subject: "Hi", text: "Hi" }]), { message: "a draft names who it's to: { to: [addresses], subject, text }" });
  }
  assert.deepEqual(asked, []);
});

test("one of Gmail's system labels but the inbox is no mailbox", async () => {
  const { mail } = mailFor({
    "gmail mail_account.labels": { mailboxes: [{ account: "pat@example.com", labels: [
      { id: "INBOX", name: "INBOX", system: true },
      { id: "SENT", name: "SENT", system: true },
      { id: "Label_1", name: "Quotes" }
    ] }] },
    "outlook mail_account.labels": { mailboxes: [] },
    "email mail_account.labels": { mailboxes: [] },
    "sedna sedna_lists.teams": { result: [] }
  });
  assert.deepEqual(await mail("mailboxes", []), {
    mailboxes: [GMAIL, { provider: "Gmail", account: "pat@example.com", id: "Label_1", name: "Quotes" }],
    problems: []
  });
});

test("a provider that can't answer is a problem saying why, never a failed run", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { mail } = mailFor({
    "gmail mail_account.labels": { error: "Gmail isn't connected for pat@example.com." },
    "outlook mail_account.labels": Object.assign(new Error("this app may not use outlook"), { code: "apps_connected_not_allowed" }),
    "email mail_account.labels": new Error("The mail server didn't answer."),
    "sedna sedna_lists.teams": { result: [{ id: 11, name: "Chartering" }] }
  });
  assert.deepEqual(await mail("mailboxes", []), {
    mailboxes: [SEDNA],
    problems: [
      { provider: "Gmail", problem: "Gmail isn't connected for pat@example.com.", notAllowed: false },
      { provider: "Outlook", problem: "this app may not use outlook", notAllowed: true },
      // Not a refusal in words (D-140, amended 2026-12-23): its error stays in the server's log, never on a record.
      { provider: "Email", problem: "the server couldn't do this just now, so try again later", notAllowed: false }
    ]
  });
});

test("what arrived says when the provider no longer knows the position it was asked from", async () => {
  const { mail } = mailFor({ "gmail mail_account.arrived": { messages: [], position: "900", more: false, expired: true } });
  assert.deepEqual(await mail("arrived", [GMAIL, "500"]), { messages: [], position: "900", more: false, expired: true });
});

test("a mail call the interface doesn't have is refused by its name", async () => {
  const { mail, asked } = mailFor({});
  await assert.rejects(mail("send", [GMAIL, { to: ["kim@example.com"] }]), { message: "mail.send isn't available here" });
  assert.deepEqual(asked, []);
});
