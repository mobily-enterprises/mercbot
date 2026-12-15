import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";
import puppeteer, { type Browser } from "puppeteer-core";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { attachVncBridge } from "../../packages/computer/src/server/vncBridge.js";
import { program } from "../../packages/computer/src/server/desktop.js";
import { freePort } from "../support/freePort.mjs";
import { hostingSkip } from "../support/hostingSkip.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A paste typed on a chat's computer (D-282: the way a paste goes when another window is in front of the computer's
// browser; one into the browser itself is tests/server/computerPasteChrome.test.js), on a real computer as
// live-screen.spec.ts wakes one: a real Xvfb, x11vnc and a real Chromium as the bot's browser, behind the server's VNC
// relay (vncBridge.js) as the person in control's screen. The person's page is noVNC driving the screen, with Mercbot's
// own paste code (src/components/mercbot/computerPaste.js, served as it is): Paste reads what the person copied (the
// page may read the clipboard, as the person allowed it) and types it on the computer. The bot's page holds a text field with the focus; what arrives there is read back through
// the bot's browser. Plain text, line ends included, arrives exactly; what the computer can't type is left out, as the
// person was told before it was sent. At 1280 and 390 px.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/computer-paste.spec.ts

// Found as Mercbot finds them on a server (desktop.js program): in the tools' desktop, else on PATH.
const XVFB = process.env.MERCBOT_XVFB || program(process.env, "Xvfb") || "";
const X11VNC = process.env.MERCBOT_X11VNC || program(process.env, "x11vnc") || "";
const MISSING = [["Xvfb", XVFB], ["x11vnc", X11VNC]].filter(([, found]) => !found).map(([name]) => name);
// A machine without them and without the bots' toolbox skips, saying so loudly (CI installs them, so runs it); one
// with the toolbox runs it, and fails in beforeAll naming what's missing.
const SKIP = hostingSkip(MISSING);
test.skip(Boolean(SKIP), String(SKIP));
const COMPUTER = "32";
const NOVNC = path.resolve("node_modules/@novnc/novnc");
const PASTE_CODE = path.resolve("src/components/mercbot/computerPaste.js");

/** The bot's page: one text field, filling the window. */
const field = `<!doctype html><html><body style="margin:0"><textarea id="field" style="position:fixed;inset:0;font-size:20px"></textarea></body></html>`;

/** The person's page: noVNC driving the computer's screen, and a Paste that types what they copied. */
const viewer = `<!doctype html><html><body style="margin:0"><button id="paste">Paste</button><div id="screen" style="width:100%;height:600px"></div>
<script type="module">
import RFB from "/novnc/core/rfb.js";
import { readPaste, typeOn } from "/paste/computerPaste.js";
const ticket = new URLSearchParams(location.search).get("ticket");
const rfb = new RFB(document.getElementById("screen"), "ws://" + location.host + "/api/computer-vnc?ticket=" + ticket, { wsProtocols: ["binary"] });
rfb.scaleViewport = true;
window.screenState = "connecting";
rfb.addEventListener("connect", () => { window.screenState = "connected"; });
document.getElementById("paste").addEventListener("click", async () => typeOn(rfb, readPaste(await navigator.clipboard.readText(), { typed: true }).text));
</script></body></html>`;

let dir = "";
let server: Server | undefined;
let closeBridge: (() => void) | undefined;
let manager: ReturnType<typeof createComputerManager> | undefined;
let debugPort = 0;
let site = "";
const tickets = new Set<string>();

test.beforeAll(async () => {
  // A hosting requirement (README → Hosting requirements): a machine with the toolbox but without it fails here, naming what it lacks.
  if (MISSING.length) throw new Error(`${MISSING.join(" and ")} isn't installed (README → Hosting requirements): not in the tools' desktop nor on PATH, nor MERCBOT_XVFB or MERCBOT_X11VNC`);
  dir = await mkdtemp(path.join(os.tmpdir(), "mercbot-computer-paste-"));
  const launcher = path.join(dir, "chrome.sh");
  await writeFile(launcher, `#!/bin/sh\nexec '${chromium.executablePath()}' --no-sandbox "$@"\n`);
  await chmod(launcher, 0o755);
  server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url || "/", "http://localhost");
    const file = path.join(NOVNC, pathname.replace(/^\/novnc\//u, ""));
    if (pathname.startsWith("/novnc/") && file.startsWith(`${NOVNC}/`) && existsSync(file)) {
      response.writeHead(200, { "content-type": "text/javascript" }).end(await readFile(file));
    } else if (pathname === "/paste/computerPaste.js") {
      response.writeHead(200, { "content-type": "text/javascript" }).end(await readFile(PASTE_CODE));
    } else {
      const html = { "/bot/field": field, "/viewer": viewer }[pathname];
      response.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(html || "");
    }
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  manager = createComputerManager({
    env: { ...testServerEnv(), MERCBOT_XVFB: XVFB, MERCBOT_X11VNC: X11VNC, MERCBOT_TOOLS_DIR: path.join(dir, "tools") },
    dataDir: path.join(dir, "data"),
    changed: () => {},
    store: async () => "shot",
    state: { restore: async () => ({ cookies: [], url: "" }), save: async () => {}, snapshot: async () => "", forget: async () => {} },
    apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
    browser: async () => {
      debugPort = await freePort();
      return { program: launcher, debugPort, cdpSocket: String(debugPort) };
    },
    cdp: {
      route: (port: string) => ({
        browserUrl: async () => (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl,
        close: () => {}
      })
    },
    coding: { running: () => false, stop: async () => {} },
    withTime: (_computerId: string, start: () => Promise<unknown>) => start(),
    noted: () => {},
    libraries: async () => ({
      Stagehand: { create: async () => ({ close: async () => {} }) },
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      puppeteer
    })
  });
  // The person in control's screen: its one-time ticket drives the computer (computers.js findScreen).
  closeBridge = attachVncBridge(server, {
    findScreen: async (ticket: string) => (tickets.delete(ticket)
      ? { ...(await manager!.screen(COMPUTER))!, viewOnly: false, controlEnds: () => () => {} }
      : null)
  });
  await manager.wake(COMPUTER);
  await manager.browse(COMPUTER, `${site}/bot/field`);
});

test.afterAll(async () => {
  await manager?.shutdown();
  closeBridge?.();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** The bot's text field: `empty()` empties and focuses it, `value()` reads what's in it. */
async function botField() {
  const browser: Browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null });
  const tab = (await browser.pages()).find((page) => page.url() === `${site}/bot/field`)!;
  await tab.bringToFront();
  return {
    empty: () => tab.evaluate(() => {
      const textarea = document.getElementById("field") as HTMLTextAreaElement;
      textarea.value = "";
      textarea.focus();
    }),
    value: () => tab.evaluate(() => (document.getElementById("field") as HTMLTextAreaElement).value),
    done: () => browser.disconnect()
  };
}

/** The person copies `text` and taps Paste. */
async function pasteCopied(page: Page, text: string) {
  await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
  await page.getByRole("button", { name: "Paste" }).click();
}

for (const width of [1280, 390]) {
  test(`at ${width} px, a typed paste types plain text on the computer exactly, line ends included, and leaves out only what it can't type`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: site });
    const ticket = `paste-${width}`;
    tickets.add(ticket);
    await page.goto(`${site}/viewer?ticket=${ticket}`);
    await expect.poll(() => page.evaluate(() => (window as unknown as { screenState: string }).screenState)).toBe("connected");
    const bot = await botField();
    try {
      await bot.empty();
      const plain = `Order #4521: 3 x "Blue" mugs @ $12.50 = $37.50\nShip to 10 Downing St, London (by ${width}px)\nThanks!`;
      await pasteCopied(page, plain);
      await expect.poll(bot.value).toBe(plain);

      await bot.empty();
      await pasteCopied(page, "Café menu 😀 Ελλάδα ok");
      await expect.poll(bot.value).toBe("Caf menu   ok");
    } finally {
      await bot.done();
    }
  });
}
