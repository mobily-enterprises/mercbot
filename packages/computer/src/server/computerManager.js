import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { puppeteerEndpoint } from "./cdpBridge.js";
import { actOnTabs, listTabs, liveBotTab, openInNewTab, readBotTab, toBotTab, wakeTabs, watchBotTab } from "./browserTabs.js";
import { readApps, reopenApps } from "./openApps.js";
import { createComputerFreezing } from "./computerFreezing.js";
import { createComputerHolds } from "./computerHolds.js";
import { createComputerSnapshots } from "./computerSnapshots.js";
import { BROWSER_ICON, startDesktop } from "./desktop.js";
import { canConnect, openOnScreen, sleep, startProcess } from "./helperProcess.js";
import { programEnv } from "./programEnv.js";
import { createStagehandModel } from "./stagehandModel.js";
import { pagePicture, painted } from "./pagePicture.js";
import { UNRECORDED_START, startRecorded } from "./computerStarts.js";
import { createComputerRoom } from "./computerRoom.js";
import { BROWSER_START_MS, STEP_MS, WAKE_MS, launchWithRetry, retryable, toldPeople, within } from "./wakeLimits.js";
import {
  OPEN_LIMITS, bounded, clickDirectly, covering, fingerprint, isOnSite, isPlainHttpOfPublicSite, loginFields, loginShown, openOn, readPage,
  readable, settled, siteName, typeInto, typeValues, attachFile
} from "./webPage.js";

// An awake computer nobody has used for 5 minutes goes to sleep, unless it's busy (computerRoom.js busy).
const IDLE_MS = 5 * 60 * 1000;
// How long a page read before it loaded (a site still filling in its results) has for its network to go quiet before its
// picture, which is taken anyway after it: well inside the picture's own limit (OPEN_LIMITS.screenshot).
const QUIET_MS = 3000;

// Stagehand and Puppeteer, with the AI SDK Stagehand brings, are a large share of the code a server
// would load at start, and only a bot's computer uses them, so they load when the first one starts.
let browserLibraries = null;
function loadBrowserLibraries() {
  browserLibraries ??= Promise.all([import("@browserbasehq/stagehand"), import("puppeteer-core")]).then(
    ([stagehand, pptr]) => ({ Stagehand: stagehand.Stagehand, localBrowser: stagehand.localBrowser, puppeteer: pptr.default }),
    (error) => {
      browserLibraries = null;
      throw error;
    }
  );
  return browserLibraries;
}

// The flags Stagehand gives a Chrome it launches itself; Mercbot starts Chrome in gVisor and
// connects, so it passes them (from @browserbasehq/stagehand 4.4.0, the same as 4.3.0). Mercbot adds
// NetworkTimeServiceQuerying: Chrome's clock check with Google, which nobody using the browser asked for (2026-12-06).
// It leaves out Stagehand's WebMCP features (D-310): they put WebMCP's API in every page, which a person's Chrome doesn't
// have, and nothing of Mercbot's asks for a page's WebMCP tools. `--enable-unsafe-extension-debugging` and
// `--remote-allow-origins=*` stay, and no page can read either: Stagehand finds its extension with CDP's
// Extensions.getExtensions, which Chrome answers only with the first, and the extension dials Chrome's remote control
// from its own chrome-extension:// origin, which Chrome refuses without the second.
const CHROME_FLAGS = [
  "--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider,CalculateNativeWinOcclusion," +
    "InterestFeedContentSuggestions,CertificateTransparencyComponentUpdater,AutofillServerCommunication," +
    "PrivacySandboxSettings4,RenderDocument,NetworkTimeServiceQuerying",
  "--disable-component-extensions-with-background-pages", "--disable-background-networking", "--disable-component-update",
  "--disable-client-side-phishing-detection", "--disable-sync", "--metrics-recording-only", "--disable-default-apps", "--mute-audio",
  "--no-default-browser-check", "--no-first-run", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling", "--disable-ipc-flooding-protection", "--password-store=basic", "--use-mock-keychain",
  "--disable-hang-monitor", "--disable-prompt-on-repost", "--disable-domain-reliability", "--enable-unsafe-extension-debugging",
  "--remote-allow-origins=*"
];
// The languages the browser asks sites for (D-310), in its Accept-Language and its pages' navigator.language: a
// person's Chrome in English. Mercbot keeps no language for a home or a person, so it is English (US) for every home.
// Chrome on Linux takes its own words' language from the environment, not `--lang` (C.UTF-8 in the sandbox: English).
const LANGUAGE = ["--accept-lang=en-US,en"];
// Each chat's computer (docs/architecture.md §3.5, D-11 to D-13, D-197): a small desktop of its
// own Xvfb display, the desktop of desktop.js (D-23) and a headful Chrome Mercbot starts in its gVisor sandbox (D-47),
// shown to the person over VNC (x11vnc on that display). Display numbers are picked free at start
// and kept in the computer's own state. Nothing listens on a TCP port (D-68): the display, the
// screen and the browser's remote control are Unix sockets, and Stagehand and Puppeteer reach the
// browser through this server's own port (cdpBridge.js). Sleeping, or Mercbot stopping, shuts all
// four down. This manager only knows the computers running on this server;
// computers.js shares their state, screens and screenshots with every server (D-15).
const WIDTH = 1280;
const HEIGHT = 800;
// A computer's display offers no shared memory (MIT-SHM, D-68). Shared memory ids belong to an IPC
// namespace: the apps in gVisor send ids from gVisor's own, which Xvfb looks up in Mercbot's, where
// the same id can name another program's segment (x11vnc's), so Chrome drew into memory Xvfb never
// read and its frames never finished. Every client sends its images over the display's socket.
const NO_SHARED_MEMORY = ["-extension", "MIT-SHM"];
/**
 * The person in control's paste (D-282), put into the page of the computer's browser that has the focus, exactly, as
 * typed text arrives (Input.insertText, which takes every character): `{ inserted: true }`. With another window in front
 * (the Terminal, an app), or the computer not awake, nothing is done: `{ inserted: false }`, and the person's page types
 * it.
 */
async function pasteInto(computer, text) {
  if (computer.state !== "awake" || !computer.pptr) return { inserted: false };
  for (const page of await computer.pptr.pages()) {
    if (!(await page.evaluate(() => document.hasFocus()).catch(() => false))) continue;
    await page.keyboard.sendCharacter(String(text));
    return { inserted: true };
  }
  return { inserted: false };
}

/** Xvfb's arguments for a computer's display; scripts/measure-browser-speed.mjs starts its display with them too. */
export const xvfbArgs = (display) => [`:${display}`, "-screen", "0", `${WIDTH}x${HEIGHT}x24`, "-nolisten", "tcp", ...NO_SHARED_MEMORY];
/**
 * x11vnc's arguments for a computer's screen: VNC on the Unix socket `socketPath` and nowhere else (D-68), as
 * `-rfbport 0` opens no TCP port and `-rfbportv6 -1` none on IPv6. Never `-localhost`: it only limits TCP, which is off,
 * and x11vnc (nixpkgs' 0.9.17, Ubuntu 26.04's and 24.04's) holds the socket's clients to it too, names each "localhost"
 * rather than 127.0.0.1 and refuses it right after the version exchange, so the live view never showed.
 * tests/e2e/live-screen.spec.ts wakes a computer with a real x11vnc and reads its screen through noVNC.
 */
const x11vncArgs = (display, socketPath) => [
  "-display", `:${display}`, "-unixsock", socketPath, "-rfbport", "0",
  "-forever", "-shared", "-nopw", "-quiet", "-noxdamage", "-noipv6", "-rfbportv6", "-1", "-noshm"
];

/**
 * Runs `work` as the computer's step under way (`computer.step`): the async context of the work that asked for it, the
 * meter's who included, which Stagehand's model calls run in (inStep).
 */
async function asStep(computer, work) {
  const step = AsyncLocalStorage.snapshot();
  computer.step = step;
  try {
    return await work();
  } finally {
    if (computer.step === step) computer.step = null;
  }
}

/**
 * A call of Stagehand's model, run as part of the computer's step under way, for whom that step is (D-269): Stagehand's
 * extension asks for it over the browser's connection, which the wake opened, so as it arrives it is the wake's work,
 * whoever woke the computer. With no step under way it is no one's work, and is refused before it goes out.
 */
function inStep(computer, call) {
  if (!computer.step) {
    throw new Error("The browser asked its model with no step under way on the computer, so nothing was sent.");
  }
  return computer.step(call);
}

/**
 * Chrome's command line on a computer's display, with Stagehand's flags, its language (D-310) and its remote control
 * inside the sandbox; the sandbox's launcher adds its own switches (desktopSandbox.js CHROME_LAUNCH). It
 * reopens the windows and tabs its profile had open (`--restore-last-session`, D-19): the bot's computer comes back as
 * it was left, after a sleep, a Deploy or a restart (browserTabs.js).
 */
const chromeArgs = ({ debugPort, profile, display }) => [
  ...CHROME_FLAGS, ...LANGUAGE, "--restore-last-session",
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
  `--display=:${display}`, `--window-size=${WIDTH},${HEIGHT}`, "--window-position=0,0",
  "--remote-debugging-address=127.0.0.1"
];
/**
 * The dock's Browser (D-23): a new window of the Chrome already running on the profile, which this hands it to. It asks
 * for no restore: Chrome reopened the profile's tabs once, as it started (`chromeArgs`).
 */
const newWindowArgs = (chrome, { profile, display }) => [
  chrome, `--user-data-dir=${profile}`, `--display=:${display}`, "--no-first-run", "--new-window"
];
// Stagehand's extension dials CDP from inside the browser's gVisor sandbox, which can't reach
// Mercbot's port and the bridge (D-68): it gets Chrome's own address there instead.
const insideBrowserUrl = (cdpUrl, debugPort) => `ws://127.0.0.1:${debugPort}${cdpUrl.slice(cdpUrl.indexOf("/devtools/"))}`;

/** Stops the computer's helper programs still running: its screen server, desktop, open windows and display. */
function stopHelpers(computer) {
  for (const child of [computer.vnc, ...(computer.desktop || []), ...(computer.opened || []), computer.xvfb]) {
    if (child && child.exitCode === null) child.kill("SIGTERM");
  }
}

/** An app a wake opens again on the computer's screen (D-181); one that doesn't start is logged, saying why. */
const openAgain = (computer, argv) => openOnScreen(computer, argv).catch((error) => {
  console.warn(`Computer ${computer.computerId} didn't open an app again: ${error.message}`);
});

/**
 * A page's picture as a step answers it (D-154, 2026-12-07): its name, or none and `stillLoading` when the page was
 * still blank after its wait (pagePicture.js), which the bot is told in words.
 */
const pictured = (name) => (name ? { screenshot: name } : { screenshot: null, stillLoading: true });

/**
 * A step's result with `shown`, the page in front after it: its address, title, what covers it, what it shows of a
 * sign-in (loginShown) and its screenshot.
 */
async function stepResult(shown, result, screenshot) {
  const about = { url: shown.url(), title: await shown.title(), covering: await covering(shown), login: await loginShown(shown) };
  return { ...result, ...about, ...pictured(await screenshot(shown)) };
}

/** A fill refused, typing nothing, in words for whoever filled the form in (its card shows them): 409, with its code. */
const fillRefused = (message, code) => new AppError(409, message, { code });
/**
 * The page, for a fill: a login (the Vault's, or the person's secure form; `login`) goes into a public site's https page
 * only, so its plain http page is refused (2026-12-06). A code alone goes as it did.
 */
function securedFor(page, login) {
  if (!login || !isPlainHttpOfPublicSite(page)) return page;
  throw fillRefused(
    "The page open on the computer is plain http, so nothing was typed: a login for a public site goes only into its https page.",
    "computer_page_not_secure"
  );
}

/** What a computer asked of a server that's stopping answers (D-19): it starts again on the next one. */
const serverStopping = () => new AppError(503, "This server is stopping; the computer starts again on the next one.", {
  code: "computer_server_stopping"
});

/**
 * A computer's start under way, if any, stopped (ended abandoned, asleep with no error) with `why`, and waited for until
 * its step under way has ended, as a Retry's stopped start is, so what that step opens can be put away after.
 */
async function startStopped(computer, why) {
  if (!computer.starting || !computer.run) return;
  computer.run.stop(Object.assign(why, { abandoned: true }));
  await computer.starting.catch(() => {});
  await computer.launching;
}

/** What a computer put away holds no more (teardown): its programs, connections, display and freeze. */
const PUT_AWAY = Object.freeze({
  pptr: null,
  page: null,
  front: null,
  chain: null,
  cdp: null,
  stagehand: null,
  browser: null,
  chromeProcess: null,
  recorder: null,
  snapshotHeld: "",
  vnc: null,
  desktop: null,
  opened: null,
  xvfb: null,
  display: null,
  vncSocket: null,
  cdpRoute: null,
  appsBack: false,
  freezer: null,
  frozen: null
});

/** The steps' values once all have ended; the first that failed fails it then, so nothing is left running behind it. */
async function allEnded(steps) {
  const results = await Promise.allSettled(steps);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  return results.map((result) => result.value);
}

/**
 * The bot computers this server runs.
 * @param {object} dependencies
 * @param {(computerId: string, status: object) => Promise<void>} dependencies.changed Records a
 *   computer's new state.
 * @param {(computerId: string, jpeg: Buffer) => Promise<string>} dependencies.store Keeps a screenshot.
 * @param {ReturnType<typeof import("./browserState.js").createBrowserState>} dependencies.state Keeps
 *   the browser's sign-ins, site data and open tabs off the machine (D-19), its open apps and its bot's tab (D-181/2).
 * @param {object} dependencies.apps The office apps on the desktop (D-23).
 * @param {(computerId: string, display: number) => Promise<object[]>} dependencies.apps.launchers The dock's apps.
 * @param {(computerId: string) => Promise<void>} dependencies.apps.closed The computer went to sleep.
 * @param {(computerId: string, display: number, virtualPath: string) => Promise<string[]>} dependencies.apps.command
 *   The command that opens one of the bot's files.
 * @param {(computerId: string) => Promise<object[]>} dependencies.apps.openNow The office apps open now (D-181).
 * @param {(computerId: string, kept: object) => string[] | null} dependencies.apps.openAgain One opened again (D-181).
 * @param {ReturnType<typeof import("./codingRuns.js").createCodingRuns>} dependencies.coding Coding runs, one per computer.
 * @param {(computerId: string, options: object) =>
 *   Promise<{ program: string, debugPort: number, cdpSocket: string, chromeLog?: string, timeZone?: string } | null>}
 *   dependencies.browser The browser in the computer's gVisor sandbox (D-49): its program, its remote-control port where it
 *   runs and the Unix socket that leads there, and its home's time zone, which the desktop's bars get too (D-310); when
 *   it says no, the computer doesn't start.
 * @param {ReturnType<typeof import("./cdpBridge.js").createCdpBridge>} dependencies.cdp How Stagehand and
 *   Puppeteer reach a browser's Unix socket (D-68).
 * @param {(computerId: string, start: () => Promise<unknown>) => Promise<unknown>} dependencies.withTime Starts the computer
 *   with its first block of time opened, its time kept once it has started (D-73); when it throws, such as for a
 *   paused home, the computer stays asleep with its message.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {string} [dependencies.dataDir]
 * @param {(computerId: string) => Promise<unknown>} [dependencies.holdEnding] Told so (computerHolds.js), once per hold.
 * @param {(computer: object) => Promise<{ cdpUrl: string, extensionCdpUrl: string, saved: { cookies: object[], url: string } }>}
 *   [dependencies.startBrowser] Starts the computer's desktop and Chrome, up to where Chrome answers (startDesktopBrowser).
 *   A test passes a plain Chromium of its own instead (D-54).
 * @param {typeof loadBrowserLibraries} [dependencies.libraries] Stagehand and Puppeteer; a test passes a stand-in for
 *   Stagehand, which needs AI.
 * @param {() => number} [dependencies.clock] The time sign-in chains count their 10 minutes by (D-77).
 * @param {(event: { kind: "made_room" | "refused", computerId: string, code?: string }) => void} dependencies.noted
 *   Told when a computer is put to sleep to make room for another, and when one can't start because every computer
 *   here stayed busy (D-88).
 * @param {{ begin: (computerId: string, start: { cold: boolean }) => Promise<{ phase: Function, end: Function } | null> }}
 *   [dependencies.starts] Where each start is claimed and its phases recorded (D-280, computerStarts.js): `begin` answers
 *   its handle, or null while another start of the computer is under way on another server. Unrecorded without one.
 */
export function createComputerManager({
  env,
  changed,
  store,
  state,
  apps,
  browser,
  cdp,
  coding,
  withTime,
  dataDir = path.resolve(process.cwd(), env.MERCBOT_DATA_DIR || ".data"),
  holdEnding = async () => true,
  startBrowser = null,
  // Where a /files path is for the computer's browser: computers.js gives it a checked copy (browserFile); a test without
  // the sandbox gives its own.
  fileForBrowser = (_computerId, file) => file,
  libraries = loadBrowserLibraries,
  clock = Date.now,
  noted,
  starts = { begin: async () => UNRECORDED_START }
}) {
  const computers = new Map();
  // How many computers this server runs at once (D-88): MERCBOT_MAX_COMPUTERS, else 3.
  const maxAwake = Number(env.MERCBOT_MAX_COMPUTERS) || 3;
  const holds = createComputerHolds({ holdEnding });
  let stopping = false;
  // Whether this server has loaded the computers' toolbox (Stagehand, Puppeteer and the browser libraries): until its
  // first start has, a start is cold (D-280), its programs not yet loaded on this server since it started.
  let toolbox = false;

  const asleepEntry = (key) => ({ computerId: key, state: "asleep", url: "", viewers: 0, lastUsed: 0, heldUntil: 0, error: "", frozen: null });

  function entry(computerId) {
    const key = String(computerId);
    if (!computers.has(key)) computers.set(key, asleepEntry(key));
    return computers.get(key);
  }

  function setState(computer, state, extra = {}) {
    Object.assign(computer, { state, ...extra });
    changed(computer.computerId, { state, url: computer.url, error: computer.error });
  }

  // A free display, and a place among the computers this server runs at once (computerRoom.js).
  const room = { computers, maxAwake, holds, coding, noted, putToSleep: (id) => putToSleep(id) };
  const { freeDisplay, busy, evictIfFull } = createComputerRoom(room);

  /** The computer started within the wake's time, tried once more on a fresh desktop when its first try failed. */
  async function start(computer) {
    const until = Date.now() + WAKE_MS;
    await evictIfFull(computer, until);
    await launchWithRetry(computer, until, { launch, teardown });
  }

  async function launch(computer, until) {
    const left = (step) => Math.min(step, until - Date.now());
    const started = (startBrowser || startDesktopBrowser)(computer, until);
    const { cdpUrl, extensionCdpUrl, saved, freezer = null } = await within(started, until - Date.now(), "starting its desktop");
    computer.kept = { apps: saved.apps || [], botTab: saved.botTab || null };
    computer.freezer = freezer;
    await computer.run.phase("tools");
    const { Stagehand, localBrowser, puppeteer } = await libraries();
    toolbox = true;
    // Chrome answers before its connections are always ready: tried again within the step (Stagehand's own wait is longer).
    const connectUntil = Date.now() + left(STEP_MS.connect);
    for (;;) {
      try {
        computer.browser = await within(localBrowser.connect({ cdpUrl, extensionCdpUrl }), connectUntil - Date.now(), "its control extension");
        break;
      } catch (error) {
        if (Date.now() + 1000 >= connectUntil) throw retryable(error, true);
        await sleep(1000);
      }
    }
    computer.stagehand = await within(Stagehand.create({
      browser: computer.browser,
      model: createStagehandModel(env, (call) => inStep(computer, call)),
      selfHeal: false,
      logging: { level: "off" }
    }), left(STEP_MS.stagehand), "Stagehand");
    computer.pptr = await within(puppeteer.connect({ browserWSEndpoint: puppeteerEndpoint(cdpUrl), defaultViewport: null }), left(STEP_MS.puppeteer), "Puppeteer");
    await within(wakeTabs(computer, saved, clock), left(STEP_MS.tabs), "its tabs");
    reopenApps(computer, apps, (argv) => openAgain(computer, argv));
    watchBotTab(computer, computer.page, changed);
  }

  /** The page in front: the bot's tab, or a popup open over it. */
  const frontPage = (computer) => (computer.front && !computer.front.isClosed() ? computer.front : computer.page);

  /**
   * The computer's desktop and Chrome in its gVisor sandbox (D-49), up to where Chrome answers on its remote control,
   * with the saved browser put back first (D-19).
   */
  async function startDesktopBrowser(computer, until = Date.now() + WAKE_MS) {
    const display = freeDisplay();
    computer.display = display;
    const displayEnv = programEnv(env, { DISPLAY: `:${display}` }); // none of the server's secrets (programEnv.js)
    const profile = path.join(dataDir, "computers", `chat-${computer.computerId}`);
    // The display starts while the saved browser is put back, both before the sandbox, which shows Chrome the folder as
    // it was then (D-19); either failing fails the wake once both ended, so teardown finds a display that started.
    const ready = async () => existsSync(`/tmp/.X11-unix/X${display}`);
    const [, saved] = await allEnded([
      startProcess("Xvfb", env.MERCBOT_XVFB || "Xvfb", xvfbArgs(display), { env: displayEnv, ready }).then((xvfb) => (computer.xvfb = xvfb)),
      mkdir(profile, { recursive: true }).then(() => state.restore(computer.computerId, profile))
    ]);
    computer.profile = profile;
    await computer.run.phase("sandbox");
    const sandbox = (await browser(computer.computerId, { profile, display })) || {};
    const { program: chrome, debugPort, cdpSocket, chromeLog, timeZone } = sandbox;
    if (!chrome) throw toldPeople("This server can't sandbox the bot's browser, so its computer can't start.");
    computer.chromeLog = chromeLog;
    await computer.run.phase("desktop");
    const launchers = [{
      id: "browser",
      label: "Browser",
      icon: BROWSER_ICON,
      argv: newWindowArgs(chrome, { profile, display })
    }, ...await apps.launchers(computer.computerId, display).catch(() => [])];
    computer.desktop = await startDesktop({
      dir: path.join(dataDir, "computers", `desktop-${computer.computerId}`),
      display,
      env,
      launchers,
      timeZone
    });
    await startScreen(computer, displayEnv);
    // Chrome starts in the computer's gVisor sandbox (D-47); Stagehand connects to it there.
    computer.chromeProcess = spawn(chrome, chromeArgs({ debugPort, profile, display }), { env: displayEnv, stdio: ["ignore", "ignore", "pipe"] });
    computer.chromeProcess.once("error", () => {});
    // What the sandbox says when it can't run Chrome at all, which Chrome's own log never sees: told if it doesn't start.
    computer.chromeSaid = "";
    computer.chromeProcess.stderr.on("data", (chunk) => (computer.chromeSaid = `${computer.chromeSaid}${chunk}`.slice(-2000)));
    computer.cdpRoute = cdp.route(cdpSocket);
    let cdpUrl = "";
    for (const deadline = Math.min(Date.now() + BROWSER_START_MS, until); ;) {
      cdpUrl = await computer.cdpRoute.browserUrl().catch(() => "");
      if (cdpUrl) break;
      if (Date.now() > deadline || computer.chromeProcess.exitCode !== null) throw retryable(toldPeople("The bot's browser didn't start."));
      await sleep(300);
    }
    const freezer = sandbox.freeze && sandbox.thaw ? { freeze: sandbox.freeze, thaw: sandbox.thaw } : null;
    return { cdpUrl, extensionCdpUrl: insideBrowserUrl(cdpUrl, debugPort), saved, freezer };
  }

  async function wake(computerId) {
    // A stopping server has put its computers away (D-19): none starts here again, as nothing would put it away.
    if (stopping) throw serverStopping();
    const computer = entry(computerId);
    computer.lastUsed = Date.now();
    if (computer.state === "awake" && (await thawed(computer))) return computer;
    if (computer.starting) return computer.starting;
    // The start's run stays the computer's once it ended (`computer.run`), so steps a Retry stopped still find it stopped.
    computer.starting = startRecorded(computer, { starts, cold: !toolbox, withTime, start, teardown, setState }).finally(() => {
      computer.starting = null;
    });
    return computer.starting;
  }

  /**
   * A person's Retry (D-280): a start under way is stopped at once, what it opened put away, and the computer started
   * again on a fresh entry; the stopped start's step still under way finishes on the old one, which is put away once it
   * has, and goes no further (its next phase refuses it). One that isn't starting (its start failed) is woken.
   */
  async function restart(computerId) {
    const stopped = entry(computerId);
    if (stopped.starting && stopped.run) {
      stopped.run.stop();
      await stopped.starting.catch(() => {});
      const { viewers, lastUsed, heldUntil } = stopped;
      computers.set(stopped.computerId, { ...asleepEntry(stopped.computerId), viewers, lastUsed, heldUntil });
      stopped.launching.then(() => teardown(stopped)).catch(() => {});
    }
    await wake(computerId);
    return status(computerId);
  }

  /**
   * Chrome goes through Stagehand; once it's closed, its profile is saved (D-19); then VNC, the
   * window manager and the display.
   */
  async function teardown(computer) {
    // A frozen computer is thawed first, so its browser can close and be saved as below.
    await thaw(computer).catch(() => {});
    // A coding run stops first, its sandbox gone and its report passed on, so the tool's sign-in
    // (in the profile) is complete when it's saved; so does a tool's sign-in window.
    await coding.stop(computer, "asleep");
    await Promise.all([readApps(computer, apps), readBotTab(computer)]); // while Chrome and its desktop run (D-181/2)
    // Chrome is closed first, so its profile is complete when it's saved: through Puppeteer, or Stagehand's connection
    // when a wake stopped before Puppeteer connected (with neither, it ends with its sandbox below). One that hasn't
    // closed isn't saved: its profile may be half written, and the last one saved is kept.
    let chromeClosed = true;
    if (computer.chromeProcess) {
      const closing = computer.pptr ? computer.pptr.close() : computer.browser?.close();
      if (closing) {
        await within(closing, 10000, "closing").catch(() => {});
        // Up to 10 seconds more for it to end, unless it has (by a signal too); a wait that leaves no timer behind.
        if (computer.chromeProcess.exitCode === null && computer.chromeProcess.signalCode === null) {
          await within(new Promise((resolve) => computer.chromeProcess.once("exit", resolve)), 10000, "closing").catch(() => {});
        }
      }
      chromeClosed = computer.chromeProcess.exitCode !== null || computer.chromeProcess.signalCode !== null;
    }
    try {
      computer.pptr?.disconnect();
    } catch { /* already gone */ }
    await computer.stagehand?.close().catch(() => {});
    await computer.browser?.close().catch(() => {});
    computer.cdpRoute?.close();
    if (computer.profile && computer.browser && !chromeClosed) {
      console.warn(`Bot ${computer.computerId}'s browser didn't close; its last saved browser state is kept.`);
    } else if (computer.profile && computer.browser) {
      await state.save(computer.computerId, computer.profile, computer.url, computer.kept).catch((error) => {
        console.error(`Bot ${computer.computerId}'s browser state couldn't be saved: ${error.message}`);
      });
    }
    stopHelpers(computer);
    await apps.closed(computer.computerId);
    Object.assign(computer, PUT_AWAY, { screenStops: [] });
  }

  /**
   * The screen-sharing server (x11vnc). If it stops by itself while the computer is awake, why is logged
   * and it starts again: the browser and the bot's work carry on, and open live views reconnect
   * with a new ticket. Only when it stops more than 3 times in a minute does the computer sleep.
   * One stopped by putting the computer away, or by its server stopping, is neither logged nor started again: a computer
   * stays "awake" while it's put away, until its display and every helper are gone.
   */
  async function startScreen(computer, displayEnv) {
    // Its own socket, which the start waits on: putting the computer away clears the computer's while a start goes on.
    const socketPath = path.join(os.tmpdir(), `mbvnc-${process.pid}-${computer.display}.sock`);
    computer.vncSocket = socketPath;
    await rm(socketPath, { force: true });
    const vnc = await startProcess("x11vnc", env.MERCBOT_X11VNC || "x11vnc", x11vncArgs(computer.display, socketPath), {
      env: displayEnv,
      ready: () => canConnect(socketPath)
    });
    computer.vnc = vnc;
    let errors = "";
    vnc.stderr.on("data", (chunk) => {
      errors = (errors + chunk).slice(-2000);
    });
    const puttingAway = () => stopping || Boolean(computer.puttingAway) || computer.state !== "awake";
    vnc.once("exit", async (code, signal) => {
      if (computer.vnc !== vnc || puttingAway()) return;
      console.error(
        `Computer ${computer.computerId}: the screen-sharing server stopped (${signal || `code ${code}`}): ` +
        `${errors.trim().slice(-500) || "no message"}`
      );
      const now = Date.now();
      computer.screenStops = (computer.screenStops || []).filter((at) => now - at < 60000).concat(now);
      if (computer.screenStops.length <= 3) {
        try {
          await startScreen(computer, displayEnv);
          if (puttingAway()) computer.vnc?.kill("SIGKILL");
          return;
        } catch (error) {
          if (puttingAway()) return;
          console.error(`Computer ${computer.computerId}: the screen-sharing server didn't start again: ${error.message}`);
        }
      }
      if (computer.state === "awake") putToSleep(computer.computerId, "The screen connection stopped.");
    });
  }

  /** Puts a computer away once: asked again while that's under way (its idle timer, its screen server), it waits for that. */
  function putToSleep(computerId, error = "") {
    const computer = entry(computerId);
    if (computer.state === "asleep") return Promise.resolve();
    computer.puttingAway ??= teardown(computer).then(() => setState(computer, "asleep", { url: "", error }))
      .finally(() => (computer.puttingAway = null));
    return computer.puttingAway;
  }

  // Every 30 seconds an awake computer's browser is snapshotted, unless it's frozen (computerSnapshots.js).
  const snapshots = createComputerSnapshots({ computers, apps, state });

  // An awake computer nobody uses is frozen, and whatever uses it thaws it first (D-199, computerFreezing.js).
  const { freeze, thaw, thawed } = createComputerFreezing({ busy, snapshot: snapshots.snapshot, putToSleep });

  const idleTimer = setInterval(() => {
    for (const computer of computers.values()) {
      holds.warnIfEnding(computer);
      const idle = Date.now() - computer.lastUsed > IDLE_MS;
      if (computer.state === "awake" && idle && !busy(computer)) putToSleep(computer.computerId);
      else freeze(computer);
    }
  }, 30000);
  idleTimer.unref();

  /** If Mercbot exits without a clean shutdown, still don't leave helpers running. */
  const killAll = () => {
    for (const computer of computers.values()) stopHelpers(computer);
  };
  process.once("exit", killAll);

  /** The screen of an awake computer, thawed, for the VNC bridge; viewers keep it awake (D-13) and unfrozen (D-199). */
  async function screen(computerId) {
    const computer = entry(computerId);
    if (computer.state !== "awake" || !computer.vncSocket) return null;
    computer.lastUsed = Date.now();
    if (!(await thawed(computer)) || computer.state !== "awake" || !computer.vncSocket) return null;
    return {
      socketPath: computer.vncSocket,
      opened: () => {
        computer.viewers += 1;
      },
      closed: () => {
        computer.viewers = Math.max(0, computer.viewers - 1);
        computer.lastUsed = Date.now();
      }
    };
  }

  /** The page's picture kept once it has drawn, by its name; null while it's still loading (pagePicture.js, D-154). */
  async function saveScreenshot(computer, page = frontPage(computer), { waited = false } = {}) {
    const jpeg = await pagePicture(page, { waited });
    return jpeg ? store(computer.computerId, jpeg) : null;
  }

  /** One web action at a time per computer, so parallel tool calls don't fight over the page: each a step (asStep). */
  function queued(computerId, work) {
    const computer = entry(computerId);
    computer.working = (computer.working || 0) + 1;
    const counted = () => Promise.resolve().then(() => asStep(computer, work)).finally(() => {
      computer.working -= 1;
    });
    const run = (computer.queue || Promise.resolve()).then(counted, counted);
    computer.queue = run.catch(() => {});
    return run;
  }

  /**
   * The bot's own browsing goes through Stagehand and the page. A later
   * screenshot-and-click mode would add another set of actions here, over the same display.
   */
  const browse = (computerId, url, { newTab = false } = {}) => queued(computerId, () => openPage(computerId, url, { newTab }));
  /** The bot's tabs, listed, switched to or closed (browserTabs.js actOnTabs, D-186). */
  const tabs = (computerId, request = {}) =>
    queued(computerId, () => wake(computerId).then((computer) => actOnTabs(computer, request, tabSteps(computer))));
  /**
   * What browserTabs.js has a computer do with a tab (D-186): take it as the bot's, read it once it's usable, open an
   * address in it and read it, as openPage does: once it's usable (openOn), not waited for a second time.
   */
  const tabSteps = (computer) => ({
    useTab: (page) => (watchBotTab(computer, page, changed), bounded(toBotTab(computer), OPEN_LIMITS.read, "The bot's tab didn't come to the front.")),
    read: (page, from = 0) => readable(page).catch(() => {}).then(() => readWithScreenshot(computer, page, from)),
    open: (page, url) => openOn(page, url).then(() => readWithScreenshot(computer, page)),
    changed
  });
  const startSignIn = (computerId, url) => queued(computerId, () => openPage(computerId, url, { signIn: true }));
  const act = (computerId, instruction, typing = null) => queued(computerId, () => actOnPage(computerId, instruction, typing));
  const fill = (computerId, values) => queued(computerId, () => fillOnPage(computerId, values));

  /**
   * What the bot reads of a page once it has drawn (pagePicture.js), with a screenshot, each within its limit (OPEN_LIMITS):
   * a page that stops answering is an error that says so, and one whose screenshot doesn't come is read without one. The
   * picture waits up to `QUIET_MS` for the page's network to go quiet, so a page still filling in is pictured loaded.
   */
  async function readWithScreenshot(computer, page, from = 0) {
    const read = await bounded(painted(page).then(() => readPage(page, from)), OPEN_LIMITS.read, "The page stopped answering before it could be read.");
    const quiet = page.waitForNetworkIdle({ idleTime: 500, timeout: QUIET_MS }).catch(() => {});
    const picture = bounded(quiet.then(() => saveScreenshot(computer, page, { waited: true })).then(pictured), OPEN_LIMITS.screenshot, "");
    return { ...read, ...(await picture.catch(() => ({ screenshot: null }))), tabs: await listTabs(computer) };
  }

  /**
   * An address opened in the bot's tab, which ends a sign-in's chain (D-77). With `signIn`, it's the first page of a
   * sign-in the person asked for: its chain starts there, on the page the address led to. The page is read once it's
   * usable (webPage.js openOn), not when a heavy site finally loads.
   */
  async function openPage(computerId, url, { signIn = false, newTab = false } = {}) {
    const computer = await wake(computerId);
    computer.lastUsed = Date.now();
    const target = /^https?:\/\//iu.test(url) ? url : `https://${url}`;
    await liveBotTab(computer, changed);
    if (newTab && !signIn) {
      computer.chain.end();
      return openInNewTab(computer, target, tabSteps(computer));
    }
    // Re-reading the page that's already open mustn't reload it (it may hold the person's work).
    const front = frontPage(computer);
    if (!signIn && front.url() === target) {
      await readable(front);
      return readWithScreenshot(computer, front);
    }
    if (signIn || computer.page.url() !== target) {
      computer.chain.end();
      await openOn(computer.page, target);
    } else {
      await readable(computer.page);
    }
    await bounded(toBotTab(computer), OPEN_LIMITS.read, "The bot's tab didn't come to the front.");
    if (signIn) computer.chain.start(computer.page, target);
    return readWithScreenshot(computer, computer.page);
  }

  async function actOnPage(computerId, instruction, typing) {
    const computer = await wake(computerId);
    computer.lastUsed = Date.now();
    const page = frontPage(computer);
    await settled(page);
    // Text to type goes in exactly, and a file to upload is given, to the field the instruction names (D-187, D-188).
    const exact = typing?.text ? typeInto(computer.stagehand, page, instruction, typing.text, typing)
      : typing?.file ? attachFile(computer.stagehand, page, instruction, typing.file, await fileForBrowser(computerId, typing.file)) : null;
    if (exact) return pageAfter(computer, await exact);
    const before = await fingerprint(page);
    // Stagehand's own limit ends a stuck step, so the steps queued behind it aren't stuck too.
    let result = await computer.stagehand.act(instruction, { timeout: 90000 });
    await settled(page);
    // A popup the step opened is in front now, and what it says is the popup's.
    const after = frontPage(computer);
    if (after !== page) await settled(after);
    // Some pages sometimes ignore the mouse click Stagehand sends while the element itself works
    // (a shop's "Add to cart"). A click that changed nothing is tried once more as a
    // click on the element Stagehand picks, so the bot isn't told it worked when it didn't.
    if (/^\s*(click|press|tap|select|choose|tick|check)\b/iu.test(instruction) && after === page && before && before === await fingerprint(page)) {
      const clicked = await clickDirectly(computer.stagehand, page, instruction).catch(() => false);
      if (clicked) await settled(page);
      const changed = clicked && before !== await fingerprint(page);
      result = { success: changed, message: changed ? "Clicked." : "The click didn't change the page." };
    }
    const message = String(result?.data?.message ?? result?.message ?? "");
    return pageAfter(computer, { success: Boolean(result?.data?.success ?? result?.success), message });
  }

  /** A step's result with the page in front after it (stepResult). */
  const pageAfter = (computer, result) => stepResult(frontPage(computer), result, (shown) => saveScreenshot(computer, shown));

  /**
   * A login or code typed straight into the page in front: from the vault
   * or the person's secure form, never through the bot. The page must be on the expected site.
   * Returns which fields were filled; the values themselves never come back. A code from the person's
   * inbox (D-77) goes only into a page of the open sign-in chain (`inChain`), or the one page they said
   * yes to (`onlyAt`): otherwise nothing is typed, and `outsideChain` says why.
   */
  async function fillOnPage(computerId, { site = "", url = "", username = "", password = "", code = "", inChain = false, onlyAt = "" } = {}) {
    const computer = await wake(computerId);
    computer.lastUsed = Date.now();
    let page = frontPage(computer);
    const wanted = siteName(site);
    const onSite = () => isOnSite(page, wanted);
    // The computer may have moved on or restarted since the form was asked for: the sign-in page
    // it was asked on is opened again, as long as it's on the same site.
    // It opens in the bot's tab, as an address the bot opens itself, so a sign-in's chain ends (D-77).
    if (!onSite() && /^https?:/u.test(url)) {
      computer.chain.end();
      page = computer.page;
      await toBotTab(computer);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
      await settled(page);
    }
    if (!onSite()) throw fillRefused(`The page open on the computer isn't on ${wanted}.`, "computer_page_off_site");
    if (onlyAt && page.url() !== onlyAt) throw fillRefused("The page has moved on since, so nothing was typed.", "computer_page_moved_on");
    const fields = await loginFields(securedFor(page, Boolean(username || password)));
    // Checked last, just before typing: the page may have moved on while the code was found.
    if (inChain && !computer.chain.holds(page)) {
      await fields.dispose();
      return { filled: [], outsideChain: true, url: page.url() };
    }
    const filled = await typeValues(fields, [["username", username], ["password", password], ["code", password ? "" : code]]);
    await fields.dispose();
    await sleep(300);
    return { filled, url: page.url(), ...pictured(await saveScreenshot(computer, page)) };
  }

  /**
   * The page in front and whether it's in the open sign-in chain (D-77), with where that started; nothing for a
   * computer that isn't awake. Read as it is, without waiting for a step under way.
   */
  async function signInPage(computerId) {
    const computer = entry(computerId);
    if (computer.state !== "awake" || !computer.page) return { url: "", inChain: false, startedFrom: "" };
    const page = frontPage(computer);
    const inChain = computer.chain.holds(page);
    return { url: page.url(), inChain, startedFrom: inChain ? computer.chain.startedFrom() : "" };
  }

  /** The person in control's paste (D-282), into the focused page of an awake computer's browser (pasteInto). */
  const paste = (computerId, text) => pasteInto(entry(computerId), text);

  /** The sign-in is over (D-77): its chain ends. */
  async function endSignIn(computerId) {
    entry(computerId).chain?.end();
  }

  async function screenshot(computerId) {
    const computer = await wake(computerId);
    return saveScreenshot(computer);
  }

  /** Teaching: recording keeps the computer awake; stopping returns what was seen. */
  async function startRecording(computerId) {
    const computer = await wake(computerId);
    computer.recorder.start(computer.page.url());
    computer.lastUsed = Date.now();
  }

  function stopRecording(computerId) {
    const computer = entry(computerId);
    computer.lastUsed = Date.now();
    return computer.recorder?.stop() || null;
  }

  /** Held for a hand-over (D-14), for an hour at most (D-153), and thawed for it (D-199); not held, it sleeps when idle again. */
  function hold(computerId, held) {
    const computer = entry(computerId);
    holds.hold(computer, held);
    if (held) thawed(computer).catch(() => {});
  }

  /** One of the bot's files in its app, on the desktop, for the person to work on (D-23), once: its wake may (D-181).
   * Answered once the app has started, or with why not, such as the desktop's check refusing a link (openApps.js). */
  async function open(computerId, virtualPath) {
    const waking = entry(computerId).state !== "awake";
    const computer = await wake(computerId);
    computer.lastUsed = Date.now();
    if (waking && computer.kept.apps.some((kept) => kept.file === virtualPath)) return status(computerId);
    await openOnScreen(computer, await apps.command(computerId, computer.display, virtualPath));
    return status(computerId);
  }

  function status(computerId) {
    const computer = entry(computerId);
    return { state: computer.state, url: computer.url, error: computer.error };
  }

  /**
   * The server is stopping (D-19): every computer here is put away. One still starting has its start stopped, ending
   * abandoned and asleep with no error, so it starts on the next server, and is put away once its step under way has
   * ended, as a Retry's stopped start is, so nothing that step opens is left running.
   */
  async function shutdown() {
    stopping = true;
    clearInterval(idleTimer);
    snapshots.stop();
    process.removeListener("exit", killAll);
    await Promise.all([...computers.values()].map(async (computer) => {
      await startStopped(computer, serverStopping());
      await teardown(computer);
    }));
  }

  /**
   * A deleted chat's computer (D-19): put to sleep if it runs here, then this server's copy of its browser profile, with
   * every sign-in in it, and its desktop go, and its entry. Every server is asked (computers.js chatsRemoved), so one
   * that ran it before keeps no copy either.
   */
  async function removed(computerId) {
    const key = String(computerId);
    const computer = entry(key);
    const wasStarting = Boolean(computer.starting && computer.run);
    await startStopped(computer, new Error("Its chat was deleted."));
    // What a stopped start's step opened is put away once that step has ended, as a server stopping does.
    if (wasStarting) await teardown(computer);
    await putToSleep(key);
    await Promise.all(["chat", "desktop"].map((kind) => rm(path.join(dataDir, "computers", `${kind}-${key}`), { recursive: true, force: true })));
    if (computers.get(key)?.state === "asleep") computers.delete(key);
  }

  /**
   * Settings → Reset: the computer goes to sleep and its browser profile, with any
   * saved sign-ins, is deleted, so it starts fresh next time.
   */
  async function reset(computerId) {
    await putToSleep(computerId);
    await rm(path.join(dataDir, "computers", `chat-${computerId}`), { recursive: true, force: true });
    await state.forget(computerId);
  }

  return Object.freeze({
    wake,
    restart,
    sleep: putToSleep,
    removed,
    reset,
    screen,
    browse,
    tabs,
    startSignIn,
    act,
    fill,
    signInPage,
    endSignIn,
    paste,
    screenshot,
    startRecording,
    stopRecording,
    hold,
    open,
    status,
    shutdown
  });
}

export const __testables = Object.freeze({ chromeArgs, newWindowArgs });
