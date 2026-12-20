import assert from "node:assert/strict";
import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { __testables as manager } from "../../packages/computer/src/server/computerManager.js";
import { __testables as sandbox } from "../../packages/computer/src/server/desktopSandbox.js";
import { __testables as computers, createComputers, PLACE_HERE } from "../../packages/computer/src/server/computers.js";
import { BASICS, useProcessEnv } from "../support/programEnv.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// D-310: the bot's browser is an ordinary person's browser, browsing for its own home. It runs in the home's time zone
// and says its language as a person's Chrome does, and its command line carries no testing switch a page could notice
// (Chrome's own sandbox stays off: gVisor is the sandbox).

const ARGS = { debugPort: 9222, profile: "/profile", display: 7 };

test("the bot's Chrome asks sites for English as a person's does: en-US, then en", () => {
  const args = manager.chromeArgs(ARGS);
  assert.deepEqual(args.filter((arg) => /^--(lang|accept-lang)=/u.test(arg)), ["--accept-lang=en-US,en"]);
});

test("the bot's Chrome starts without WebMCP, whose API every page could see, which nothing of Mercbot's uses", () => {
  assert.deepEqual(manager.chromeArgs(ARGS).filter((arg) => /WebMCP/u.test(arg)), []);
});

test("the testing switch is given once, by the sandbox's launch line, not again on Chrome's command line", () => {
  assert.deepEqual(manager.chromeArgs(ARGS).filter((arg) => arg === "--test-type"), []);
});

test("the switches Stagehand's extension needs to reach the browser stay", () => {
  const args = manager.chromeArgs(ARGS);
  assert.deepEqual(args.filter((arg) => ["--enable-unsafe-extension-debugging", "--remote-allow-origins=*"].includes(arg)),
    ["--enable-unsafe-extension-debugging", "--remote-allow-origins=*"]);
});

test("the dock's Browser opens its new window without a second testing switch", () => {
  assert.deepEqual(manager.newWindowArgs("/chrome", { profile: "/profile", display: 7 }),
    ["/chrome", "--user-data-dir=/profile", "--display=:7", "--no-first-run", "--new-window"]);
});

test("the desktop's programs run in the home's time zone", () => {
  const env = sandbox.desktopEnv({ home: "/files/chat", display: 7, chat: true, timeZone: "Australia/Perth" });
  assert.deepEqual(env.filter((entry) => entry.startsWith("TZ=")), ["TZ=Australia/Perth"]);
});

test("a home with no time zone, or one that isn't a time zone, has its desktop on UTC", () => {
  for (const timeZone of [undefined, "", "Mars/Olympus"]) {
    const env = sandbox.desktopEnv({ home: "/tmp", display: 7, chat: false, timeZone });
    assert.deepEqual(env.filter((entry) => entry.startsWith("TZ=")), ["TZ=UTC"], String(timeZone));
  }
});

test("the browser's launch line in the sandbox keeps Chrome's sandbox off and has no obsolete infobar switch", () => {
  assert.deepEqual(sandbox.CHROME_LAUNCH, [
    "--no-sandbox", "--test-type", "--hide-crash-restore-bubble", "--disable-dev-shm-usage",
    "--proxy-server=http://127.0.0.1:3128", "--load-extension=/opt/stagehand-extension"
  ]);
});

test("a computer's desktop takes its home's time zone, read in that home as the computer feature", async () => {
  const asked = [];
  const homeZone = { zoneOf: async (options) => (asked.push(options.context), "Australia/Perth") };
  const systemContext = (reason) => ({ forWorkspace: (homeId) => ({ reason, homeId }) });
  assert.equal(await computers.homeTimeZone(homeZone, systemContext)(42), "Australia/Perth");
  assert.deepEqual(asked, [{ reason: "start a bot's computer in its home's time zone", homeId: "42" }]);
});

test("a computer with no home, or whose home's time zone can't be read, starts on UTC", async () => {
  const systemContext = () => ({ forWorkspace: (homeId) => ({ homeId }) });
  const failing = { zoneOf: async () => Promise.reject(new Error("the database is away")) };
  assert.deepEqual(await Promise.all([
    computers.homeTimeZone({ zoneOf: async () => "Europe/Rome" }, systemContext)(null),
    computers.homeTimeZone(null, systemContext)(42),
    computers.homeTimeZone(failing, systemContext)(42)
  ]), ["UTC", "UTC", "UTC"]);
});

// The person, 18 Dec: a computer showed the server's time, not its home's. What a computer starts with is its own home's
// zone, read for the home its chat is in, both in the desktop sandbox (TZ, which Chrome's pages read) and for the bars
// outside it. gVisor's runsc is a stand-in that does nothing, and the computers' own desktops are stand-ins.
test("a computer starts its desktop in its own home's time zone, read for the home its chat is in", async (context) => {
  const dir = await tempFolder(context, "mb-home-zone-");
  const scratch = path.join(dir, "tmp");
  const toolbox = path.join(dir, "toolbox");
  const runsc = path.join(dir, "runsc");
  await Promise.all([mkdir(scratch), mkdir(path.join(dir, "profile")), mkdir(path.join(toolbox, "opt", "chrome"), { recursive: true })]);
  await writeFile(path.join(toolbox, "opt", "chrome", "chrome"), "");
  await writeFile(runsc, "#!/bin/sh\nexit 0\n");
  await chmod(runsc, 0o755);
  const env = { ...BASICS, TMPDIR: scratch, MERCBOT_RUNSC: runsc, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_TOOLBOX_DIR: toolbox };
  useProcessEnv(context, env);
  const asked = [];
  let given = null;
  createComputers({
    resources: {},
    systemContext: (reason) => ({ forWorkspace: (homeId) => ({ reason, homeId }) }),
    directory: { computerOf: async (computerId) => ({ workspaceId: "42", chatId: computerId, chatKind: "public" }) },
    chats: {},
    messages: {},
    env,
    notices: {},
    files: { store: { placeFor: () => null } },
    meter: {},
    placement: PLACE_HERE,
    homeZone: { zoneOf: async (options) => (asked.push(options.context.homeId), "Australia/Perth") },
    createManager: (options) => {
      given = options;
      return {};
    },
    sealed: sealedValuesFor(env)
  });
  context.after(() => given.apps.closed("5"));
  const started = await given.browser("5", { display: 98, profile: path.join(dir, "profile") });
  const [made] = (await readdir(scratch)).filter((name) => name.startsWith(`mbd-${process.pid}-`));
  const spec = JSON.parse(await readFile(path.join(scratch, made, "config.json"), "utf8"));
  assert.deepEqual([asked, spec.process.env.filter((entry) => entry.startsWith("TZ=")), started.timeZone],
    [["42"], ["TZ=Australia/Perth"], "Australia/Perth"]);
});
