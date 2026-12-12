import knexLib from "knex";
import { loadEnvFile } from "../../server/lib/envFile.js";
import { FILE_MOVES, SERVER_TIME, holdTestPreviewTime, holdTestPreviewTimers } from "./testPreviewClock.mjs";

// A Test Preview: one worker's app server in a browser run, the `server` JSKIT's launcher starts for each worker
// (playwright.config.mjs's browserTestConfig(), a local run's and the Stack's `test-app` target's, `jskit
// browser-test-server {host} {port} {workers}`), on HOST and PORT, with APP_ENV=test, JSKIT's test network guard and the
// environment the browser suite's prepare module gave it (tests/support/browserTestServers.mjs): its own copy of the
// browser test database, with the fixtures made, its own data folder holding the Test Preview's key, its stand-ins and
// every credential emptied. JSKIT builds the production frontend it serves. What only this process can do is here:
// refusing to start unless it is really connected to that copy, holding the timers of the files' moves on a clock the
// specs move, and holding still, while a spec says so, the time a few files read.
// No credential of the run's or of .env reaches it, whatever its name: the prepare module set each empty
// (testPreviewEnv), and .env, loaded now, fills no variable that is set, even to "". The only ones it holds are its
// stand-ins' (the Google app the Drive stand-in knows).
loadEnvFile();

const database = String(process.env.DB_NAME || "").trim();
if (!database || database !== process.env.TEST_DB_NAME || database !== process.env.BROWSER_TEST_DB_NAME) {
  console.error("A Test Preview starts only on its own copy of the browser test database: DB_NAME, TEST_DB_NAME and " +
    "BROWSER_TEST_DB_NAME name it, as the browser suite's prepare module sets them (tests/support/browserTestServers.mjs).");
  process.exit(1);
}
const connection = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 5432, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database };
const knex = knexLib({ client: "pg", connection });
const { name } = (await knex.raw("select current_database() as name")).rows[0];
await knex.destroy();
if (name !== database) {
  console.error(`Connected to "${name}", not the Test Preview's database. Stopping.`);
  process.exit(1);
}

// A move of a home's files pauses for saves on their way through other servers' mounts (fileMoves.js, SETTLE_MS): here
// on a clock the browser tests move (testPreviewClock.mjs), so drive-storage.spec.ts passes it rather than waiting.
await holdTestPreviewTimers(FILE_MOVES, connection);
// The time a computer's start has run and a home's apps' today, held at a moment a spec sets (setTestPreviewTime), so
// computer-start.spec.ts and calendar-app.spec.ts check the exact time and day.
await holdTestPreviewTime(SERVER_TIME, connection);
await import("../../bin/server.js");
// bin/server.js has said why the app didn't start; the clocks' connections would keep this alive.
if (process.exitCode) process.exit();
