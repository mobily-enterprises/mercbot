import assert from "node:assert/strict";
import test from "node:test";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";

// D-181 (30 Nov): a bot's computer comes back with the office apps it had open, each on the file it had open, after
// every sleep and Deploy (the person: one computer per bot, its tabs, cookies and apps as it left them). Putting a
// computer away keeps which apps its desktop had open (its sandbox lists them, openApps.js) with its saved browser, and
// a wake opens each again, in the order they were opened. These run through the manager with stand-ins for the desktop
// and Chrome; tests/server/toolbox/desktopApps.toolbox.js lists and reopens real apps in gVisor.

const NOTES = Object.freeze({ app: "word", file: "/files/chat/notes.docx" });
const BUDGET = Object.freeze({ app: "sheet", file: "/files/chat/budget.xlsx" });
const SLIDES = Object.freeze({ app: "slides", file: "" });

/** Chrome's New Tab page, as Puppeteer gives it: the one tab of a browser with none to reopen. */
function newTab() {
  const target = { opener: () => null };
  return {
    url: () => "chrome://newtab/",
    target: () => target,
    on: () => {},
    once: () => {},
    mainFrame: () => null,
    isClosed: () => false,
    exposeFunction: async () => {},
    evaluateOnNewDocument: async () => {},
    evaluate: async () => 2,
    createCDPSession: async () => ({ on: () => {}, send: async () => ({ frameTree: { frame: { id: "tab", url: "chrome://newtab/" } } }) }),
    bringToFront: async () => {},
    close: async () => {},
    goto: async () => {},
    reload: async () => {}
  };
}

/**
 * A computer manager whose wakes bring back `kept` as the apps each computer had open, and whose desktops have
 * `openNow(computerId)` open. What it does is noted: each app opened again, each file opened, each browser saved with
 * its apps (`saved`), and each time the open apps were read (`reads`).
 */
function managerWith({ kept = [], openNow = () => [], puppeteer = null, command = ["true"] } = {}) {
  const noted = { reopened: [], opened: [], saved: [], reads: 0 };
  const pptr = {
    pages: async () => [newTab()],
    newPage: async () => newTab(),
    on: () => {},
    target: () => ({ createCDPSession: async () => ({ send: async () => ({ cookies: [] }) }) }),
    close: async () => {},
    disconnect: () => {}
  };
  const manager = createComputerManager({
    env: {},
    changed: () => {},
    store: async () => "",
    state: { save: async (computerId, _profile, _url, kept) => noted.saved.push({ computerId, apps: kept.apps }) },
    apps: {
      launchers: async () => [],
      closed: async () => {},
      command: async (_computerId, _display, virtualPath) => {
        noted.opened.push(virtualPath);
        return command;
      },
      openNow: async (computerId) => {
        noted.reads += 1;
        return openNow(computerId);
      },
      openAgain: (_computerId, app) => {
        noted.reopened.push(app);
        return command;
      }
    },
    browser: async () => null,
    cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
    coding: { stop: async () => {}, running: () => false },
    withTime: (_computerId, start) => start(),
    noted: () => {},
    startBrowser: async (computer) => {
      computer.profile = `/data/computers/bot-${computer.computerId}`;
      return { cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url: "", apps: kept } };
    },
    libraries: async () => ({
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      Stagehand: { create: async () => ({ close: async () => {} }) },
      puppeteer: puppeteer || { connect: async () => pptr }
    })
  });
  return { manager, noted };
}

test("a computer put to sleep keeps the office apps open on its desktop then, each with its file", async (context) => {
  const { manager, noted } = managerWith({ openNow: () => [SLIDES, NOTES] });
  context.after(() => manager.shutdown());
  await manager.wake("5");

  await manager.sleep("5");

  assert.deepEqual(noted.saved, [{ computerId: "5", apps: [SLIDES, NOTES] }]);
});

test("a wake opens again the office apps its computer had open, each with its file, in the order they were opened", async (context) => {
  const { manager, noted } = managerWith({ kept: [BUDGET, NOTES, SLIDES] });
  context.after(() => manager.shutdown());

  await manager.wake("5");

  assert.deepEqual(noted.reopened, [BUDGET, NOTES, SLIDES]);
});

// A Deploy stops each server: it puts every computer away as it closes (D-19), and they wake on the next one.
test("a server shutting down, as for a Deploy, keeps each awake computer's open apps", async () => {
  const open = { 5: [NOTES], 6: [BUDGET, SLIDES] };
  const { manager, noted } = managerWith({ openNow: (computerId) => open[computerId] });
  await manager.wake("5");
  await manager.wake("6");

  await manager.shutdown();

  assert.deepEqual(noted.saved.toSorted((a, b) => a.computerId.localeCompare(b.computerId)), [
    { computerId: "5", apps: [NOTES] },
    { computerId: "6", apps: [BUDGET, SLIDES] }
  ]);
});

// Its desktop never had them open again, so what it holds then isn't what the computer had open.
test("a wake that failed before it opened the apps again keeps the ones it was given", async (context) => {
  const { manager, noted } = managerWith({
    kept: [NOTES],
    openNow: () => [],
    puppeteer: { connect: async () => Promise.reject(new Error("A stand-in for Puppeteer that can't connect.")) }
  });
  context.after(() => manager.shutdown());

  await assert.rejects(manager.wake("5"), { message: "A stand-in for Puppeteer that can't connect." });

  assert.deepEqual(noted.saved, [{ computerId: "5", apps: [NOTES] }]);
  assert.deepEqual([noted.reopened, noted.reads], [[], 0], "nothing opened again, and the desktop's apps never read");
});

// "Edit on computer" on a sleeping computer that had the file open: the wake opens it again, and no second window.
test("a file asked for on a computer whose wake opens it again opens in one window, and again only when asked again", async (context) => {
  const { manager, noted } = managerWith({ kept: [NOTES] });
  context.after(() => manager.shutdown());

  await manager.open("5", NOTES.file);
  assert.deepEqual([noted.reopened, noted.opened], [[NOTES], []]);

  await manager.open("5", NOTES.file);
  assert.deepEqual(noted.opened, [NOTES.file], "asked again once awake, it opens");
});

// The desktop's check (openApps.js) refuses a file that isn't one of the computer's own by its path, such as a link a bot
// put there after Mercbot checked it: it ends with code 3 and says why, and the app never starts.
const REFUSED = "/files/chat/notes.docx wasn't opened: only a file in the computer's folders opens, by its own path, never through a link.";
const refusing = ["/bin/sh", "-c", 'printf "%s\\n" "$1" >&2; exit 3', "check", REFUSED];

test("a file the desktop's check refuses isn't opened, and the person is told why", async (context) => {
  const { manager } = managerWith({ command: refusing });
  context.after(() => manager.shutdown());

  // A refusal, said to the person as it is (409), never as an app that didn't start.
  await assert.rejects(manager.open("5", NOTES.file), { message: REFUSED, statusCode: 409, code: "computer_open_refused" });
});

test("an app that doesn't start on the desktop says so plainly, and only the log has what the sandbox said", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const { manager } = managerWith({ command: ["/bin/sh", "-c", "echo 'runsc: container /tmp/mbd-1 is paused' >&2; exit 128"] });
  context.after(() => manager.shutdown());

  await assert.rejects(manager.open("5", NOTES.file), { message: "The app didn't start on the computer's desktop." });
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [
    ["An app didn't start on computer 5's desktop (code 128): runsc: container /tmp/mbd-1 is paused"]
  ]);
});

test("a kept app the desktop's check refuses as a wake opens it again stays closed, and the log says why", async (context) => {
  let logged;
  const warning = new Promise((resolve) => (logged = resolve));
  context.mock.method(console, "warn", (...words) => logged(words));
  const { manager } = managerWith({ kept: [NOTES], command: refusing });
  context.after(() => manager.shutdown());

  await manager.wake("5");

  assert.deepEqual(await warning, [`Computer 5 didn't open an app again: ${REFUSED}`]);
});
