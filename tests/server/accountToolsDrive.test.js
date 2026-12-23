import assert from "node:assert/strict";
import { readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { buildAccountTools } from "../../packages/bots/src/server/accountTools.js";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import googleDrive from "../../plugins/google-drive/plugin.json" with { type: "json" };
import onedrive from "../../plugins/onedrive/plugin.json" with { type: "json" };
import { fileReads } from "../support/fileReads.mjs";

// The person's own drive for a bot (D-31, D-42), against stand-ins for Drive's and Graph's APIs: a new private document
// (a Google Doc from the text's headings, bullets and paragraphs, or a Word file the bot's office makes for OneDrive), a
// file moved to the bin, and the refusal to guess whose drive is the person's own.

const catalogue = [googleDrive, onedrive];
const own = "pat@example.com";

/** Integrations reaching `accounts`, each with its own paced key (appKey.mjs). */
const integrationsOf = (accounts) => ({
  app: (id) => catalogue.find((entry) => entry.id === id) || null,
  appName: (id) => catalogue.find((entry) => entry.id === id)?.name || id,
  reachableAccounts: async (_call, { pluginIds = [] } = {}) => accounts.filter((account) => pluginIds.includes(account.pluginId)),
  connections: { accessToken: async (id) => accessOf(`key-${id}`) },
  connectors: { apps: () => [] }
});

/** The apps' answers by `METHOD url-part`; every request is kept, and one nobody answers is refused, naming it. */
function standIn(context, routes) {
  return routeFetch(context, Object.fromEntries(Object.entries(routes).map(([pattern, body]) => [pattern, [200, body]])), {
    record: ({ url, method, body }) => ({ url, method, body }),
    otherwise: (_url, { method, url }) => {
      throw new Error(`No stand-in answers ${method} ${url}`);
    }
  });
}

/** One turn's account tools as the person (user 7, signed in as pat@example.com), with what the turn collects. */
function toolsFor(accounts, { files = null, office = null } = {}) {
  const integrations = integrationsOf(accounts);
  const call = { context: { actor: { id: "7" } } };
  const turn = { before: [], after: [], attempted: [] };
  const tools = buildAccountTools({
    profiles: { findById: async () => ({ email: own }) },
    turns: null,
    integrations,
    userId: "7",
    conversationId: "1",
    files,
    place: { homeId: "1", chatId: "1" },
    office,
    saved: new Set(),
    removed: [],
    connectedApps: accounts.map((account) => account.pluginId),
    appFor: () => ({ integrations, skip: [], call }),
    attempt: async () => ({ status: "done" }),
    attempted: turn.attempted,
    postLead: async () => {},
    inTime: (work) => work,
    untrusted: (text) => text,
    before: turn.before,
    after: turn.after,
    call
  });
  return { tools, turn };
}

const googleAccount = { id: "3", pluginId: "google-drive", name: "", label: own, status: "connected", userId: "7" };
const onedriveAccount = { id: "4", pluginId: "onedrive", name: "", label: own, status: "connected", userId: "7" };
/** The card a drive's app shows as, from its catalogue entry. */
const cardOf = (plugin) => ({ id: plugin.id, name: plugin.name, logo: plugin.logo, logoImage: plugin.logoImage, color: plugin.color, icon: plugin.icon });

test("create_drive_document sends Drive the text as HTML: headings, one list for the bullets, paragraphs, every special character escaped", async (context) => {
  const calls = standIn(context, {
    "POST /upload/drive/v3/files": { id: "D1", name: "Plan", mimeType: "application/vnd.google-apps.document", modifiedTime: "2026-11-20T10:00:00Z", webViewLink: "https://docs.example/D1" }
  });
  const { tools } = toolsFor([googleAccount]);
  const answer = await tools.createDriveDocument.execute({ title: " Plan ", content: "# Plan <v2>\n- a & b\n* \"c\"\n\nx" }, {});
  assert.deepEqual(answer, { made: "Plan", id: "D1", kind: "a Google Doc", place: "the top level of your Drive", account: "Google Drive: pat@example.com" });
  const [upload] = calls;
  const html = /text\/html; charset=UTF-8\r\n\r\n([\s\S]*)\r\n--mercbot/u.exec(upload.body)[1];
  assert.equal(html, "<html><body><h2>Plan &lt;v2&gt;</h2><ul><li>a &amp; b</li><li>&quot;c&quot;</li></ul><p>x</p></body></html>");
  assert.match(upload.body, /\{"name":"Plan","mimeType":"application\/vnd.google-apps.document"\}/u);
});

/** A OneDrive document titled Plan, made by the bot's office in a folder of the test's own: what was typed, sent and left. */
async function oneDriveDocument(context) {
  const folder = await tempFolder(context, "mercbot-onedrive-doc-");
  const typed = [];
  // The bot's office as the word app answers it: the typed text lands in the saved file, at the path it's given.
  const office = {
    call: async (app, action, input) => {
      typed.push([app, action, input]);
      if (action === "save_document") await writeFile(path.join(folder, path.basename(input.path)), typed.find(([, done]) => done === "type_text")[2].text);
      return { ok: true, text: "Done." };
    }
  };
  const real = (wanted) => path.join(folder, path.basename(wanted));
  const files = { store: { ...fileReads(async (_place, wanted) => ({ real: real(wanted) })), remove: (_place, wanted) => unlink(real(wanted)) } };
  const calls = standIn(context, {
    "POST /drive/root:/": { uploadUrl: "https://upload.example/session-1" },
    "PUT https://upload.example/session-1": { id: "O1", name: "Plan.docx", webUrl: "https://onedrive.example/O1", lastModifiedDateTime: "2026-11-20T10:00:00Z" }
  });
  const { tools } = toolsFor([onedriveAccount], { files, office });
  const answer = await tools.createDriveDocument.execute({ title: "Plan", content: "# Plan\n- a & b" }, {});
  return { answer, typed, calls, left: await readdir(folder) };
}

test("create_drive_document for OneDrive makes a Word file with the bot's office and saves it at the top level of the person's OneDrive", async (context) => {
  const { answer, typed, calls } = await oneDriveDocument(context);
  assert.deepEqual(answer, { made: "Plan.docx", id: "O1", kind: "a Word document", place: "the top level of your OneDrive", account: "OneDrive: pat@example.com" });
  const [, , [, , { path: draft }]] = typed;
  assert.match(draft, /^\/files\/chat\/Drive\/\.draft-[0-9a-f-]{36}\.docx$/u, "a hidden draft of its own, never a file of the chat's");
  assert.deepEqual(typed, [
    ["word", "new_document", {}],
    ["word", "type_text", { text: "# Plan\n- a & b" }],
    ["word", "save_document", { path: draft }]
  ]);
  assert.deepEqual(calls.map((entry) => `${entry.method} ${entry.url}`), [
    "POST https://graph.microsoft.com/v1.0/me/drive/root:/Plan.docx:/createUploadSession",
    "PUT https://upload.example/session-1"
  ], "named after the title, at the top level, not in a Mercbot folder");
  assert.equal(Buffer.from(calls[1].body).toString(), "# Plan\n- a & b", "the office's file itself");
});

test("create_drive_document for OneDrive leaves no copy of the document in the bot's files", async (context) => {
  const { left } = await oneDriveDocument(context);
  assert.deepEqual(left, []);
});

test("create_drive_document for OneDrive answers the word app's refusal and uploads nothing when its text wasn't typed", async (context) => {
  const asked = [];
  const office = {
    call: async (_app, action) => {
      asked.push(action);
      return action === "type_text" ? { ok: false, text: "The text couldn't be typed into the document." } : { ok: true, text: "Done." };
    }
  };
  const files = { store: { readBytes: async () => assert.fail("nothing is read"), remove: async () => {} } };
  const calls = standIn(context, {});
  const { tools } = toolsFor([onedriveAccount], { files, office });
  const answer = await tools.createDriveDocument.execute({ title: "Plan", content: "# Plan" }, {});
  assert.deepEqual(answer, { error: "The text couldn't be typed into the document." });
  assert.deepEqual([asked, calls], [["new_document", "type_text"], []], "never saved, and nothing sent to OneDrive");
});

test("bin_drive_file moves the file to the bin, notes it in the chat, and answers how long it can be restored", async (context) => {
  const calls = standIn(context, { "PATCH /drive/v3/files/F9": { id: "F9", name: "Old notes" } });
  const { tools, turn } = toolsFor([googleAccount]);
  const answer = await tools.binDriveFile.execute({ fileId: "F9" }, {});
  assert.deepEqual(answer, { status: "in the bin", name: "Old notes", restorableForDays: 30 });
  assert.deepEqual(turn.before, [{ kind: "event", role: "system", body: { text: "Moved to the bin: Old notes", app: cardOf(googleDrive) } }]);
  assert.deepEqual(calls.map((entry) => [entry.method, entry.url, entry.body]), [
    ["PATCH", "https://www.googleapis.com/drive/v3/files/F9?fields=id,name", JSON.stringify({ trashed: true })]
  ]);
});

test("with several drives connected and none the person's own, a drive tool asks instead of guessing, reaching no drive", async (context) => {
  const calls = standIn(context, {});
  const { tools } = toolsFor([
    { id: "5", pluginId: "google-drive", name: "", label: "sam@example.com", status: "connected", userId: "8" },
    { id: "6", pluginId: "google-drive", name: "", label: "kim@example.com", status: "connected", userId: "9" }
  ]);
  assert.deepEqual(await tools.listDriveFiles.execute({}, {}), {
    error: "None of the connected drives is clearly the person's own, so don't guess: list the drives you can reach with whose they are, and ask with ask_with_options."
  });
  assert.deepEqual(calls, []);
});
