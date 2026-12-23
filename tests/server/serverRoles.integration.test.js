import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after, before } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createServer, createServerWith, startServer } from "../../server.js";
import { startFakeDrive } from "../support/fakeDrive.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { insertRows } from "./characterization/seed.mjs";
import { testBot, testHome } from "../support/homes.mjs";

// A server's role (D-131). A web server serves the pages and the API, and claims the work every web server shares, each
// piece once across them: due routines, Apps' jobs, bots' requests, goals and replies to carry on (those claims are
// characterization/queueClaims.integration.test.js's). A computers server runs only bots' computers for the other servers and
// claims none of that work. These boot the real server, which reads its database as it starts, so the file runs on its
// own copy of TEST_DB_NAME (npm test, `jskit test --databases`). No AI is set up, as on a computers server given none: bots'
// work a server claims there is answered "its AI isn't set up" in place of being done. No web server here listens: its
// loops' JSKIT drains (agent-runtime's runs, goals and summaries) each leave a 20 s timer as it closes, which would keep
// the file alive past its bound.
const settings = {
  AUTH_LOCAL_SESSION_SECRET: "server-roles-test-only-session-secret",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
};
const runtimeEnv = Object.freeze(testServerEnv(settings));

let knex;
let userId;
let homeId;
let bot;

before(async () => {
  knex = await connectTestDatabase();
  userId = String((await knex("users").orderBy("id").first("id")).id);
  homeId = String(await testHome(knex, userId));
  bot = await testBot(knex, userId, { name: "Roles" });
});

after(async () => {
  // Its chat goes with it, and its routines and jobs with its seat (each on delete cascade).
  if (knex && bot) await knex("bots").where({ id: bot.id }).del();
  await knex?.destroy();
});

/** A routine due ten days ago, so a runner claims it before any other, and a queued Apps job for the same bot. */
async function queuedWork(context) {
  const [routine] = await insertRows(knex, "bot_routines", {
    chat_bot_id: bot.chat_bot_id,
    made_by: userId,
    name: "Morning summary",
    schedule: "Every day at 9:00",
    cron: "0 9 * * *",
    timezone: "UTC",
    enabled: true,
    next_run_at: knex.raw("now() - interval '10 days'")
  }, homeId);
  const [job] = await insertRows(knex, "app_jobs", {
    kind: "handoff",
    bot_id: bot.id,
    chat_bot_id: bot.chat_bot_id,
    user_id: userId,
    title: "Hand-off",
    prompt: "Carry on",
    status: "queued"
  }, homeId);
  context.after(async () => {
    await knex("app_jobs").where({ id: job.id }).del();
    await knex("bot_routines").where({ id: routine.id }).del();
  });
  return { routine: String(routine.id), job: String(job.id) };
}

/** Whether each was claimed: a routine's next run moves on from ten days ago as it is claimed, and a job leaves "queued". */
async function claimed({ routine, job }) {
  const [routineRow, jobRow] = await Promise.all([
    knex("bot_routines").where({ id: routine }).first(knex.raw("coalesce(next_run_at > now() - interval '1 day', true) as moved")),
    knex("app_jobs").where({ id: job }).first("status")
  ]);
  return { routine: routineRow.moved, job: jobRow.status !== "queued" };
}

/**
 * A server of `role` whose `listened` answers, once every hook its features run as it starts listening has run (the
 * bots' among them, whose loops claim this work), its bot loops' first looks (botLoops.js looked): a promise that
 * settles once the routine and Apps job runners have each looked once, or null where the loops never started.
 */
async function serverWithLoops(role) {
  let heard;
  const listened = new Promise((resolve) => { heard = resolve; });
  // Set up after the bots' feature (it requires its loops), so its hook runs after the bots' own.
  const LoopsProbe = defineProvider({
    id: "test.server-roles.loops",
    requires: { botLoops: "mercbot.bot-loops", fastify: "runtime.fastify" },
    provides: { probe: "test.server-roles.loops" },
    setup: ({ botLoops, fastify }) => {
      fastify.addHook("onListen", () => heard(botLoops.looked()));
      return { probe: {} };
    }
  });
  const app = await createServerWith({ runtimeEnv, providers: [LoopsProbe], gate: false, role });
  return { app, listened };
}

test("a computers server claims no due routine or queued Apps job", async (context) => {
  const work = await queuedWork(context);
  const { app: computers, listened } = await serverWithLoops("computers");
  await computers.listen({ host: "127.0.0.1", port: 0 });
  try {
    // A web server's loops claim both at their first look, which they take as it starts listening (routineRunner.js,
    // appJobRunner.js): had this server started them, that look is waited for before the claims are read.
    const looks = await listened;
    await looks;
    assert.deepEqual({ started: looks !== null, ...await claimed(work) }, { started: false, routine: false, job: false },
      "the computers server started the bots' loops, or claimed bots' work");
  } finally {
    await computers.close();
  }
});

test("a computers server answers its health and the work other servers pass it, and nothing else", async () => {
  const computers = await createServer({ runtimeEnv, gate: false, role: "computers" });
  try {
    assert.equal((await computers.inject({ method: "GET", url: "/api/health" })).statusCode, 200);
    assert.equal((await computers.inject({ method: "HEAD", url: "/api/health" })).statusCode, 200);
    // Passed work reaches the computer feature, which refuses a call without the servers' secret.
    const passed = await computers.inject({ method: "POST", url: "/api/internal/computer", payload: { operation: "wake", computerId: "1" } });
    assert.equal(passed.statusCode, 403, passed.body);
    // Its own rclone's call for a Google Drive home's keys reaches the files feature, which refuses a key it never made.
    const drive = await computers.inject({
      method: "POST",
      url: "/api/files/drive-token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "grant_type=refresh_token&refresh_token=none"
    });
    assert.equal(drive.statusCode, 400, drive.body);
    for (const [method, url] of [
      ["GET", "/api/session"],
      ["POST", "/api/login"],
      ["GET", "/api/w/any-home/bots"],
      ["GET", "/"],
      ["GET", "/w/any-home"],
      ["GET", "/assets/app.js"]
    ]) {
      assert.equal((await computers.inject({ method, url })).statusCode, 404, `${method} ${url}`);
    }
  } finally {
    await computers.close();
  }
  const web = await createServer({ runtimeEnv, gate: false, role: "web" });
  try {
    assert.equal((await web.inject({ method: "GET", url: "/api/session" })).statusCode, 200);
  } finally {
    await web.close();
  }
});

/** A computers server on `env`, with the files feature its own rclone's key requests reach (filesRuntime.js's storage). */
async function computersWithFiles(env) {
  const reached = {};
  const FilesProbe = defineProvider({
    id: "test.server-roles.files",
    requires: { files: "mercbot.files" },
    provides: { probe: "test.server-roles.files" },
    setup: ({ files }) => ({ probe: Object.assign(reached, { files }) })
  });
  const app = await createServerWith({ runtimeEnv: env, providers: [FilesProbe], gate: false, role: "computers" });
  return { app, storage: reached.files.storage };
}

// A home's files kept in Google Drive are mounted on the server that runs its computer, whose rclone asks that server for
// the Drive's key (D-80, the drive-token route): a computers server renews it there, with this copy's Google app. The
// stand-in Google (fakeDrive.mjs) takes only the client it knows, as Google does.
test("a computers server renews a Google Drive home's key with this copy's Google app, and can't without it", async (context) => {
  const drive = await startFakeDrive({ proxy: false });
  const vault = randomBytes(32);
  const issued = drive.issue();
  const [account] = await knex("plugin_accounts").insert({
    user_id: userId,
    workspace_id: homeId,
    plugin_id: "google-drive",
    name: "drive-server-roles",
    label: "Roles Drive",
    status: "connected",
    connected_at: new Date(),
    tokens: seal({ access: issued.access, refresh: issued.refresh, expiresAt: Date.now() - 1000, scope: "https://www.googleapis.com/auth/drive" }, vault)
  }).returning("id");
  const folder = drive.add({ name: "Mercbot", mimeType: "application/vnd.google-apps.folder", parents: ["root"] });
  const mounted = { accountId: String(account.id), userId, label: "Roles Drive", folderId: folder.id, folderName: "Mercbot" };
  await knex("file_storage").insert({ workspace_id: homeId, kind: "drive", settings: seal(mounted, vault) });
  context.after(async () => {
    await knex("file_storage").where({ workspace_id: homeId }).del();
    await knex("plugin_accounts").where({ id: account.id }).del();
    await drive.close();
  });
  // The renewed key's look at the Drive, which the server keeps as it lands (file_storage.drive_look): a trigger of this
  // file's own database copy tells of it, dropped after; one that fails says so in the server's log, which ends the wait.
  await knex.raw(`create or replace function test_drive_looked() returns trigger language plpgsql as $$
    begin perform pg_notify('test_drive_looked', new.workspace_id::text); return new; end $$`);
  await knex.raw("create trigger test_drive_looked after update of drive_look on file_storage for each row when (new.drive_look is not null) execute function test_drive_looked()");
  const listening = await knex.client.acquireConnection();
  let looked;
  const lookKept = new Promise((resolve) => { looked = resolve; });
  listening.on("notification", ({ channel, payload }) => channel === "test_drive_looked" && payload === homeId && looked());
  await listening.query("listen test_drive_looked");
  context.after(async () => {
    await listening.query("unlisten test_drive_looked");
    await knex.client.releaseConnection(listening);
    await knex.raw("drop trigger if exists test_drive_looked on file_storage");
    await knex.raw("drop function if exists test_drive_looked()");
  });
  let lookFailed;
  const lookRefused = new Promise((_resolve, reject) => { lookFailed = reject; });
  lookRefused.catch(() => {});
  const warn = console.warn;
  context.mock.method(console, "warn", (...args) => {
    if (String(args[0]).startsWith("Looking at a home's Google Drive after renewing its key failed")) lookFailed(new Error(args.join(" ")));
    else warn(...args);
  });
  const withoutGoogle = Object.fromEntries(Object.entries(runtimeEnv).filter(([name]) => !/^GOOGLE_(TEST_)?CLIENT_/u.test(name)));
  const given = { ...withoutGoogle, MERCBOT_VAULT_KEY: vault.toString("base64"), MERCBOT_TEST_GOOGLE_DRIVE_URL: drive.url };
  /** What a mount's key request gets from a computers server on `env`: the key, or the refusal's code. */
  async function renewal(env) {
    const { app, storage } = await computersWithFiles(env);
    try {
      const key = await storage.driveKey(homeId, mounted).catch((error) => ({ code: error.code }));
      // Renewed, it looks at the Drive once and keeps what it saw: waited for, so nothing is left running at close.
      if (key.renewed) await Promise.race([lookKept, lookRefused]);
      return key;
    } finally {
      await app.close();
    }
  }
  // Without the Google app there is no client to ask with, so nothing is renewed; with one Google doesn't know, Google
  // refuses it (invalid_client). Either way the account stays signed in, to be renewed once the app is right.
  assert.deepEqual(await renewal(given), { code: "integrations_renewal_failed" }, "renewed without the Google app");
  assert.deepEqual(
    await renewal({ ...given, GOOGLE_CLIENT_ID: drive.client.id, GOOGLE_CLIENT_SECRET: "not-its-secret" }),
    { code: "integrations_renewal_failed" },
    "renewed with a client Google doesn't know"
  );
  assert.deepEqual([drive.state.refreshes, (await knex("plugin_accounts").where({ id: account.id }).first("status")).status], [0, "connected"]);
  // With this copy's Google app the key is renewed there, once.
  const key = await renewal({ ...given, GOOGLE_CLIENT_ID: drive.client.id, GOOGLE_CLIENT_SECRET: drive.client.secret });
  assert.deepEqual([key.renewed, key.accessToken === issued.access, drive.state.refreshes], [true, false, 1]);
  const { drive_look: look } = await knex("file_storage").where({ workspace_id: homeId }).first("drive_look");
  assert.equal(look.folderId, folder.id, "and what it saw of the Drive is kept, about the folder in use");
});

test("a server doesn't start without its role, or with one there isn't, and says which to give", async () => {
  const saved = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  // Port 0, as startServer takes it, for a free one: PORT=0 isn't a port, and the environment's would stop the start
  // before its role is read, so the environment's is left blank (3001).
  Object.assign(process.env, settings, { PORT: "" });
  try {
    for (const [role, given] of [[undefined, "none was given"], ["", "none was given"], ["worker", "\"worker\" isn't one"]]) {
      const outcome = await startServer({ host: "127.0.0.1", port: 0, gate: false, ...(role === undefined ? {} : { role }) }).then(
        async (app) => {
          await app.close();
          return "started";
        },
        (error) => error.message
      );
      assert.equal(outcome, "A Mercbot server needs its role: \"web\" (pages, the API and the bots' work) or \"computers\" (only bots' computers, " +
        `for the other servers), and ${given}. Its start gives it: serve({ role: "web" }).`, `role ${JSON.stringify(role)}`);
    }
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
