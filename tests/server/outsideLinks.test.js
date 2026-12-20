import assert from "node:assert/strict";
import test from "node:test";
import { createAppEvents } from "../../packages/bots/src/server/appEvents.js";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// A link from outside (a calendar event's page, a drive file's, an app's) is kept in a chat's message only when it is a
// web address (http or https): one at any other (javascript:, data:) would run in the page that shows it when pressed.
// The timeline shows such a link's words with no link (MercbotTimeline.vue `webLink`); the server keeps the same rule
// where it writes the message (botActions.js `webLink`), so no other reader of the message (the phone app, a later
// client) gets one either. The words stay (security pass, 2026-12-06).

const RUNS = ["javascript:alert(document.cookie)", "data:text/html,<script>alert(1)</script>", "JavaScript:alert(1)", "vbscript:msgbox(1)", "not a link"];

/** Google's and Graph's APIs answering every request with `answer`. */
function fakeApis(context, answer) {
  routeFetch(context, { "https://www.googleapis.com/": [200, answer], "https://graph.microsoft.com/": [200, answer] });
}

/** An action's context with Pat's Google Calendar connected, as an approval card gives it. */
const actionContext = {
  integrations: {
    reachableAccounts: async () => [{ id: "4", pluginId: "google-calendar", name: "", label: "pat@example.com", status: "connected" }],
    connections: { accessToken: async () => accessOf("key") },
    app: () => null
  },
  reach: { userId: 7 },
  call: null,
  env: { APP_ENV: "test" }
};

test("a calendar event's link that isn't a web address is left off the chat's event line and its words, the event kept", async (context) => {
  for (const htmlLink of RUNS) {
    fakeApis(context, { id: "e1", summary: "Lunch", start: { dateTime: "2026-11-03T13:00:00Z", timeZone: "UTC" }, end: { dateTime: "2026-11-03T14:00:00Z" }, htmlLink });
    const line = await ACTIONS.add_calendar_event.run(actionContext, { title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC" });
    assert.deepEqual(line.body, {
      text: "Added \"Lunch\" to your calendar, which the home shares",
      detail: "Added \"Lunch\" to Google Calendar: pat@example.com. 2026-11-03T13:00:00Z to 2026-11-03T14:00:00Z (UTC); nobody invited."
    }, htmlLink);
    assert.equal(Object.hasOwn(line.result, "link"), false, `the bot isn't handed it either: ${htmlLink}`);
  }
  fakeApis(context, { id: "e1", summary: "Lunch", start: { dateTime: "2026-11-03T13:00:00Z", timeZone: "UTC" }, end: { dateTime: "2026-11-03T14:00:00Z" }, htmlLink: "https://calendar.google.com/e1" });
  const kept = await ACTIONS.add_calendar_event.run(actionContext, { title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC" });
  assert.deepEqual([kept.body.link, kept.body.linkText, kept.result.link], ["https://calendar.google.com/e1", "Open the event", "https://calendar.google.com/e1"], "a web address is kept");
});

test("an app's event whose link isn't a web address reaches the person with its words and no button", async () => {
  const appended = [];
  const records = {
    directory: { ensureMainBot: async () => ({ id: "3" }) },
    chats: { direct: async () => ({ id: "5" }) },
    messages: { append: async (chatId, messages) => appended.push(...messages.map((message) => message.body)) }
  };
  const systemContext = () => ({ forWorkspaceUser: () => ({}) });
  const events = createAppEvents({ records, systemContext, notices: { publishEach: async () => {} } });
  const account = { workspaceId: "1", userId: "7" };
  const app = { id: "vibe64", name: "Vibe64" };
  for (const link of RUNS) await events.deliver({ account, app, kind: "request", text: "Vibe64: Confirm", link, detail: "Vibe64 asked: …" });
  await events.deliver({ account, app, kind: "request", text: "Vibe64: Confirm", link: "https://acme.vibe64.example/requests/1", detail: "Vibe64 asked: …" });
  assert.deepEqual(appended, [
    ...RUNS.map(() => ({ text: "Vibe64: Confirm", detail: "Vibe64 asked: …" })),
    { text: "Vibe64: Confirm", detail: "Vibe64 asked: …", link: "https://acme.vibe64.example/requests/1", linkText: "Answer on Vibe64", app: "vibe64" }
  ]);
});

test("a drive file whose link isn't a web address is shown under the reply with its name and no link", async (context) => {
  const item = (id, webUrl) => ({ id, name: `${id}.docx`, webUrl, lastModifiedDateTime: `2026-11-0${id.length}T10:00:00Z` });
  fakeApis(context, { value: [item("a", RUNS[0]), item("bb", RUNS[1]), item("ccc", "https://onedrive.live.com/ccc")] });
  const integrations = {
    reachableAccounts: async () => [{ id: "1", pluginId: "onedrive", name: "", label: "pat@example.com", status: "connected" }],
    connections: { accessToken: async () => accessOf("k") }
  };
  const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } };
  const turn = buildTools(turnDoubles({ approvals: {}, computer: null, integrations, seat }));
  await turn.tools.listDriveFiles.execute({});
  const card = turn.after.find((message) => message.kind === "drive_files");
  assert.deepEqual(card.body.files.map((file) => [file.name, file.link]), [
    ["ccc.docx", "https://onedrive.live.com/ccc"],
    ["bb.docx", undefined],
    ["a.docx", undefined]
  ]);
  assert.ok(card.body.files.slice(1).every((file) => !Object.hasOwn(file, "link")));
});
