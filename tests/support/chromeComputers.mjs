import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { chromium } from "@playwright/test";
import puppeteer from "puppeteer-core";
import { createBrowserState } from "../../packages/computer/src/server/browserState.js";
import { createCdpBridge } from "../../packages/computer/src/server/cdpBridge.js";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { program } from "../../packages/computer/src/server/desktop.js";
import { shellAvailable, toolsDir } from "../../packages/files/src/server/gvisor.js";
import { freePort } from "./freePort.mjs";
import { testServerEnv } from "./testEnv.mjs";
import { sealedValuesFor } from "./sealedValues.mjs";

// A bot's computer woken on servers of its own with a real Chromium (D-19, the restoredTabsChrome tests): each server is
// a computer manager waking it as on a server (a real Xvfb, x11vnc and Chromium drawing on its display, in place of the
// gVisor sandbox; Stagehand, which needs AI, is a stand-in that finds an element by its label, and whose act asks its
// model, its fixed prompt first, as Stagehand's extension does, over the connection the wake opened), and they share one
// volume and one record of the saved browser (browserState.js, as the computers' records keep it). The person opens
// tabs through a connection of their own to Chrome, as the live view's keyboard and mouse would. x11vnc is
// MERCBOT_X11VNC's, else the one on PATH or in the tools.

const XVFB = process.env.MERCBOT_XVFB || program(process.env, "Xvfb");
const X11VNC = process.env.MERCBOT_X11VNC || program(process.env, "x11vnc");
const CHROMIUM = chromium.executablePath();
export const missing = !XVFB ? "Xvfb isn't installed" : !X11VNC ? "x11vnc isn't installed"
  : !existsSync(CHROMIUM) ? "Playwright's Chromium isn't installed (npx playwright install chromium)" : "";
// A machine with the bots' toolbox (gVisor, npm run tools:install) is set up to run bots' computers, as Vibe64's test
// machines are (README, "Toolbox tests"), and has their Chrome's parts too: there, one missing fails every Chrome test
// file, naming it, rather than letting its tests skip. Elsewhere (the daily CI run), each test skips saying what's missing.
if (missing && shellAvailable(process.env)) {
  throw new Error(`${missing}, on a machine set up to run bots' computers (its toolbox, ${toolsDir(process.env)}, has gVisor): ` +
    "the Chrome tests run here, so install it (README, \"Toolbox tests\").");
}
export const BOT = "41";

/**
 * A site on this machine: each page is titled with its address, and /shop/ sets a cookie. A page is the same at any query
 * (/compose?typing), so each test sharing a Chrome opens a page of its own.
 */
export async function standInSite(context) {
  const site = createServer((request, response) => {
    const headers = { "content-type": "text/html" };
    const { pathname } = new URL(request.url, "http://site");
    if (pathname === "/shop/") headers["set-cookie"] = "cart=3; Path=/; Max-Age=86400";
    // A composer: a plain box, a rich one (contenteditable, as social sites' are) and a one-line field.
    const compose = '<textarea aria-label="Plain box" rows="12" cols="60"></textarea><div contenteditable="true" aria-label="Rich box" ' +
      'style="min-height:200px;border:1px solid"></div><input aria-label="Title field"><p aria-label="Some words">Not a box</p>' +
      // A file field, and a button that opens a hidden one's picker, as social sites' "Add photo" does.
      '<input type="file" id="photo" aria-label="Photo field"><input type="file" id="hidden" style="display:none">' +
      '<button aria-label="Add photo" onclick="document.getElementById(\'hidden\').click()">Add photo</button>';
    // A long page: 1,000 numbered lines, about 20,000 characters.
    const long = Array.from({ length: 1000 }, (_, line) => `<p>Line ${String(line + 1).padStart(4, "0")} of the long page.</p>`).join("");
    // A page that asks "Leave site?" when it's left with something typed in it, as a social site's composer does.
    const leave = '<textarea aria-label="Post box"></textarea><script>addEventListener("beforeunload", (event) => { ' +
      'if (document.querySelector("textarea").value) { event.preventDefault(); event.returnValue = ""; } });</script>';
    // A sign-in: an email, a password and a card's number, which the person types while they teach.
    const login = '<input aria-label="Email" name="email"><input type="password" aria-label="Password" name="pw">' +
      '<input aria-label="Card number" name="card"><button aria-label="Sign in">Sign in</button>';
    const extra = { "/compose": compose, "/long": long, "/leave": leave, "/login": login }[pathname] || "";
    response.writeHead(200, headers).end(`<!doctype html><title>${request.url}</title><h1>${request.url}</h1>${extra}`);
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => site.close(resolve)));
  return `http://127.0.0.1:${site.address().port}`;
}

/**
 * Stagehand's connection to its extension in the browser, opened as the computer wakes (`localBrowser.connect`): the
 * extension's requests reach Stagehand on it, its model's calls among them (Stagehand's `llm.generate`), so each is
 * answered where a real connection's data arrives, in the async context the wake opened it in. A loopback connection
 * that sends back what it's sent stands in for the extension.
 */
async function extensionConnection() {
  const extension = net.createServer((socket) => socket.pipe(socket));
  await new Promise((resolve) => extension.listen(0, "127.0.0.1", resolve));
  const socket = net.connect(extension.address().port, "127.0.0.1");
  await new Promise((resolve, reject) => socket.once("connect", resolve).once("error", reject));
  return {
    socket,
    close: async () => {
      socket.destroy();
      await new Promise((resolve) => extension.close(resolve));
    }
  };
}

// The fixed prompt Stagehand's act sends its model before the step, the same in every home (stagehandModel.js routes its
// steps under a key of their own by it, D-274).
const STAGEHAND_ACT = "You are helping the user automate the browser by finding elements based on what action the user wants to take on the page.";

/**
 * Stagehand, standing in: `observe` finds the element whose label is the instruction, and `act` has the extension ask
 * Stagehand's model for the step, over the browser's connection (extensionConnection), as Stagehand v4 does; the step
 * says what the model answered.
 */
function standInStagehand({ browser, model }) {
  const waiting = new Map();
  let asked = 0;
  let unread = "";
  browser.socket?.on("data", (chunk) => {
    const lines = `${unread}${chunk}`.split("\n");
    unread = lines.pop();
    for (const line of lines) {
      const { id, instruction } = JSON.parse(line);
      const settle = waiting.get(id);
      waiting.delete(id);
      Promise.resolve()
        .then(() => model.generate({ systemPrompt: STAGEHAND_ACT, messages: [{ role: "user", content: [{ type: "text", text: instruction }] }] }))
        .then((answer) => settle.resolve({ success: true, message: answer.content.map((block) => block.text || "").join("") }), settle.reject);
    }
  });
  const ask = (instruction) => new Promise((resolve, reject) => {
    asked += 1;
    waiting.set(asked, { resolve, reject });
    browser.socket.write(`${JSON.stringify({ id: asked, instruction })}\n`);
  });
  return {
    close: async () => {},
    observe: async (instruction) => ({ data: [{ selector: `xpath=//*[@aria-label=${JSON.stringify(instruction)}]` }] }),
    act: (instruction) => ask(instruction)
  };
}

/**
 * Servers that wake the bot's computer, sharing a volume and a saved browser's record; and the person's connection.
 * `onSocket`: as on a server listening on a Unix socket (D-268), Chrome's remote control is a Unix socket (as the
 * sandbox's /io/cdp.sock is), reached through Mercbot's own bridge, and Stagehand's connection is Node's own WebSocket to
 * the address the bridge gives, which asks the browser its version (`stagehandSaw`). `env`: settings each server has
 * besides its machine's (the stand-in model's address, for Stagehand's). `stagehands` gets each Stagehand made. `starts`:
 * where each server's starts are claimed and their phases told (D-280, computerStarts.js), unrecorded without it. `store`:
 * where a computer's pictures are kept (each answered "shot" without it).
 */
export async function servers(context, { onSocket = false, env = {}, starts = undefined, store = async () => "shot" } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-tabs-"));
  const volume = path.join(dir, "volume");
  await mkdir(volume);
  // The bot's browser: Playwright's Chromium, headful on the computer's display, as desktopSandbox.js's chrome.sh starts it.
  // Without the computer's sandbox and gateway it would reach the internet (its New Tab page fetches from Google), so no
  // name resolves but this machine's: the tests' network guard keeps Node processes the same way.
  const launcher = path.join(dir, "chrome.sh");
  const onlyThisMachine = "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1";
  await writeFile(launcher, `#!/bin/sh\nexec '${CHROMIUM}' --no-sandbox --hide-crash-restore-bubble '${onlyThisMachine}' "$@"\n`);
  await chmod(launcher, 0o755);
  const row = { saved: null };
  // One Vault key, the server's, for its env and its sealed values.
  const vault = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const kept = createBrowserState({
    records: {
      saveBrowser: async (_computerId, changes) => {
        const before = row.saved;
        row.saved = { ...row.saved, ...changes };
        return { before, saved: row.saved };
      },
      savedBrowser: async () => row.saved
    },
    env: vault,
    folderOf: async () => volume,
    settle: async () => {},
    sealed: sealedValuesFor(vault)
  });
  // Each snapshot taken is told, so a test waits for the one it moved the clock for.
  const taken = [];
  const state = {
    ...kept,
    snapshot: async (...args) => {
      try {
        return await kept.snapshot(...args);
      } finally {
        taken.shift()?.();
      }
    }
  };
  const ports = [];
  const managers = [];
  const people = [];
  const forwards = [];
  const stagehandSaw = [];
  const stagehands = [];
  context.after(async () => {
    for (const person of people) await person.disconnect().catch(() => {});
    await Promise.all(managers.map((manager) => manager.shutdown()));
    await Promise.all(forwards.map((forward) => new Promise((resolve) => forward.close(resolve))));
    await rm(dir, { recursive: true, force: true });
  });
  /** Chrome's remote control at `port`, offered as a Unix socket, as the computer's sandbox offers it. */
  async function socketFor(port) {
    const socketPath = path.join(dir, `cdp-${port}.sock`);
    const forward = net.createServer((client) => {
      const upstream = net.connect(port, "127.0.0.1");
      for (const [from, to] of [[client, upstream], [upstream, client]]) {
        from.on("error", () => to.destroy());
        from.pipe(to);
      }
    });
    await new Promise((resolve) => forward.listen(socketPath, resolve));
    forwards.push(forward);
    return socketPath;
  }
  /** Stagehand's connection, on a socket: Node's own WebSocket at the bridge's address, asked the browser's version. */
  async function connectAsStagehand({ cdpUrl }) {
    const ws = new globalThis.WebSocket(cdpUrl);
    const version = await new Promise((resolve, reject) => {
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Browser.getVersion" }));
      ws.onmessage = (event) => resolve(JSON.parse(String(event.data)).result?.product);
      ws.onerror = () => reject(new Error("Stagehand's WebSocket didn't reach the browser."));
    });
    stagehandSaw.push(version);
    return { close: async () => ws.close() };
  }
  return {
    /** A server of its own, with its own folder for the computers it runs. */
    server(name) {
      const manager = createComputerManager({
        env: { ...testServerEnv(), MERCBOT_XVFB: XVFB, MERCBOT_X11VNC: X11VNC, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), ...env },
        dataDir: path.join(dir, name),
        changed: () => {},
        store,
        state,
        apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
        browser: async () => {
          const port = await freePort();
          ports.push(port);
          return { program: launcher, debugPort: port, cdpSocket: onSocket ? await socketFor(port) : String(port) };
        },
        cdp: onSocket ? socketBridge() : {
          route: (port) => ({
            browserUrl: async () => (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl,
            close: () => {}
          })
        },
        coding: { running: () => false, stop: async () => {} },
        withTime: (_computerId, start) => start(),
        noted: () => {},
        starts,
        // The computer's files, which its sandbox shows its browser at /files, are in the test's folder.
        fileForBrowser: (_computerId, file) => path.join(dir, "files", file.slice("/files/".length)),
        libraries: async () => ({
          Stagehand: {
            create: async (options) => {
              const made = standInStagehand(options);
              stagehands.push(made);
              return made;
            }
          },
          localBrowser: { connect: onSocket ? connectAsStagehand : extensionConnection },
          puppeteer
        })
      });
      managers.push(manager);
      return manager;
    },
    /** The person's own connection to the Chrome started last. */
    async person() {
      const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${ports.at(-1)}`, defaultViewport: null });
      people.push(browser);
      return browser;
    },
    /** Resolves once the next snapshot has been taken, and fails if none is within 10 seconds. */
    nextSnapshot: () => new Promise((resolve, reject) => {
      const none = setTimeout(() => reject(new Error("No snapshot was taken within 10 seconds.")), 10000);
      taken.push(() => {
        clearTimeout(none);
        resolve();
      });
    }),
    folderOf: (name) => path.join(dir, name),
    stagehandSaw,
    stagehands
  };
}

/** Mercbot's own bridge, on a server listening on a Unix socket (D-268). */
function socketBridge() {
  const bridge = createCdpBridge();
  bridge.listening("/run/mercbot/mercbot.sock");
  return bridge;
}

/**
 * For a file whose tests share one Chrome, as none needs a fresh one: the stand-in site and the servers, the first one's
 * computer (`computer`) awake, all released once the file's tests end. Waking it here, as the file loads, keeps the launch
 * out of the first test's time.
 */
export async function chromeForFile() {
  const context = { after };
  const site = await standInSite(context);
  const shared = await servers(context);
  const computer = shared.server("first");
  await computer.wake(BOT);
  return { site, computer, ...shared };
}

/** The web tabs open in `browser`, each window's paths in order of path, the windows in order of their first. */
export async function windowsOf(browser, site) {
  const cdp = await browser.target().createCDPSession();
  const { targetInfos } = await cdp.send("Target.getTargets");
  const windows = new Map();
  for (const { targetId, type, url } of targetInfos) {
    if (type !== "page" || !url.startsWith(site)) continue;
    const { windowId } = await cdp.send("Browser.getWindowForTarget", { targetId });
    windows.set(windowId, [...(windows.get(windowId) || []), url.slice(site.length)]);
  }
  await cdp.detach();
  return [...windows.values()].map((paths) => paths.toSorted()).toSorted((a, b) => a[0].localeCompare(b[0]));
}

/** The person opens `address` in the tab in front. */
export async function openHere(browser, address) {
  const [tab] = (await browser.pages()).filter((page) => !page.url().startsWith("chrome-extension:"));
  await tab.goto(address, { waitUntil: "load" });
}

/** The person opens `address` in a new tab of the window in front, or in a new window. */
export async function openTab(browser, address, { newWindow = false } = {}) {
  if (!newWindow) return (await browser.newPage()).goto(address, { waitUntil: "load" });
  const opened = browser.waitForTarget((target) => target.url() === address);
  await (await browser.target().createCDPSession()).send("Target.createTarget", { url: address, newWindow: true });
  return (await (await opened).page()).waitForFunction("document.readyState === 'complete'");
}
