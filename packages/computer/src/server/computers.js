import { randomBytes, timingSafeEqual } from "node:crypto";
import { constants, existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { createBrowserState } from "./browserState.js";
import { createCdpBridge } from "./cdpBridge.js";
import { createCodingRuns } from "./codingRuns.js";
import { startCodingSandbox } from "./codingSandbox.js";
import { createComputerControl } from "./computerControl.js";
import { createComputerManager } from "./computerManager.js";
import { createComputerRecords } from "./computerRecords.js";
import { createComputerStarts, toldStarts } from "./computerStarts.js";
import { createComputerTime } from "./computerTime.js";
import { holdEndingListeners } from "./computerHolds.js";
import { APPS, appFor, appIcon } from "@local/files/office-apps";
import { toolsDir } from "@local/files/gvisor";
import { desktopSandboxAvailable, startDesktopSandbox } from "./desktopSandbox.js";
import { TERMINAL_ICON, program } from "./desktop.js";
import { craftCommand, openAppsIn, reopenCommand } from "./openApps.js";

const NO_SAVED_BROWSERS = "This server has no key keeper (MERCBOT_VAULT_KEY isn't set), or there's no files volume: bots' browser sign-ins won't survive this machine.";
// A server is alive while it was seen in the last 45 seconds (computerRecords.js ALIVE_SECONDS); it beats every third of
// that, so two beats lost or late (a slow database, a long pause) never make a live server look gone. Its work can't
// wake it: being seen is the work. Each beat is one update of its row (D-222).
const HEARTBEAT_MS = 15000;
const SWEEP_MS = 60 * 60 * 1000;
const FORWARD_MS = 180000;
const OPERATIONS = new Set([
  "wake", "restart", "sleep", "reset", "browse", "tabs", "act", "screenshot", "startRecording", "stopRecording", "hold", "open", "fill", "code",
  "startSignIn", "signInPage", "endSignIn", "paste"
]);
// A coding tool's requests that act on the computer, which wait while a person has control (D16); status and stop don't.
const CODING_ACTS = new Set(["signIn", "start"]);
const ASLEEP = Object.freeze({ state: "asleep", url: "", error: "" });
// The notice every server hears when a chat's computer goes with it (chatRemoved).
const REMOVED = "computers-removed";
const EVERY_SERVER = "every-server";
// A screen's ticket names who it lets drive the computer (D16): `control-<person>-<random>` for the person in control,
// `view-<random>` for everyone else. Its row is the proof it was given, so another name finds none.
const DRIVER = /^control-(\d+)-[0-9a-f]+$/u;
// A screenshot's name as storeScreenshot gives it: a number, then 16 hex digits.
const SCREENSHOT_NAME = /^\d+-[0-9a-f]{16}\.jpg$/u;

// What a forwarded operation carries of whom its work is for (meter.currentMeter): all of it, the recurring task and kind
// of work included (D-269), and its chat and the person's message whose turn it is, so a browser step's calls there
// are recorded in that turn (D-73, amended 7 Dec 2026).
const WHO_FIELDS = Object.freeze(["userId", "botId", "workspaceId", "task", "work", "chatId", "chatKind", "appId", "turnId"]);

/** Whom a forwarded operation's work is for, as the asking server's meter said, or null for no one's work. */
function forwardedWho(sent) {
  if (!sent || typeof sent !== "object") return null;
  return Object.fromEntries(WHO_FIELDS.filter((field) => sent[field] != null).map((field) => [field, sent[field]]));
}

// No live server can take a computer that runs nowhere (D-85).
const noneFree = () => new AppError(503, "No computer can start right now. Try again in a minute.", { code: "computer_none_free" });
// What a computer that isn't awake anywhere has in front: no page, so no sign-in chain (D-77).
const NO_PAGE = Object.freeze({ url: "", inChain: false, startedFrom: "" });

function privateAddress() {
  const candidates = Object.values(os.networkInterfaces()).flat().filter((entry) => entry && entry.family === "IPv4" && !entry.internal);
  return candidates[0]?.address || "127.0.0.1";
}

/**
 * The time zone of a computer's home (D-310), which its desktop and browser run in: the home's own for its apps (D-140,
 * `homeZone.zoneOf`), read in that home as this feature's system context. UTC for a computer with no home, without the
 * apps' time zones (a test's feature), or when the read fails: a computer still starts.
 * @param {{ zoneOf: (options: object) => Promise<string> } | null} homeZone
 * @param {(reason: string) => { forWorkspace: (homeId: string) => object }} systemContext
 */
function homeTimeZone(homeZone, systemContext) {
  return async (homeId) => {
    if (!homeZone || homeId == null) return "UTC";
    const inHome = { context: systemContext("start a bot's computer in its home's time zone").forWorkspace(String(homeId)) };
    return homeZone.zoneOf(inHome).catch((error) => {
      console.warn(`The time zone of home ${homeId} couldn't be read, so its computer starts on UTC: ${error.message}`);
      return "UTC";
    });
  };
}

/**
 * Whose files a place works on (R6): its chat's and the home's, the home's only read in a private chat (D13), and with
 * a bot (botPlaceOf: the chat's leader's command line on the computer's Terminal) that bot's too.
 */
function filePlace(files, found) {
  return found
    ? files.store.placeFor({ homeId: found.workspaceId, chatId: found.chatId, chatKind: found.chatKind, botId: found.botId })
    : null;
}

/**
 * A file of the computer's a page is given (D-187), as its browser reaches it: a copy, in the computer's shared folder
 * (/io), of the file this server read from the chat's folders by its link-free path (existingFile, which refuses a link
 * and anything outside them). The browser shares its sandbox with its profile, where a link a bot's command made among
 * the chat's files would lead it (/profile: the sign-ins made on the computer, a coding tool's), and nothing the bot runs
 * can change the copy once it's checked. The shared folder is the sandbox's to change too: the copy goes in a folder of
 * its own this server makes there by a new name (never one already there, which may be a link the sandbox left to a
 * folder of this server's), written through that folder's open handle, never by a path the sandbox can swap.
 * @param {{ files: { store: object }, placeOf: (computerId: string) => Promise<object | null>,
 *   shared: (computerId: string, name: string) => { file: string, inside: string } | null }} dependencies
 * @returns {(computerId: string, file: string) => Promise<string>} the copy's path in the computer's sandbox
 */
function browserFile({ files, placeOf, shared }) {
  return async (computerId, file) => {
    const place = filePlace(files, await placeOf(computerId));
    if (!place) throw new AppError(404, "That computer isn't here.", { code: "computer_not_found" });
    // Opened before it's copied, and the file opened checked (store.withFile), so no link swapped in meanwhile leads it.
    return files.store.withFile(place, file, async ({ real }) => {
      const folder = shared(computerId, `upload-${randomBytes(8).toString("hex")}`);
      if (!folder) throw new Error("The computer isn't awake.");
      const name = path.posix.basename(file);
      await fs.mkdir(folder.file, { mode: 0o755 });
      const handle = await fs.open(folder.file, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      try {
        await fs.copyFile(real, `/proc/self/fd/${handle.fd}/${name}`, constants.COPYFILE_EXCL);
      } finally {
        await handle.close();
      }
      return `${folder.inside}/${name}`;
    });
  };
}

/**
 * A file opened on the computer, fetched to this server first (D-23): the computer's folders are this server's copy of
 * the chat's and the home's files, pulled as it woke, so a file a bot made since on another server is only here once
 * fetched (existingFile pulls the folders again when it's missing). One that isn't in the computer's folders is refused.
 */
function fileOnComputer({ files, placeOf }) {
  return async (computerId, virtualPath) => {
    const place = filePlace(files, await placeOf(computerId));
    if (!place) throw new AppError(404, "That computer isn't here.", { code: "computer_not_found" });
    await files.store.existingFile(place, virtualPath);
  };
}

/**
 * What starts xterm as the host's own user. In Mercbot's own user namespace (MERCBOT_NAMESPACE=own, D-68) Mercbot is
 * that namespace's root, and xterm started as root gives the program in its window root's groups (initgroups) before
 * starting it, which a user namespace refuses (setgroups is denied there): the program never started and the window
 * closed at once ("Cannot chown /dev/pts/N to 0,5"), the Terminal on every host without MERCBOT_SANDBOX_USER. There
 * xterm runs in a user namespace of its own as the user and group Mercbot's namespace maps its root to, the host's own,
 * as it runs where Mercbot keeps the host's namespace (D-51). Nothing is given up: Mercbot's namespace has only those.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
function asHostUser(env) {
  if (env.MERCBOT_NAMESPACE !== "own") return [];
  const outside = (file) => readFileSync(file, "utf8").trim().split(/\s+/u)[1];
  return [env.MERCBOT_UNSHARE || "unshare", "--user", `--map-user=${outside("/proc/self/uid_map")}`,
    `--map-group=${outside("/proc/self/gid_map")}`, "--"];
}

/**
 * An xterm window on the desktop titled `title`, showing `argv`; null without xterm. One this server
 * opens itself names the computer's `display`; the dock's are started on it already.
 */
function xtermCommand(env, title, argv, display = null) {
  const xterm = program(env, "xterm");
  if (!xterm || !argv) return null;
  const libraries = path.join(toolsDir(env), "desktop", "usr", "lib", "x86_64-linux-gnu");
  return [...asHostUser(env), "env", `LD_LIBRARY_PATH=${libraries}`, "LANG=C.UTF-8", "LC_ALL=C.UTF-8",
    xterm, ...(display === null ? [] : ["-display", `:${display}`]), "-u8", "-T", title, "-fa", "DejaVu Sans Mono", "-fs", "11", "-geometry", "118x34",
    "-bg", "#16181D", "-fg", "#E8EAED", "-xrm", "XTerm*selectToClipboard: true", "-e", ...argv];
}

/**
 * The Terminal (D-47): xterm draws it on the desktop; what runs in it is the computer's
 * command-line session in gVisor, where the bot's commands show too. Only text passes between.
 */
function terminalLauncher(env, attach) {
  const argv = xtermCommand(env, "Terminal", attach);
  return argv ? { id: "terminal", label: "Terminal", icon: TERMINAL_ICON, argv } : null;
}

/** The coding tools (scripts/install-tools.sh), shown to each coding sandbox as /opt/coding (codingSandbox.js). */
const codingInstalled = (env) => existsSync(path.join(toolsDir(env), "coding", "node_modules", ".bin"));

/**
 * The office apps on bots' desktops (D-23) and the Terminal on the computer's command line (D-47),
 * each run in its computer's desktop sandbox (`boxes`).
 */
function desktopApps({ placeOf, botPlaceOf }, env, files, boxes) {
  /** A coding run's project: `folder` of the computer's files, by its link-free path here. */
  async function projectFolder(computerId, folder) {
    const place = filePlace(files, await placeOf(computerId));
    const found = place ? await files.store.prepare(place).then(() => files.store.existingFolder(place, folder)).catch(() => null) : null;
    if (!found) throw new Error(`There's no folder ${folder} in the computer's files (/files/chat and /files/shared).`);
    return { source: found.real, destination: found.virtualPath };
  }

  // The seat whose command-line session each awake computer's Terminal attached (the chat's leader's, D-197), by
  // computer: that session is keyed by the seat, never by the computer's id, which is its chat's.
  const terminals = new Map();

  return {
    async launchers(computerId) {
      // The Terminal shows the command line of the bot that uses the computer: a chat's leader's there (D-197).
      const found = await botPlaceOf(computerId);
      const place = filePlace(files, found);
      const box = boxes.get(String(computerId));
      const office = box && existsSync(path.join(toolsDir(env), "apps"))
        ? Object.entries(APPS).map(([app, { label }]) => ({ id: app, label, icon: appIcon(env, app), argv: craftCommand(box, app) }))
        : [];
      let terminal = null;
      if (place && found?.chatBotId && files.shell.available()) {
        const seat = String(found.chatBotId);
        await files.shell.attach({ key: seat, place, label: `${found.botName || "The bot"}'s commands` })
          .catch((error) => console.warn("Attaching the leader's command line to its chat's computer failed; the computer works without it.", error));
        terminals.set(String(computerId), seat);
        terminal = terminalLauncher(env, files.shell.terminalCommand(seat));
      }
      return [...office, ...(terminal ? [terminal] : [])];
    },
    // The computer went to sleep: the command-line session its Terminal attached ends with it.
    async closed(computerId) {
      const seat = terminals.get(String(computerId));
      terminals.delete(String(computerId));
      if (seat) await files.shell.detach(seat).catch((error) => console.warn("Ending a sleeping computer's command-line session failed.", error));
      const box = boxes.get(String(computerId));
      boxes.delete(String(computerId));
      await box?.stop().catch(() => {});
    },
    async command(computerId, display, virtualPath) {
      const app = appFor(virtualPath);
      const box = boxes.get(String(computerId));
      if (!box) throw new Error("The computer's desktop isn't running.");
      // The file fetched to this server first: the computer's folders are this server's copy of the chat's files, pulled
      // as it woke, so a file a bot made since on another server is here only once fetched (seen 19 Dec, with several servers).
      if (virtualPath) await fileOnComputer({ files, placeOf })(computerId, virtualPath);
      // The office apps not installed on this server (scripts/install-tools.sh): said as the step that failed (D-23).
      if (!app || !existsSync(path.join(toolsDir(env), "apps"))) {
        throw new AppError(503, "There's no app for this file on the computer.", { code: "computer_open_failed" });
      }
      return craftCommand(box, app, virtualPath);
    },
    /** The office apps open on the computer's desktop now, each with its file, oldest first (D-181, openApps.js). */
    openNow: (computerId) => openAppsIn(boxes.get(String(computerId))),
    /** The command that opens a kept app again on the computer's desktop, or null for one that can't (D-181). */
    openAgain: (computerId, kept) => reopenCommand(boxes.get(String(computerId)), kept),
    /**
     * A coding tool in a gVisor sandbox of its own (D-77): a run on `folder`,
     * an existing folder of the computer's files it may change (/files/chat, or in a public chat
     * /files/bot or /files/shared, or one in them) given by its link-free path, or with `title` its sign-in, in a window on the screen.
     * Either way it has the tool's sign-in, /profile/.coding in the computer's browser profile,
     * and nothing else of the computer.
     */
    async coding(computer, { folder, title, argv, env: toolEnv, maxSeconds, onOutput }) {
      const box = boxes.get(String(computer.computerId));
      if (!box || !computer.profile) throw new Error("The computer isn't awake.");
      const home = await signInFolder(computer.profile);
      const project = folder === undefined ? null : await projectFolder(computer.computerId, folder);
      return startCodingSandbox({
        runtimeEnv: env,
        home,
        project,
        argv,
        env: toolEnv,
        maxSeconds,
        onOutput,
        ...(title ? { terminal: (command) => xtermCommand(env, title, command, box.display) } : {})
      });
    },
    /** A window on the computer's screen showing a program run in its sandbox. */
    window(computerId, title, argv) {
      const box = boxes.get(String(computerId));
      return box ? xtermCommand(env, title, box.exec(argv), box.display) : null;
    },
    /** A file of this server's the computer's sandbox sees (desktopSandbox.js `shared`). */
    shared(computerId, name) {
      return boxes.get(String(computerId))?.shared(name) ?? null;
    }
  };
}

/**
 * The coding tools' sign-in folder in a computer's browser profile, made if it's missing, by its
 * link-free path: a link there (which the computer's own sandbox could make) is refused.
 */
async function signInFolder(profile) {
  const dir = path.join(await fs.realpath(profile), ".coding");
  await fs.mkdir(dir, { recursive: true }).catch(() => {});
  if (!(await fs.lstat(dir).catch(() => null))?.isDirectory()) {
    // Chat details' Reset is this computer's own; Settings' resets only the computers of chats one person is alone in.
    throw new Error("The coding tools' sign-in folder on this computer isn't a folder. Reset this chat's computer to start it afresh: Computer, in Chat details.");
  }
  return dir;
}

/**
 * Where computers are, from the bots' directory, read in `system()`'s context unless the call says otherwise. A chat's
 * computer (D-197) has its chat's id, is used by whoever can open the chat, with everything signed in on it, and is run
 * by the chat's leader alone; its files are the chat's and the home's.
 * - placeOf(computerId): its chat's ComputerPlace (records.directory.computerOf's), or null;
 * - botPlaceOf(computerId): its place with its chat's leader, the bot that uses it (`chatBotId`, `botId`, `botName`): a
 *   coding run's report and a held computer's warning go to it; null when the chat has no bot to lead it;
 * - homeOf(computerId): its chat's home, or null.
 * @param {{ computerOf: Function, leaderOf: Function }} directory records.directory
 * @param {() => object} system the computer feature's system context, as call options
 */
export function computerPlaces(directory, system) {
  const placeOf = (computerId, options = system()) => directory.computerOf(String(computerId), options);
  async function botPlaceOf(computerId, options = system()) {
    const found = await placeOf(computerId, options);
    const leader = found && await directory.leaderOf(found.chatId, options);
    return leader && { ...found, ...leader };
  }
  const homeOf = async (computerId, options) => (await placeOf(computerId, options))?.workspaceId ?? null;
  return Object.freeze({
    placeOf,
    botPlaceOf,
    homeOf
  });
}

/**
 * Where a computer runs unless a copy built on Mercbot says otherwise (D-15): on the server that needs it, with the
 * servers' calls to each other signed with the secret kept in the database.
 * @type {import("./types.js").ComputerPlacement}
 */
export const PLACE_HERE = Object.freeze({
  choose: async (_computerId, servers) => servers.here,
  secret: null
});

/** Where computers running out of room is told without a feature that listens (`mercbot.computer-events`, D-88): the log. */
export const LOG_COMPUTER_EVENTS = Object.freeze({
  /** @type {import("./types.js").ComputerEvents["record"]} */
  async record({ kind, computerId, serverId, code }) {
    if (kind === "made_room") console.info(`Computer ${computerId} was put to sleep on ${serverId} to make room for another.`);
    else console.warn(`Computer ${computerId} couldn't start (${code}, on ${serverId}).`);
  }
});

/**
 * Chats' computers on several servers (D-15, D-197). Each computer runs on one server, its owner,
 * recorded in chat_computers; every other server passes work for it to the owner over HTTP,
 * signed with a secret kept in the database. A computer wakes again on its last server
 * while that server is alive, so its browser profile (sign-ins) is still there. State, screen
 * tickets and screenshots live in PostgreSQL, and state changes reach every server as notices.
 * A server that can't be reached counts as gone straight away, so its computers move to the
 * server that needs them; if it was only a blip, its next heartbeat registers it again.
 * A copy built on Mercbot may say where computers run instead (`placement`, D-85): it chooses the
 * server for each computer no live server holds, and gives the secret servers sign their calls with.
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources the computer feature's handles
 * @param {(reason: string) => object} dependencies.systemContext the computer feature's system scope
 * @param {{ computerOf: Function, leaderOf: Function, liveChatIds: Function }} dependencies.directory records.directory
 * @param {{ names: Function, people: Function }} dependencies.chats records.chats: who takes over, and who hears of it
 * @param {{ append: Function }} dependencies.messages records.messages: a take-over's line in its chat
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env this server's settings: its name among the servers
 *   (MERCBOT_SERVER_ID) and address (MERCBOT_SERVER_URL), read once it listens, and where its tools are, read when used
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {import("@local/files/server/types").Files} dependencies.files
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {import("./types.js").ComputerPlacement} dependencies.placement Where computers run: `PLACE_HERE`, or where a
 *   copy built on Mercbot says (`mercbot.computer-placement`).
 * @param {import("./types.js").ComputerEvents} [dependencies.events] Who hears when computers run out of room (D-88):
 *   `LOG_COMPUTER_EVENTS`, or a feature (`mercbot.computer-events`).
 * @param {import("@local/account/server/types").SealedValues | null | undefined} dependencies.sealed the account's sealed
 *   values, which seal each computer's saved browser (browserState.js)
 * @param {typeof createComputerManager} [dependencies.createManager] The computers this server runs
 *   (tests use stand-ins).
 * @param {{ zoneOf: (options: object) => Promise<string> } | null} [dependencies.homeZone] The homes' time zones
 *   (`mercbot.apps`' homeZone), which each computer starts in (D-310); UTC without them.
 */
export function createComputers({
  resources,
  systemContext,
  directory,
  chats,
  messages,
  env,
  notices,
  files,
  meter,
  placement,
  sealed,
  events = LOG_COMPUTER_EVENTS,
  createManager = createComputerManager,
  homeZone = null
}) {
  // Computers run on no request and pass between servers, so their reads and writes are this
  // feature's system context's, by the computer's id.
  const system = () => ({ context: systemContext("run bot computers across servers: which server holds each, its state, saved browser and screen tickets") });
  const { placeOf, botPlaceOf, homeOf } = computerPlaces(directory, system);
  const zoneOfHome = homeTimeZone(homeZone, systemContext);
  const records = createComputerRecords({ resources, system, homeOf });
  // Each start of a computer, claimed and its phases recorded where every server reads them (D-280).
  const startRecords = createComputerStarts({ resources, system, homeOf, liveServer: records.liveServer });
  /**
   * Tells `events` that a computer was put to sleep to make room, or couldn't start (D-88), on this server; nothing waits
   * for it, and its failure is only logged.
   * @param {{ kind: "made_room" | "refused", computerId: string, code?: string }} event
   */
  function note({ kind, computerId, code = null }) {
    Promise.resolve()
      .then(() => events.record({ kind, computerId: String(computerId), serverId: me, code }))
      .catch((error) => console.warn(`Telling who listens that computer ${computerId} ${kind === "made_room" ? "made room" : "couldn't start"} failed.`, error));
  }
  /** A computer's screenshots and saved browser are files on the shared volume (D-50). */
  const folderOf = (computerId, how) => files.store.computerFolder(computerId, how);
  // What it writes there reaches where the files are kept before it's recorded (D-91), so another server finds it.
  const settle = (computerId, name) => files.store.settleComputer(computerId, name);
  const state = createBrowserState({ records, env, folderOf, settle, sealed });
  // Each awake computer's apps run in gVisor (D-47, branch computer-gvisor): Chrome and the Craft
  // apps in one desktop sandbox per computer, on the internet only through its gateway.
  const boxes = new Map();
  if (!state.available) console.warn(NO_SAVED_BROWSERS);
  // Stagehand and Puppeteer reach each browser's Unix socket through this server's own port (D-68).
  const cdp = createCdpBridge();
  const desktop = desktopApps({ placeOf, botPlaceOf }, env, files, boxes);
  // Who hears that a coding run ended, or that a held computer's hold ends soon (the bots: its report, its turn, D-153).
  const codingListeners = new Set();
  const holdEnds = holdEndingListeners(botPlaceOf);
  // Coding tools on the computers' screens, one run per computer.
  const coding = createCodingRuns({
    sandbox: desktop.coding,
    window: desktop.window,
    shared: desktop.shared,
    installed: () => codingInstalled(env),
    /**
     * A run ended: told with the bot that uses the computer in its chat (a chat's leader), so the bot can report there. Resolves once
     * every listener has, so a server shutting down hands the report on before it stops.
     */
    ended: async (computerId, run) => {
      const found = await botPlaceOf(computerId).catch((error) => {
        console.warn(`Computer ${computerId}'s finished coding run couldn't be reported: ${error.message}`);
        return null;
      });
      if (!found) return;
      await Promise.all([...codingListeners].map((listener) => listener({ computerId: String(computerId), place: found, run })));
    }
  });
  // A computer is recorded for the time it's awake, for its chat's leader and home (D-73, D-197): it's its chat's, no
  // one person's; a chat with no bot to lead it counts for no bot.
  const whose = async (computerId) => {
    const found = (await botPlaceOf(computerId)) ?? (await placeOf(computerId));
    return {
      computerId: String(computerId),
      botId: found?.botId ?? null,
      userId: null,
      workspaceId: found?.workspaceId ?? null
    };
  };
  const time = createComputerTime({
    start: async (computerId) => meter.startComputerTime(await whose(computerId)),
    sleep: (computerId, why) => local.sleep(computerId, why)
  });
  const local = createManager({
    env,
    noted: note,
    withTime: time.withTime,
    holdEnding: holdEnds.told,
    changed: (computerId, change) => {
      time.changed(computerId, change.state);
      return record(computerId, change);
    },
    store: storeScreenshot,
    coding,
    state,
    apps: desktop,
    fileForBrowser: browserFile({ files, placeOf, shared: desktop.shared }),
    // A computer starts only when its apps can run in gVisor; there's no other way (legal, 2026-10-31).
    // Its desktop runs in its home's time zone, as it is when it starts (D-310).
    browser: async (computerId, options) => {
      if (!desktopSandboxAvailable(env)) return null;
      const found = await placeOf(computerId);
      const place = filePlace(files, found);
      const folders = place ? await files.store.sandboxFolders(place).catch(() => null) : null;
      await boxes.get(String(computerId))?.stop().catch(() => {});
      const timeZone = await zoneOfHome(found?.workspaceId ?? null);
      const box = await startDesktopSandbox({
        runtimeEnv: env,
        computerId,
        display: options.display,
        profile: options.profile,
        folders,
        timeZone
      });
      boxes.set(String(computerId), box);
      return { program: box.chrome, debugPort: box.debugPort, cdpSocket: box.cdpSocket, chromeLog: box.chromeLog, timeZone };
    },
    cdp,
    starts: toldStarts({ starts: startRecords, notices, serverId: () => me })
  });
  let me = null;
  let secret = null;
  let heartbeat = null;
  let sweeper = null;
  let stopHearingRemoved = null;
  let stopping = false;
  let registering = null;

  /**
   * Called once this server listens, so its address is known. Other servers reach it on MERCBOT_SERVER_URL if set,
   * otherwise on this machine's private IPv4 address when it listens on every interface (as on AWS), or on the one it's
   * bound to. Shut down meanwhile (closed soon after it listened), it starts nothing after, and its shutdown waits.
   */
  const register = (address) => (registering = registerHere(address));
  async function registerHere(address) {
    // On a Unix socket (D-268) the address is its path: no address of this server's own reaches it from another.
    const onSocket = typeof address === "string";
    if (onSocket && !env.MERCBOT_SERVER_URL) {
      throw new Error("A server listening on a Unix socket needs MERCBOT_SERVER_URL, where other servers reach it.");
    }
    const anyInterface = !onSocket && (!address.address || address.address === "0.0.0.0" || address.address === "::");
    const host = onSocket ? "" : anyInterface ? privateAddress() : address.address;
    const url = env.MERCBOT_SERVER_URL || `http://${host.includes(":") ? `[${host}]` : host}:${address.port}`;
    me = env.MERCBOT_SERVER_ID || `${os.hostname()}:${onSocket ? address : address.port}`;
    cdp.listening(address);
    secret = placement.secret ?? await records.sharedSecret();
    if (stopping) return;
    await records.seen(me, url);
    await records.forgetOldServers();
    // Computers this server ran before a restart are gone now, and the starts it had under way with them (D-280).
    await records.putToSleep(me);
    await startRecords.abandonServer(me);
    if (stopping) return;
    heartbeat = setInterval(() => {
      records.seen(me, url).catch(() => {});
    }, HEARTBEAT_MS);
    heartbeat.unref();
    // A deleted chat's computers are put to sleep by whichever server runs them (chatRemoved).
    stopHearingRemoved = notices.subscribe(REMOVED, EVERY_SERVER, (event) => {
      sleepRemoved(event).catch(() => {});
    });
    sweeper = setInterval(() => sweepFiles().catch(() => {}), SWEEP_MS);
    sweeper.unref();
  }

  /**
   * A computer's files (its screenshots and saved browser) go with its chat. Chats go in more than one way (a chat, a
   * home or an account deleted), so this looks for folders whose chat is gone, a thousand at a time, at most hourly, on
   * every server; doing it twice is harmless.
   */
  async function sweepFiles() {
    if (!await files.store.available()) return;
    // Wherever they're kept: the files folder, or the files bucket (D-91).
    const ids = (await files.store.computerIds()).filter((name) => /^\d+$/u.test(name));
    for (let start = 0; start < ids.length; start += 1000) {
      const batch = ids.slice(start, start + 1000);
      const live = await directory.liveChatIds(batch, system());
      for (const id of batch.filter((one) => !live.has(one))) await files.store.removeComputerFolder(id);
    }
  }

  /**
   * Only the server holding a computer records its state; one that lost it to another server
   * can't take it back.
   */
  async function record(computerId, change) {
    if (!me) return;
    await records.recordState(computerId, me, { state: change.state, url: change.url || "", error: change.error || "" }).catch(() => {});
    await notices.publish("computer", computerId, {}).catch((error) => console.warn("Publishing a computer's state failed; screens catch up on their next read.", error));
  }

  /**
   * Screenshots are files in the computer's folder on the shared volume, never anywhere else:
   * without the volume there are none (D-50). A copy that checks pictures (D-90) checks only the ones a reply shows
   * people, queued once its turn is over (botTools.js), so a screenshot is kept here unqueued.
   */
  async function storeScreenshot(computerId, data) {
    const name = `${computerId}-${randomBytes(8).toString("hex")}.jpg`;
    const dir = path.join(await folderOf(computerId), "screenshots");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), data);
    await files.store.settleComputer(computerId, `screenshots/${name}`);
    return name;
  }

  async function gone(serverId) {
    console.warn(`Server ${serverId} didn't answer; it counts as gone, and its computers start again where they're needed next.`);
    await records.forgetServer(serverId).catch(() => {});
  }

  /**
   * Where a computer no live server holds goes (D-85): to the server the placement chooses, this one unless a copy built
   * on Mercbot says otherwise. It's taken for that server unless a live server took it first. Answers the record of the
   * server that holds it now, or null when that's this one.
   */
  async function place(computerId) {
    const target = await placement.choose(computerId, { here: me, live: records.liveServers });
    if (!target) throw refused(computerId);
    if ((await records.claim(computerId, target)) && target === me) return null;
    const found = await records.owner(computerId);
    if (found?.serverId === me || (!found && target === me)) return null;
    if (!found) throw refused(computerId);
    return found;
  }

  /** The answer for a computer no server can take, told to `events` first. */
  function refused(computerId) {
    note({ kind: "refused", computerId, code: "computer_none_free" });
    return noneFree();
  }

  async function forward(url, operation, computerId, args) {
    let response;
    try {
      response = await fetch(`${url}/api/internal/computer`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-mercbot-internal": secret },
        body: JSON.stringify({ operation, computerId: String(computerId), args, meter: meter.currentMeter() }),
        signal: AbortSignal.timeout(FORWARD_MS)
      });
    } catch (error) {
      // Nothing answered at all (refused, reset, no route): the server is gone.
      const unreachable = error?.name !== "TimeoutError" && error?.name !== "AbortError";
      throw Object.assign(new Error("The server running this computer didn't answer."), { unreachable });
    }
    const body = await response.json().catch(() => ({}));
    // A refusal the computer made there is this server's refusal too, with its status, code and params (registerRoutes).
    if (!response.ok && body.code && body.error) {
      throw new AppError(response.status, String(body.error), { code: String(body.code), params: body.params ?? {} });
    }
    if (!response.ok) throw new Error(body.error || `The server running this computer answered ${response.status}.`);
    return body.result;
  }

  /**
   * Run an operation where the computer lives: here, or on its owner. One that no live server holds is placed first;
   * an owner that doesn't answer counts as gone, and the computer is placed again, once.
   */
  async function run(operation, computerId, ...args) {
    const key = String(computerId);
    let found = await records.owner(key);
    if (!found && me) found = await place(key);
    if (found && found.serverId !== me) {
      try {
        return await forward(found.serverUrl, operation, key, args);
      } catch (error) {
        if (!error.unreachable) throw error;
        await gone(found.serverId);
        if (!me) throw error;
        found = await place(key);
        if (found) return forward(found.serverUrl, operation, key, args);
      }
    }
    return runHere(operation, key, args);
  }

  /**
   * Run an operation only where the computer is awake already: one that is asleep everywhere has nothing to say, and
   * is neither woken nor taken for this server.
   */
  async function runIfAwake(operation, computerId, args, asleep) {
    const key = String(computerId);
    const found = await records.owner(key);
    if (found?.state !== "awake") return asleep;
    if (found.serverId === me) return runHere(operation, key, args);
    try {
      return await forward(found.serverUrl, operation, key, args);
    } catch (error) {
      if (!error.unreachable) throw error;
      await gone(found.serverId);
      return asleep;
    }
  }

  async function runHere(operation, computerId, args) {
    if (operation === "wake") {
      await local.wake(computerId);
      return local.status(computerId);
    }
    // A coding tool (codingRuns.js handle): the computer wakes for it, since a tool's sign-in is in
    // its browser profile.
    if (operation === "code") return coding.handle(await local.wake(computerId), args[0] || {});
    return local[operation](computerId, ...args);
  }

  /** The internal route: another server asks this one to run work on a computer it holds. */
  async function answer(headers, body) {
    const given = Buffer.from(String(headers["x-mercbot-internal"] || ""));
    const expected = Buffer.from(String(secret || ""));
    if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new AppError(403, "Not allowed.", { code: "computer_internal_forbidden" });
    }
    if (!OPERATIONS.has(body?.operation)) throw new AppError(400, "Unknown operation.", { code: "computer_internal_operation_unknown" });
    const work = () => runHere(body.operation, String(body.computerId), Array.isArray(body.args) ? body.args : []);
    // For all of whom the asking server's work was for (D-269); work it asked outside anyone's is no one's here either,
    // never tracked for no one, which would record its AI calls (a browser step's) with no home.
    const who = forwardedWho(body.meter);
    return who ? meter.track(who, work) : work();
  }

  /**
   * The computer's state wherever it runs, who has control of it (D16: `{ userId, name, since }` or null) and what's
   * signed in on it (`[{ label, kind, since }]`), as its panel shows them, and who turned it off from the app (`off`:
   * `{ userId, at }` or null, markOff).
   */
  async function status(computerId) {
    const [{ owner: found, off }, signIns] = await Promise.all([records.stateOf(String(computerId)), records.signIns(String(computerId))]);
    const control = found?.control ? await takeOvers.named(found.control, system()).catch(() => ({ ...found.control, name: "Someone" })) : null;
    // Its start (D-280), while one is under way or the last failed: read only then, never for an awake or quiet computer.
    const start = found && (found.state === "waking" || found.error) ? await startRecords.shown(computerId) : null;
    return { ...(found ? { state: found.state, url: found.url, error: found.error } : ASLEEP), control, signIns, start, off };
  }

  /**
   * Current state first, then again after every change from whichever server runs the
   * computer. Each send rereads the record, one at a time, so a late read can't go backwards.
   */
  function subscribe(computerId, send) {
    let reads = Promise.resolve();
    const refresh = () => {
      reads = reads.then(() => status(computerId)).then((current) => send("state", current)).catch(() => {});
    };
    const unsubscribe = notices.subscribe("computer", String(computerId), refresh);
    refresh();
    return unsubscribe;
  }

  /** Whether `userId` has control of the computer now, in a chat that isn't archived (D16, D-101). */
  async function drives(computerId, userId) {
    if (userId == null) return false;
    const [found, control] = await Promise.all([placeOf(computerId), records.control(String(computerId))]);
    return Boolean(found) && !found.archived && control?.userId === String(userId);
  }

  /**
   * A one-time ticket lets the page open the VNC socket for a chat's computer's screen (D-13): to drive it for `userId`
   * when they have control of it (D16), else only to watch.
   */
  async function issueTicket(computerId, userId = null) {
    const random = randomBytes(16).toString("hex");
    const ticket = (await drives(computerId, userId)) ? `control-${userId}-${random}` : `view-${random}`;
    await records.issueTicket(computerId, ticket);
    return ticket;
  }

  /**
   * Where a ticket's screen is: here (the ticket is used up) or another server's address, with the header that signs
   * the relay to it. Here, it's `viewOnly` unless its ticket's person still has control, and `controlEnds(end)` calls
   * `end` once they no longer do or the computer sleeps (it answers how to stop listening).
   */
  async function findScreen(ticket) {
    const row = await records.ticketFor(ticket);
    if (!row) return null;
    const found = await records.owner(row.computerId);
    if (found && found.serverId !== me) {
      return { remote: found.serverUrl, headers: { "x-mercbot-internal": secret }, gone: () => gone(found.serverId) };
    }
    if (!(await records.useTicket(row.ticket))) return null;
    const screen = await local.screen(row.computerId);
    if (!screen) return null;
    const driver = DRIVER.exec(row.ticket)?.[1] ?? null;
    const viewOnly = !(await drives(row.computerId, driver));
    const controlEnds = (end) => subscribe(row.computerId, (_event, now) => {
      if (now.state !== "awake" || now.control?.userId !== driver) end();
    });
    return { ...screen, viewOnly, controlEnds };
  }

  /** A screenshot of the computer's, by its name as storeScreenshot gives it, read only from its own folder. */
  async function screenshotData(computerId, name) {
    const id = String(computerId);
    if (!/^\d+$/u.test(id) || !SCREENSHOT_NAME.test(String(name))) return null;
    const file = await files.store.computerFile(id, `screenshots/${name}`).catch(() => null);
    return file ? fs.readFile(file).catch(() => null) : null;
  }

  async function shutdown() {
    stopping = true;
    await registering?.catch(() => {});
    clearInterval(heartbeat);
    clearInterval(sweeper);
    stopHearingRemoved?.();
    await local.shutdown();
    // Its computers were put away without each going to sleep: the time each was awake is recorded now (D-19).
    await time.stop();
    if (me) await records.forgetServer(me).catch(() => {});
  }

  const wake = (computerId) => run("wake", computerId);

  /**
   * A person's Retry of the computer's start `startId` (D-280): taken once across servers (the start's row), then the
   * computer is started again where it runs, its start under way stopped first; nothing waits for that. Answers its
   * status; a Retry another took first, or of a start that isn't this computer's or that started, is refused (409).
   * @param {string} computerId
   * @param {string} startId
   */
  async function retry(computerId, startId) {
    if (!(await startRecords.claimRetry(computerId, startId))) {
      throw new AppError(409, "This start was already retried, or has ended.", { code: "computer_start_retried" });
    }
    await notices.publish("computer", computerId, {}).catch(() => {});
    run("restart", computerId).catch((error) => {
      if (error?.code !== "computer_starting") console.warn(`Starting computer ${computerId} again failed; its screen shows why.`, error?.message);
    });
    return status(computerId);
  }

  const sleep = (computerId) => run("sleep", computerId);
  // A person's Turn off marks the computer (records.markOff; null clears it), and its screens hear of it.
  const markOff = (computerId, userId) => records.markOff(computerId, userId).then(() => notices.publish("computer", String(computerId), {}).catch(() => {}));

  /**
   * Puts the home's awake computers to sleep, wherever they run, when a move of its files starts (D-80): their folders
   * were opened for writing, and the files are read-only until the move is done. One read of the home's awake computers.
   * @param {string} homeId
   */
  async function sleepHome(homeId) {
    for (const computerId of await records.awakeInHome(homeId)) {
      await sleep(computerId).catch((error) => console.warn(`Putting computer ${computerId} to sleep failed.`, error?.message));
    }
  }

  /** A reset starts the computer afresh: its saved browser goes, and with it what was signed in there. */
  const reset = (computerId) => run("reset", computerId);

  // While a person has control of a computer, the bot's own calls that act on it are refused, naming them (D16).
  // A person's paste goes into the computer's browser where the computer runs (D-282).
  const insert = (computerId, text) => runIfAwake("paste", computerId, [text], { inserted: false });
  const takeOvers = createComputerControl({ records, directory, chats, messages, notices, wake, insert, system });
  const bots = (operation) => async (computerId, ...args) => {
    await takeOvers.heldOff(computerId);
    return run(operation, computerId, ...args);
  };

  const browse = bots("browse");

  /** The bot's tabs: listed, switched to or closed (D-186). */
  const tabs = bots("tabs");

  /** The first page of a sign-in the person asked for, where its chain starts (D-77). */
  const startSignIn = bots("startSignIn");

  /** The page in front on the computer, and whether it's in an open sign-in chain (D-77). */
  const signInPage = (computerId) => runIfAwake("signInPage", computerId, [], NO_PAGE);

  /** The sign-in is over: its chain ends (D-77). */
  const endSignIn = (computerId) => runIfAwake("endSignIn", computerId, [], null);

  const act = bots("act");

  /** Typing in a sign-in's fields; one that typed a password lists its site among the computer's sign-ins (D16). */
  async function fill(computerId, values) {
    const result = await bots("fill")(computerId, values);
    await takeOvers.filled(computerId, values, result);
    return result;
  }

  const screenshot = bots("screenshot");

  const hold = (computerId, held) => run("hold", computerId, held);

  /** A person's Edit on computer (D-23): it goes on while they, or another person, have control. */
  const open = (computerId, virtualPath) => run("open", computerId, virtualPath);

  /** The bot opening a file on the screen (its open_on_screen tool): the bot acting, so refused while a person has control. */
  const botOpen = bots("open");

  /**
   * A coding tool on the computer, where the computer runs: see computerManager's code. Signing in and starting a run
   * wait while a person has control; a tool signed in there is listed among the computer's sign-ins.
   */
  async function code(computerId, request) {
    if (CODING_ACTS.has(request?.action)) await takeOvers.heldOff(computerId);
    const result = await run("code", computerId, request);
    await takeOvers.coded(computerId, result);
    return result;
  }

  /**
   * A chat was deleted (chatMembers): its computer goes to sleep wherever it runs, and its folder, its computer's and its
   * bots' command outputs (`chatBotIds`, their seats) go from where the home's files are kept. Each step's failure is
   * said and the rest go on; the hourly sweep removes computers' folders whose chats are gone.
   * @param {{ homeId: string, chatId: string, chatBotIds: string[] }} chat
   */
  const chatRemoved = (chat) => chatsRemoved([chat]);

  /**
   * Several chats were deleted at once (a bot's direct chats, with it): as chatRemoved for each, with one notice to
   * every server naming all their computers, however many.
   * @param {Array<{ homeId: string, chatId: string, chatBotIds: string[] }>} chats
   */
  async function chatsRemoved(chats) {
    if (!chats.length) return;
    const computerIds = chats.map((chat) => String(chat.chatId));
    // Their rows went with the chats, so every server is asked (sleepRemoved): the one running each puts it to sleep.
    await sleepRemoved({ computerIds });
    await notices.publish(REMOVED, EVERY_SERVER, { computerIds })
      .catch((error) => console.warn(`Removing deleted chats ${computerIds.join(", ")}'s computers on other servers failed.`, error?.message));
    for (const { homeId, chatId, chatBotIds = [] } of chats) {
      const warn = (what) => (error) => console.warn(`Removing deleted chat ${chatId}'s ${what} failed.`, error?.message);
      await files.store.removeComputerFolder(String(chatId)).catch(warn("computer's folder"));
      for (const seat of chatBotIds.map(String)) await files.store.removeRunsFolder(seat).catch(warn(`bot ${seat}'s command outputs`));
      await files.store.removeChatFolder(homeId, chatId).catch(warn("folder"));
    }
  }

  /**
   * Their chats were deleted (`computerId`, or `computerIds`): the computers that run on this server go to sleep, and
   * this server's copy of each one's browser profile and desktop goes, wherever it ran before (D-19).
   */
  async function sleepRemoved({ computerId, computerIds = [] } = {}) {
    for (const id of [...(computerId == null ? [] : [computerId]), ...computerIds].map(String)) {
      if (/^\d+$/u.test(id)) {
        await local.removed(id).catch((error) => console.warn(`Removing deleted chat ${id}'s computer here failed.`, error?.message));
      }
    }
  }

  /**
   * Hears each coding run that ends on this server, with the computer's chat and its leader (botPlaceOf):
   * `listener({ computerId, place, run })`. Returns a function that stops listening.
   */
  function onCodingEnd(listener) {
    codingListeners.add(listener);
    return () => codingListeners.delete(listener);
  }

  const startRecording = (computerId) => run("startRecording", computerId);

  const stopRecording = (computerId) => run("stopRecording", computerId);

  /** Lets this server's own browser connections through its port (D-68); returns a function that stops. */
  const attachBrowserBridge = (httpServer) => cdp.attach(httpServer);

  return Object.freeze({
    register,
    servers: records.servers,
    attachBrowserBridge,
    answer,
    status,
    subscribe,
    issueTicket,
    findScreen,
    screenshotData,
    sweepFiles,
    chatRemoved,
    chatsRemoved,
    takeOver: takeOvers.takeOver,
    handBack: takeOvers.handBack,
    pasted: takeOvers.pasted,
    noteSignIn: takeOvers.noteSignIn,
    wake,
    retry,
    sleep,
    markOff,
    sleepHome,
    reset,
    // Which of the chats given have a computer to reset.
    existing: records.existing,
    browse,
    tabs,
    startSignIn,
    act,
    fill,
    signInPage,
    endSignIn,
    screenshot,
    hold,
    open,
    botOpen,
    code,
    onCodingEnd,
    onHoldEnding: holdEnds.onHoldEnding,
    startRecording,
    stopRecording,
    shutdown
  });
}

/** Pure helpers the tests reach directly (rule 64). */
export const __testables = Object.freeze({ xtermCommand, browserFile, signInFolder, homeTimeZone, desktopApps });
