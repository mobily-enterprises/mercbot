import { describe, expect, it, vi } from "vitest";
import { whenText } from "../../src/components/apps/appRuntime.js";
import { wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// The audit trail's lines (AppsActivity.vue, D-35): who did what, in a sentence of its own for each kind of change, and
// where it was done, then when. Each change is drawn as the only one on the list, and its whole line read. The routes
// are stand-ins answering that one change.
const api = vi.hoisted(() => ({ event: null }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { name: "SelectField", render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { activity: async () => ({ events: [api.event] }) }
}));
const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");

const AT = "2026-12-10T09:00:00.000Z";
const PANTRY = { id: "a1", name: "Pantry" };

/** The change's two lines: who did what, and where and when. */
async function lines(fields) {
  api.event = { id: "1", action: "schema", actor: { type: "person", name: "Ann" }, at: AT, ...fields };
  const { html } = await renderedWithPresses(AppsActivity, { compact: true }, { drive: async (setup) => {
    setup.apps = [PANTRY];
    await setup.load();
  } });
  return [...wordsIn(html, /class="activity-event__what"/u), ...wordsIn(html, /^<div class="text-on-surface-variant">/u)];
}
const said = async (changes) => (await lines({ changes }))[0];
const where = async (via) => (await lines({ changes: { builder: { name: "Ada" } }, via }))[1];

describe("the audit trail's sentence", () => {
  it.each([
    ["a field renamed", { renamedField: { from: { label: "Due" }, to: { label: "Due date" } } }, "Ann renamed Due to Due date"],
    ["a field renamed to a key with no label", { renamedField: { from: { label: "Due" }, to: { key: "due_on" } } }, "Ann renamed Due to due_on"],
    ["a field removed", { removedField: { label: "Notes" } }, "Ann removed the field Notes"],
    ["an app created", { createdApp: { name: "Pantry" } }, "Ann created the app Pantry"],
    ["a version published, with what changed", { publishedVersion: { number: 3, summary: "Adds totals" } }, "Ann published version 3: Adds totals"],
    ["a version published with nothing said", { publishedVersion: { number: 3 } }, "Ann published version 3"],
    ["a Builder chosen", { builder: { name: "Ada" } }, "Ann made Ada the Builder"],
    ["an app given its bot", { appBot: { app: "Pantry", bot: "Chef" } }, "Ann gave Pantry its bot: Pantry now comes with Chef"],
    ["an app removed", { removedApp: { name: "Pantry" } }, "Ann removed the app Pantry"],
    ["an app brought back under a new name", { broughtBackApp: { name: "Pantry", was: "Larder" } }, "Ann brought back the app Pantry (it was Larder)"],
    ["an app brought back", { broughtBackApp: { name: "Pantry" } }, "Ann brought back the app Pantry"],
    ["a view retired", { retiredView: { name: "Everyone" } }, "Ann retired the view Everyone"],
    ["a view brought back under a new name", { broughtBackView: { name: "Everyone", was: "All" } }, "Ann brought back the view Everyone (it was All)"],
    ["what an app sends switched on", { sending: { name: "Pantry", notify: true, email: true } }, "Ann set what Pantry sends by itself: notices and email"],
    ["what an app sends switched off", { sending: { name: "Pantry", notify: false, email: false } }, "Ann set what Pantry sends by itself: nothing"],
    ["an email sent", { sent: { kind: "email", subject: "Your order", app: "Pantry" } }, "Ann sent the email \"Your order\" from Pantry"],
    ["an email logged in a copy that sends none", { sent: { kind: "email", subject: "Your order", app: "Pantry", logged: true } }, "Ann logged (not sent, in this copy) the email \"Your order\" from Pantry"],
    ["one person notified", { sent: { kind: "notice", to: 1, app: "Pantry" } }, "Ann notified 1 person from Pantry"],
    ["several people notified", { sent: { kind: "notice", to: 3, app: "Pantry" } }, "Ann notified 3 people from Pantry"],
    ["an app made public", { publicApp: { name: "Pantry", on: true } }, "Ann made Pantry public"],
    ["an app made internal", { publicApp: { name: "Pantry", on: false } }, "Ann made Pantry internal again"],
    ["an account taken away with the person who left", { departedAccount: { app: "Gmail", account: "ann@example.com", person: "Ben" } }, "Ann removed Gmail ann@example.com, which Ben connected, as they're no longer in the home"],
    ["an app's connection taken away with the person who left", { departedAccount: { app: "Gmail", person: "Ben" } }, "Ann removed Gmail, which Ben connected, as they're no longer in the home"],
    ["a copy unlinked", { unlinkedCopy: { name: "Casa", hub: "mercbot.example" } }, "Ann unlinked this copy of Mercbot (“Casa”) from mercbot.example"]
  ])("for %s", async (_kind, changes, sentence) => {
    expect(await said(changes)).toBe(sentence);
  });
});

// A script's change is its person's, through its app, as the server names them on its via (auditReads.js namedVias).
describe("who the audit trail says made a script's change", () => {
  const SCRIPT = { type: "script", id: "s1", name: "addItem" };
  const added = async (via) => (await lines({ action: "create", tableId: "t1", recordId: "4", changes: {}, actor: SCRIPT, via }))[0];

  it("is the person it ran for, through its app", async () => {
    expect(await added({ kind: "script", appId: "a1", person: "7", personName: "Pat", appName: "Shopping" })).toBe("Pat added #4 (through Shopping)");
  });

  it("is its app's job when it ran for no one", async () => {
    expect(await added({ kind: "script", appId: "a1", appName: "Shopping" })).toBe("Shopping's job added #4");
  });

  it("says an app, mid-sentence or first, when its app is gone", async () => {
    expect([
      await added({ kind: "script", appId: "a1", person: "7", personName: "Pat", appName: null }),
      await added({ kind: "script", appId: "a1", appName: null })
    ]).toEqual(["Pat added #4 (through an app)", "An app's job added #4"]);
  });
});

describe("where the audit trail says a change was made", () => {
  it.each([
    ["an import of a file", { kind: "import", file: "list.csv" }, "Import of list.csv"],
    ["an import of a file with no name", { kind: "import" }, "Import of a file"],
    ["a chat", { kind: "chat" }, "Chat"],
    ["a watch", { kind: "watch" }, "A watch"],
    ["a task from a button", { kind: "task" }, "A task from a button"],
    ["an app's public form", { kind: "public", appId: "a1" }, "Pantry › public form"],
    ["the public form of an app not on the list", { kind: "public", appId: "a9" }, "An app › public form"],
    ["an app's screen", { kind: "screen", appId: "a1", screen: "list" }, "Pantry › list"],
    ["the tables", { kind: "schema" }, "Tables"],
    ["the settings", { kind: "settings" }, "Settings"]
  ])("in %s", async (_kind, via, place) => {
    expect(await where(via)).toBe(`${place} · ${whenText(AT)}`);
  });

  it("nowhere named, only when", async () => {
    expect(await where({})).toBe(whenText(AT));
  });
});
