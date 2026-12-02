import assert from "node:assert/strict";
import test from "node:test";
import { __testables, createComputerManager } from "../../packages/computer/src/server/computerManager.js";

// D-19 (28 Nov): a bot's computer comes back with every tab and window it left open, after every sleep, Deploy and
// restart. Chrome reopens them itself (`--restore-last-session`), from the profile's `Default/Sessions`; a wake keeps
// them all and opens nothing. The bot's tab is the one it was on (D-182, 30 Nov: recorded as it was put away, by its
// last pages), or, for a profile saved before then, the one in front. Only with none to reopen does it open the page the
// bot was on. These wakes run through the manager with a stand-in Chrome (`libraries`), as Stagehand needs AI;
// restoredTabsChrome.test.js and restoredTabsChromeDied.test.js do it with a real one.

const { chromeArgs, newWindowArgs } = __testables;

test("Chrome starts reopening the tabs and windows its profile had open", () => {
  const args = chromeArgs({ debugPort: 9222, profile: "/data/computers/bot-5", display: 120 });
  assert.deepEqual(args.filter((arg) => arg.startsWith("--restore")), ["--restore-last-session"]);
});

// The dock's Browser hands a new window to the Chrome already running on the profile: it reopens nothing again.
test("the dock's Browser opens a window of the running Chrome and asks for no second restore", () => {
  assert.deepEqual(newWindowArgs("/tmp/mbd-1/chrome.sh", { profile: "/data/computers/bot-5", display: 120 }), [
    "/tmp/mbd-1/chrome.sh", "--user-data-dir=/data/computers/bot-5", "--display=:120", "--no-first-run", "--test-type", "--new-window"
  ]);
});

/**
 * A tab as Puppeteer gives it, at `url`, `front` 2 in the focused window, 1 shown in its own, 0 behind another, with the
 * pages it went through to get there (`history`, oldest first, ending with `url`): what's done to it is noted in `done`,
 * by its `name` (else its address), and each tab the recorder (its binding, recorder.js) and the sign-in chain (its frame
 * tree, signInChain.js) take, through the tab's own CDP session, in `followed`.
 */
function standInTab(url, front, { done, followed }, { history = [url], name = url } = {}) {
  const target = { opener: () => null };
  return {
    url: () => url,
    target: () => target,
    on: () => {},
    once: () => {},
    mainFrame: () => null,
    isClosed: () => false,
    evaluateOnNewDocument: async () => {},
    evaluate: async (script) => (typeof script === "function" ? front : undefined),
    createCDPSession: async () => ({
      on: () => {},
      send: async (method) => {
        if (method === "Runtime.addBinding") followed.push(`${url} recorded`);
        if (method === "Page.getFrameTree") {
          followed.push(`${url} in the sign-in chain`);
          return { frameTree: { frame: { id: url, url } } };
        }
        if (method === "Page.getNavigationHistory") return { currentIndex: history.length - 1, entries: history.map((page) => ({ url: page })) };
        return {};
      },
      detach: async () => {}
    }),
    bringToFront: async () => done.push(`front ${name}`),
    close: async () => done.push(`close ${url}`),
    goto: async (to) => {
      done.push(`goto ${to}`);
      url = to;
    },
    reload: async () => done.push(`reload ${url}`)
  };
}

/**
 * A computer manager whose Chrome has `tabs` open as Puppeteer connects, and the browser brought back as `saved`; what
 * each browser saved as it's put away keeps besides the profile is noted in `saved`, when `noted` has it.
 */
function wakingWith(tabs, saved, noted) {
  const pptr = {
    pages: async () => tabs,
    newPage: async () => {
      noted.done.push("new tab");
      return standInTab("about:blank", 0, noted, { name: "the new tab" });
    },
    on: () => {},
    target: () => ({
      createCDPSession: async () => ({
        send: async (method, params) => {
          if (method === "Storage.setCookies") noted.done.push(`cookies ${params.cookies.map((cookie) => cookie.name).join(" ")}`);
          return { cookies: [] };
        }
      })
    }),
    close: async () => {},
    disconnect: () => {}
  };
  return createComputerManager({
    env: {},
    changed: () => {},
    store: async () => "",
    state: { save: async (_computerId, _profile, _url, kept) => noted.saved?.push(kept) },
    apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
    browser: async () => null,
    cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
    coding: { stop: async () => {}, running: () => false },
    withTime: (_computerId, start) => start(),
    noted: () => {},
    startBrowser: async (computer) => {
      computer.profile = `/data/computers/bot-${computer.computerId}`;
      return { cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved };
    },
    libraries: async () => ({
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      Stagehand: { create: async () => ({ close: async () => {} }) },
      puppeteer: { connect: async () => pptr }
    })
  });
}

// A profile saved before 30 Nov has no record of which tab was the bot's (D-182).
test("a wake with no record of the bot's tab keeps every tab Chrome reopened, takes the one in front as its and opens nothing", async (context) => {
  const noted = { done: [], followed: [] };
  const tabs = [
    standInTab("https://ads.example/campaigns", 0, noted),
    // The tab in front in the window that had focus last: the bot's, where Stagehand's next step is too.
    standInTab("https://ads.example/reports", 2, noted),
    standInTab("https://shop.example/orders", 1, noted),
    standInTab("chrome://newtab/", 0, noted)
  ];
  const manager = wakingWith(tabs, { cookies: [], url: "https://ads.example/campaigns" }, noted);
  context.after(() => manager.shutdown());

  await manager.wake("5");

  assert.deepEqual(noted.done, ["front https://ads.example/reports"], "no tab closed, opened or loaded again");
  assert.equal(manager.status("5").url, "https://ads.example/reports");
  assert.deepEqual(noted.followed.toSorted(), [
    "chrome://newtab/ in the sign-in chain", "chrome://newtab/ recorded",
    "https://ads.example/campaigns in the sign-in chain", "https://ads.example/campaigns recorded",
    "https://ads.example/reports in the sign-in chain", "https://ads.example/reports recorded",
    "https://shop.example/orders in the sign-in chain", "https://shop.example/orders recorded"
  ], "every tab can be recorded and is followed for the sign-in chain");
});

// D-182 (30 Nov): which tab was the bot's isn't inferred from which one is in front, which a busy server's Chrome took
// too long to say (the tab in front didn't answer within 2 seconds, and another window's won).
test("a wake takes as the bot's tab the one it was on when its computer was put away, though another is in front", async (context) => {
  const noted = { done: [], followed: [] };
  const tabs = [
    standInTab("https://ads.example/reports", 2, noted),
    standInTab("https://ads.example/campaigns", 0, noted, { history: ["chrome://newtab/", "https://ads.example/campaigns"] }),
    standInTab("https://shop.example/orders", 1, noted)
  ];
  const saved = { cookies: [], url: "https://ads.example/campaigns", botTab: ["chrome://newtab/", "https://ads.example/campaigns"] };
  const manager = wakingWith(tabs, saved, noted);
  context.after(() => manager.shutdown());

  await manager.wake("5");

  assert.deepEqual([noted.done, manager.status("5").url], [["front https://ads.example/campaigns"], "https://ads.example/campaigns"]);
});

// Chrome keeps only a tab's last few pages as it reopens it, and two tabs can be on one page: the tab whose pages before
// it are the bot's last ones is the bot's.
test("of two tabs on the page the bot was on, a wake takes as its tab the one whose pages before it were the bot's", async (context) => {
  const noted = { done: [], followed: [] };
  const tabs = [
    standInTab("https://ads.example/reports", 2, noted, { history: ["https://ads.example/", "https://ads.example/reports"], name: "the person's" }),
    standInTab("https://ads.example/reports", 0, noted, { history: ["https://ads.example/billing", "https://ads.example/reports"], name: "the bot's" })
  ];
  const botTab = ["https://ads.example/", "https://ads.example/campaigns", "https://ads.example/billing", "https://ads.example/reports"];
  const manager = wakingWith(tabs, { cookies: [], url: "https://ads.example/reports", botTab }, noted);
  context.after(() => manager.shutdown());

  await manager.wake("5");

  assert.deepEqual(noted.done, ["front the bot's"]);
});

// Its last six pages, oldest first: Chrome keeps six before the one a tab is on as it reopens it.
test("a computer put to sleep records which tab was the bot's by its last six pages", async (context) => {
  const noted = { done: [], followed: [], saved: [] };
  const history = ["a", "b", "c", "d", "e", "f", "g", "h"].map((page) => `https://ads.example/${page}`);
  const tabs = [standInTab("https://ads.example/h", 2, noted, { history }), standInTab("https://shop.example/orders", 1, noted)];
  const manager = wakingWith(tabs, { cookies: [], url: "https://ads.example/h" }, noted);
  context.after(() => manager.shutdown());
  await manager.wake("5");

  await manager.sleep("5");

  assert.deepEqual(noted.saved.map((kept) => kept.botTab), [history.slice(2)]);
});

// Never in Chrome's New Tab page: the requests it's making as it's left are never reported ended, so Puppeteer would
// count them in flight for as long as the tab lived, and each of the bot's steps would wait 5 seconds for a quiet network.
test("a wake with no tab to reopen opens the page the bot was on, in one new tab, Chrome's New Tab page closed", async (context) => {
  const noted = { done: [], followed: [] };
  // A first wake, or a profile saved before Chrome kept its tabs: Chrome's New Tab page, and a blank tab.
  const tabs = [standInTab("chrome://newtab/", 2, noted), standInTab("about:blank", 0, noted)];
  const manager = wakingWith(tabs, { cookies: [], url: "https://ads.example/campaigns" }, noted);
  context.after(() => manager.shutdown());

  await manager.wake("6");

  assert.deepEqual(noted.done, [
    "new tab", "close chrome://newtab/", "close about:blank", "front the new tab", "goto https://ads.example/campaigns"
  ]);
  assert.equal(manager.status("6").url, "https://ads.example/campaigns");
});

// A server that stopped without putting the computer away (a kill, a lost machine): the newer cookies its snapshot kept
// are set once Chrome runs, after the reopened tabs began loading, so the web pages load again with them.
test("after a server stopped without putting the computer away, the reopened web pages load again with the newer cookies", async (context) => {
  const noted = { done: [], followed: [] };
  const tabs = [standInTab("https://ads.example/reports", 2, noted), standInTab("chrome://newtab/", 0, noted), standInTab("https://shop.example/orders", 0, noted)];
  const cookies = [{ name: "session", value: "signed-in", domain: "ads.example", path: "/", size: 15, session: true }];
  const manager = wakingWith(tabs, { cookies, url: "https://ads.example/reports" }, noted);
  context.after(() => manager.shutdown());

  await manager.wake("7");

  assert.deepEqual(noted.done, [
    "front https://ads.example/reports", "cookies session", "reload https://ads.example/reports", "reload https://shop.example/orders"
  ]);
});

// Every 30 seconds an awake computer's cookies, open tabs, open office apps and which tab is the bot's are snapshotted
// (browserState.js keeps them only when they changed), so a machine that dies without warning loses at most that much
// (D-19, D-181, D-182).
test("an awake computer's cookies, open tabs, open apps and the bot's tab are snapshotted every 30 seconds", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const noted = { done: [], followed: [] };
  const snapshots = [];
  const tabs = [standInTab("https://ads.example/reports", 2, noted)];
  const manager = createComputerManager({
    env: {},
    changed: () => {},
    store: async () => "",
    state: {
      save: async () => {},
      snapshot: async (computerId, taken) => {
        snapshots.push({ computerId, ...taken });
        return `held-${snapshots.length}`;
      }
    },
    apps: {
      launchers: async () => [],
      closed: async () => {},
      command: async () => [],
      openNow: async () => [{ app: "word", file: "/files/chat/notes.docx" }],
      openAgain: () => null
    },
    browser: async () => null,
    cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
    coding: { stop: async () => {}, running: () => false },
    withTime: (_computerId, start) => start(),
    noted: () => {},
    startBrowser: async (computer) => {
      computer.profile = "/data/computers/bot-8";
      return { cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url: "" } };
    },
    libraries: async () => ({
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      Stagehand: { create: async () => ({ close: async () => {} }) },
      puppeteer: {
        connect: async () => ({
          pages: async () => tabs,
          on: () => {},
          target: () => ({ createCDPSession: async () => ({ send: async () => ({ cookies: [{ name: "session", value: "1" }] }) }) }),
          close: async () => {},
          disconnect: () => {}
        })
      }
    })
  });
  context.after(() => manager.shutdown());
  await manager.wake("8");
  const settled = async () => {
    for (let round = 0; round < 10; round += 1) await new Promise(setImmediate);
  };

  context.mock.timers.tick(30_000);
  await settled();
  context.mock.timers.tick(30_000);
  await settled();

  const taken = {
    computerId: "8",
    cookies: [{ name: "session", value: "1" }],
    profileDir: "/data/computers/bot-8",
    url: "https://ads.example/reports",
    kept: { apps: [{ app: "word", file: "/files/chat/notes.docx" }], botTab: ["https://ads.example/reports"] }
  };
  assert.deepEqual(snapshots, [{ ...taken, last: undefined }, { ...taken, last: "held-1" }], "each round says what the last one held");
});
