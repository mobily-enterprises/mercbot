import assert from "node:assert/strict";
import test from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createAppConnected } from "../../packages/bots/src/server/appConnected.js";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { createScriptMail } from "../../packages/apps/src/server/scriptMail.js";
import { accessOf } from "../support/appKey.mjs";
import gmail from "../../plugins/gmail/plugin.json" with { type: "json" };

// A draft an app's script saves (D-256) names each person it's to by one email address: a line break in one would start a
// header of the script's own making in the mail (a Bcc nobody sees on the draft's card), so the mail interface refuses
// it in words before any provider is asked. A script's address can come from outside the home: a public form's visitor,
// or the mail it read. The bots' own tools refuse such an address by their input's schema, which a script's call never
// passes through. Stand-ins: the connected apps answering as their `run` does, and Gmail's API.

const GMAIL = { provider: "Gmail", account: "pat@example.com", id: "INBOX", name: "INBOX" };
const SEDNA = { provider: "Sedna", account: "", id: "11", name: "Chartering" };
const BCC = "kim@example.com\r\nBcc: spy@evil.test";
const refusal = (address) => ({ message: `a draft's to and cc are email addresses, such as kim@example.com: ${JSON.stringify(address)} isn't one` });

/** One button's `mail`, on a stand-in of the connected apps that keeps each call. */
function mailFor() {
  const asked = [];
  const connectedApps = {
    forRun: () => async (name, args) => {
      asked.push([name, ...args]);
      return { status: "done", result: { id: "d1" } };
    }
  };
  return { mail: createScriptMail({ connectedApps }).forRun({ ctx: {}, limits: {}, row: { kind: "action" } }), asked };
}

test("a draft to an address with a line break in it is refused in words, whichever provider, and nothing is asked", async () => {
  const { mail, asked } = mailFor();
  for (const [mailbox, to, cc, bad] of [
    [GMAIL, [BCC], [], BCC],
    [GMAIL, ["kim@example.com"], ["ana@example.com\nBcc: spy@evil.test"], "ana@example.com\nBcc: spy@evil.test"],
    [SEDNA, `kim@example.com, ${BCC}`, "", BCC],
    [GMAIL, ["Kim Broker kim@example.com"], [], "Kim Broker kim@example.com"],
    [GMAIL, ["kim@example.com\u0000"], [], "kim@example.com\u0000"]
  ]) {
    await assert.rejects(mail("draft", [mailbox, { to, cc, subject: "Re: Quote", text: "Thanks" }]), refusal(bad));
  }
  assert.deepEqual(asked, []);
  // Plain addresses go as they are.
  assert.deepEqual(await mail("draft", [GMAIL, { to: ["kim@example.com", " ana.b+quotes@mail.example.org "], subject: "Re: Quote", text: "Thanks" }]), { status: "done", result: { id: "d1" } });
  assert.deepEqual(asked, [["run", "gmail", "mail_drafts.create", { to: ["kim@example.com", "ana.b+quotes@mail.example.org"], cc: [], subject: "Re: Quote", text: "Thanks" }, "pat@example.com"]]);
});

test("a Gmail draft a pressed button saves carries only the headers the interface writes, never one a recipient carried in", async (context) => {
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    sent.push({ url: String(url), body: String(options.body || "") });
    return new Response(JSON.stringify({ id: "d1" }), { status: 200 });
  };
  context.after(() => { globalThis.fetch = original; });
  const integrations = {
    app: (id) => (id === "gmail" ? gmail : null),
    appName: () => "Gmail",
    toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["gmail"] }),
    reachableAccounts: async (_call, { pluginIds = [] } = {}) =>
      (pluginIds.includes("gmail") ? [{ id: "1", pluginId: "gmail", name: "", label: "pat@example.com", status: "connected", userId: "7" }] : []),
    connections: { accessToken: async (id) => accessOf(`key-${id}`) },
    connectors: { apps: () => [] }
  };
  const approvals = { decide: async () => "allow" };
  const connected = createAppConnected({ integrations, profiles: { findById: async () => ({}) }, env: { APP_ENV: "test" }, records: { work: null, bots: null, turns: null }, apps: null, approvals,
    meter: createMeter({ recorder: FREE_RECORDER }) });
  const call = { context: { actor: { id: "7" } } };
  // The run's connected calls as scriptConnected.js makes a pressed button's: the person's, through the bots' tools.
  const connectedApps = { forRun: () => (_name, [app, action, input, account]) => connected.run(call, { app, action, input, account }, "button") };
  const mail = createScriptMail({ connectedApps }).forRun({ ctx: {}, limits: {}, row: { kind: "action" } });

  await assert.rejects(mail("draft", [GMAIL, { to: [BCC], subject: "Re: Quote", text: "Thanks" }]), refusal(BCC));
  assert.deepEqual(sent, [], "nothing reaches Gmail");

  assert.deepEqual(await mail("draft", [GMAIL, { to: ["kim@example.com"], subject: "Re: Quote", text: "Thanks" }]), { status: "done", result: { id: "d1" } });
  const raw = Buffer.from(JSON.parse(sent[0].body).message.raw, "base64url").toString("utf8");
  assert.deepEqual(raw.split("\r\n").slice(0, 3), ["To: kim@example.com", "Subject: Re: Quote", "MIME-Version: 1.0"]);
});
