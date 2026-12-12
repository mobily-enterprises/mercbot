// Development only: where an awake bot computer's CPU goes while it waits, and how many awake computers this machine
// holds. Computers are woken as a server wakes them (computerManager.js with its real display, desktop, screen server,
// gVisor sandbox, Chrome, Puppeteer and Stagehand), and the CPU each part uses is read from /proc (each sandbox's sentry,
// its stub processes and gofer, Xvfb, x11vnc, the desktop and this process) and, inside the sandbox, from Chrome itself
// (SystemInfo.getProcessInfo: its browser, GPU, renderer and utility processes).
//
// One computer (the default): it opens each of MEASURE_PAGES, settles for SETTLE_SECONDS, and then nothing happens for
// MEASURE_SECONDS while it's measured, one table row a page (with MEASURE_TRACE=1, what Chrome did then, from its own
// trace). Someone watching its screen holds it awake meanwhile, as far as the manager knows. With MEASURE_ACTIVE=1 it's
// then measured in use, opening CAPACITY_PAGES one after another; with MEASURE_FREEZE=1 the screen then closes, the
// manager freezes it, it's measured frozen, and a call thaws it.
// MEASURE_COMPUTERS=N: a capacity curve. One computer more at each step, up to N: it wakes and opens the next of
// CAPACITY_PAGES; every awake computer takes a screenshot, one after another and then all at once; the machine is
// measured for MEASURE_SECONDS with all of them just used (none frozen), and, every FROZEN_EVERY steps and at the last,
// again once the manager has frozen them all. It stops at a wake that fails, a screenshot over 15 s, a computer lost, or
// less than 512 MiB of memory left; a page that fails to open is said, and the curve carries on.
//
// Settings: MERCBOT_TOOLS_DIR (gVisor and the toolbox), MERCBOT_GVISOR_PLATFORM (kvm to compare), MERCBOT_RUNSC (a
// wrapper giving runsc other flags), MEASURE_PLAIN=1 to run Chrome outside gVisor as a floor (MEASURE_CHROME names its
// program), MEASURE_SESSION=1 to give each computer its command-line session's sandbox as a server does, and the
// variants below (MEASURE_DROP, MEASURE_ADD, MEASURE_STAGEHAND=0).
// Usage: node scripts/measure-idle-computer.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createCdpBridge } from "../packages/computer/src/server/cdpBridge.js";
import { createComputerManager } from "../packages/computer/src/server/computerManager.js";
import { startDesktopSandbox } from "../packages/computer/src/server/desktopSandbox.js";
import { createShell } from "../packages/files/src/server/shell.js";
import { median } from "./evalMedian.mjs";

const PAGES = (process.env.MEASURE_PAGES ||
  "about:blank,https://en.wikipedia.org/wiki/Main_Page,https://news.ycombinator.com/,https://developer.mozilla.org/en-US/," +
  "https://www.python.org/,https://github.com/explore,https://www.bbc.com/news").split(",");
const CAPACITY_PAGES = (process.env.CAPACITY_PAGES ||
  "https://en.wikipedia.org/wiki/Computer,https://developer.mozilla.org/en-US/docs/Web/JavaScript,https://www.bbc.com/news," +
  "https://github.com/nodejs/node,https://news.ycombinator.com/,https://www.python.org/").split(",");
const SECONDS = Number(process.env.MEASURE_SECONDS) || 45;
const SETTLE = Number(process.env.SETTLE_SECONDS) || 15;
const COMPUTERS = Number(process.env.MEASURE_COMPUTERS) || 0;
const FROZEN_EVERY = Number(process.env.FROZEN_EVERY) || 4;
const PLAIN = process.env.MEASURE_PLAIN === "1";
const SESSION = process.env.MEASURE_SESSION === "1";
const TICK = 100;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const me = process.getuid();
const seconds = (ms) => (ms / 1000).toFixed(1);

/** Every process of this user: its name, arguments, parent and CPU ticks so far. */
function processes() {
  const found = new Map();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/u.test(name)) continue;
    try {
      if (statSync(`/proc/${name}`).uid !== me) continue;
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const close = stat.lastIndexOf(")");
      const fields = stat.slice(close + 2).split(" ");
      found.set(Number(name), {
        comm: stat.slice(stat.indexOf("(") + 1, close),
        args: readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").join(" "),
        ppid: Number(fields[1]),
        ticks: Number(fields[11]) + Number(fields[12])
      });
    } catch {
      // It ended while being read.
    }
  }
  return found;
}

/** The sandbox `pid` belongs to, by its sentry's or gofer's arguments, or by descending from a sentry: [kind, part]. */
function sandboxPart(table, pid, folders) {
  for (let at = pid, hops = 0; at > 1 && hops < 64; at = table.get(at)?.ppid ?? 0, hops += 1) {
    const args = table.get(at)?.args || "";
    const kind = folders.find(([, folder]) => args.includes(folder))?.[0];
    if (!kind) continue;
    if (/ boot /u.test(args)) return [kind, at === pid ? "sentry" : "stubs"];
    if (/ gofer /u.test(args) && at === pid) return [kind, "gofer"];
    return null;
  }
  return null;
}

/** The part of the computers a process is, or null for one that isn't theirs. */
function part(table, pid, folders) {
  const entry = table.get(pid);
  const sandbox = sandboxPart(table, pid, folders);
  if (sandbox) return sandbox.join(" ");
  if (pid === process.pid) return "server";
  let ours = false;
  for (let at = entry.ppid, hops = 0; at > 1 && hops < 64; at = table.get(at)?.ppid ?? 0, hops += 1) ours ||= at === process.pid;
  if (!ours) return null;
  if (/^Xvfb/u.test(entry.comm)) return "Xvfb";
  if (/^x11vnc/u.test(entry.comm)) return "x11vnc";
  if (/^(openbox|tint2|hsetroot)/u.test(entry.comm)) return "desktop";
  if (/chrome/u.test(entry.comm)) return "chrome";
  return `other ${entry.comm}`;
}

/** The machine's CPU time so far, in ticks: busy (not idle or waiting) and stolen. */
function machineTicks() {
  const cpu = readFileSync("/proc/stat", "utf8").split("\n")[0].trim().split(/\s+/u).slice(1).map(Number);
  return { all: cpu.reduce((sum, value) => sum + value, 0), idle: cpu[3] + cpu[4], steal: cpu[7] || 0 };
}

const pressure = () => {
  try {
    return Number(/some avg10=([\d.]+)/u.exec(readFileSync("/proc/pressure/cpu", "utf8"))?.[1]);
  } catch {
    return NaN;
  }
};
const memoryUsed = () => {
  const info = Object.fromEntries(readFileSync("/proc/meminfo", "utf8").split("\n").map((line) => line.split(/:\s+/u)).map(([k, v]) => [k, parseInt(v, 10)]));
  return { usedGiB: (info.MemTotal - info.MemAvailable) / 1048576, availableMiB: info.MemAvailable / 1024 };
};

/** Chrome's own processes' CPU seconds so far, by type, read over its remote control. */
async function chromeTimes(computerSession) {
  const { processInfo } = await computerSession.send("SystemInfo.getProcessInfo");
  const totals = {};
  for (const entry of processInfo) totals[entry.type] = (totals[entry.type] || 0) + entry.cpuTime;
  return totals;
}

const dir = await mkdtemp(path.join(os.tmpdir(), "mb-idle-"));
const server = http.createServer((request, response) => response.writeHead(404).end());
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const cdp = createCdpBridge();
cdp.listening(server.address());
const detach = cdp.attach(server);
const env = { ...process.env };
// Each computer's sandboxes' folders, which their processes' arguments name: [kind, folder].
const folders = [];
const boxes = new Map();

// Variants, to find a cost's cause: Chrome's flags changed (MEASURE_DROP: flags to leave out, by prefix, comma-separated;
// MEASURE_ADD: flags to add) and Stagehand left out (MEASURE_STAGEHAND=0: its extension and connection, Puppeteer kept).
const DROP = (process.env.MEASURE_DROP || "").split(",").filter(Boolean);
const ADD = (process.env.MEASURE_ADD || "").split(",").filter(Boolean);
const NO_STAGEHAND = process.env.MEASURE_STAGEHAND === "0";
if (NO_STAGEHAND) DROP.push("--load-extension");
const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

/** The browser program with MEASURE_DROP's flags left out and MEASURE_ADD's added, its own launcher edited too. */
async function edited(program, computerId) {
  if (!DROP.length && !ADD.length) return program;
  const script = path.join(dir, `chrome-${computerId}.sh`);
  await writeFile(script, `#!/bin/sh
for arg do
  shift
  case "$arg" in
${DROP.map((flag) => `    ${shellQuote(flag)}*) ;;`).join("\n")}
    *) set -- "$@" "$arg" ;;
  esac
done
exec ${shellQuote(program)} "$@" ${ADD.map(shellQuote).join(" ")}
`);
  await chmod(script, 0o755);
  const escape = (flag) => flag.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const own = readFileSync(program, "utf8");
  await writeFile(program, DROP.reduce((text, flag) => text.replace(new RegExp(` '?${escape(flag)}[^ ']*'?`, "gu"), ""), own));
  return script;
}

/** The same Chrome as the sandbox's, outside it: the floor. Its remote control as a Unix socket, as the sandbox's. */
async function plainBrowser(computerId) {
  const debugPort = await new Promise((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
  const launcher = path.join(dir, `plain-${computerId}.sh`);
  await writeFile(launcher, `#!/bin/sh\nexec ${shellQuote(process.env.MEASURE_CHROME)} --no-sandbox --test-type "$@"\n`);
  await chmod(launcher, 0o755);
  const socketPath = path.join(dir, `cdp-${computerId}.sock`);
  net.createServer((client) => {
    const upstream = net.connect(debugPort, "127.0.0.1");
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
    client.pipe(upstream).pipe(client);
  }).listen(socketPath);
  return { program: await edited(launcher, computerId), debugPort, cdpSocket: socketPath };
}

// Each computer's command-line session, as a server gives one to an awake computer with the command line (computers.js).
const shell = SESSION
  ? createShell({
    env,
    store: {
      prepare: async () => {
        const chat = path.join(dir, "chat");
        const shared = path.join(dir, "shared");
        await Promise.all([mkdir(chat, { recursive: true }), mkdir(shared, { recursive: true })]);
        return { chat, shared };
      },
      runsFolder: async (key) => mkdir(path.join(dir, `runs-${key}`), { recursive: true }).then(() => path.join(dir, `runs-${key}`)),
      work: { folder: async (key) => mkdir(path.join(dir, `work-${key}`), { recursive: true }).then(() => path.join(dir, `work-${key}`)) }
    },
    runs: {},
    meter: {},
    internet: { limits: null, forGateway: () => null }
  })
  : null;

const manager = createComputerManager({
  env,
  dataDir: path.join(dir, "data"),
  maxAwake: Math.max(COMPUTERS, 1) + 1,
  ...(NO_STAGEHAND ? {
    libraries: async () => ({
      Stagehand: { create: async () => ({ close: async () => {} }) },
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      puppeteer: (await import("puppeteer-core")).default
    })
  } : {}),
  changed: () => {},
  store: async () => "shot",
  state: { restore: async () => ({ cookies: [], url: "" }), save: async () => {}, snapshot: async () => "", forget: async () => {} },
  apps: {
    launchers: async (computerId) => {
      const session = await shell?.attach({ key: computerId, place: {} }).catch((error) => console.log(`(session: ${error.message})`));
      if (session?.runDir) folders.push(["session", session.runDir]);
      return [];
    },
    closed: async (computerId) => shell?.detach(computerId),
    command: async () => [],
    openNow: async () => [],
    openAgain: () => null
  },
  browser: async (computerId, options) => {
    if (PLAIN) return plainBrowser(computerId);
    const box = await startDesktopSandbox({ runtimeEnv: env, computerId, display: options.display, profile: options.profile, folders: null });
    boxes.set(computerId, box);
    folders.push(["desktop", path.dirname(path.dirname(box.chromeLog))]);
    return {
      program: await edited(box.chrome, computerId), debugPort: box.debugPort, cdpSocket: box.cdpSocket, chromeLog: box.chromeLog,
      ...(box.freeze ? { freeze: box.freeze, thaw: box.thaw } : {})
    };
  },
  cdp,
  coding: { running: () => false, stop: async () => {} },
  withTime: (_computerId, start) => start(),
  noted: () => {}
});

/** Measures the machine and the computers' parts for MEASURE_SECONDS (or `length` seconds). */
async function measureWindow(sessions = [], length = SECONDS) {
  const beforeChrome = await Promise.all(sessions.map((session) => chromeTimes(session).catch(() => null)));
  const before = processes();
  const machine0 = machineTicks();
  const started = Date.now();
  await wait(length * 1000);
  const took = (Date.now() - started) / 1000;
  const after = processes();
  const machine1 = machineTicks();
  const afterChrome = await Promise.all(sessions.map((session) => chromeTimes(session).catch(() => null)));
  const parts = {};
  for (const [pid, entry] of after) {
    const name = part(after, pid, folders);
    if (name) parts[name] = (parts[name] || 0) + (entry.ticks - (before.get(pid)?.ticks ?? 0)) / TICK / took;
  }
  const inside = {};
  afterChrome.forEach((times, index) => {
    for (const [type, value] of Object.entries(times || {})) {
      if (beforeChrome[index]) inside[type] = (inside[type] || 0) + (value - (beforeChrome[index][type] || 0)) / took;
    }
  });
  const all = machine1.all - machine0.all;
  return {
    computers: Object.values(parts).reduce((sum, value) => sum + value, 0),
    machine: ((all - (machine1.idle - machine0.idle)) / all) * os.cpus().length,
    stealPct: ((machine1.steal - machine0.steal) / all) * 100,
    parts,
    inside,
    load: Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]),
    pressure: pressure(),
    ...memoryUsed()
  };
}

const list = (object) => Object.entries(object).filter(([, value]) => value >= 0.005).sort((a, b) => b[1] - a[1])
  .map(([name, value]) => `${name} ${value.toFixed(2)}`).join(", ");

/**
 * What Chrome did for TRACE_SECONDS on the page in front, from its own trace: frames drawn, and the main thread's and
 * compositor's work by kind and by script, in milliseconds a second.
 */
async function traceSummary(page) {
  const length = Number(process.env.TRACE_SECONDS) || 5;
  await page.tracing.start({
    categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame",
      "v8.execute", "toplevel", "viz", "cc", "gpu", "netlog", "disabled-by-default-network"]
  });
  await wait(length * 1000);
  const events = JSON.parse(Buffer.from(await page.tracing.stop()).toString("utf8")).traceEvents || [];
  const byName = {};
  const byScript = {};
  for (const event of events) {
    if (event.ph !== "X" || !event.dur) continue;
    byName[event.name] = (byName[event.name] || 0) + event.dur / 1000 / length;
    const data = event.args?.data || {};
    if (["FunctionCall", "TimerFire", "FireAnimationFrame", "EvaluateScript", "EventDispatch", "FireIdleCallback"].includes(event.name)) {
      const where = `${event.name} ${String(data.url || data.functionName || data.type || "").slice(0, 90)}`;
      byScript[where] = (byScript[where] || 0) + event.dur / 1000 / length;
    }
  }
  const count = (name) => (events.filter((event) => event.name === name).length / length).toFixed(1);
  const top = (object, n) => Object.entries(object).sort((a, b) => b[1] - a[1]).slice(0, n)
    .filter(([, value]) => value >= 0.05).map(([name, value]) => `${name} ${value.toFixed(1)}`).join("; ");
  console.log(`(trace, a second: ${count("BeginFrame")} BeginFrame, ${count("DrawFrame")} DrawFrame, ${count("Commit")} Commit, ` +
    `${count("Paint")} Paint, ${count("TimerFire")} TimerFire, ${count("FireAnimationFrame")} FireAnimationFrame, ` +
    `${count("ResourceSendRequest")} ResourceSendRequest)`);
  console.log(`(trace, ms a second by kind: ${top(byName, 14)})`);
  console.log(`(trace, ms a second by script: ${top(byScript, 8)})`);
}

/** Whether every one of `computerIds`' sandboxes is paused, as runsc records it. */
function allPaused(computerIds) {
  return computerIds.every((computerId) => {
    const box = boxes.get(computerId);
    if (!box) return false;
    const state = path.join(path.dirname(path.dirname(box.chromeLog)), "state");
    try {
      return readdirSync(state).filter((name) => name.endsWith(".state"))
        .some((name) => JSON.parse(readFileSync(path.join(state, name), "utf8")).status === "paused");
    } catch {
      return false;
    }
  });
}

async function waitFrozen(computerIds) {
  const since = Date.now();
  while (!allPaused(computerIds) && Date.now() - since < 180000) await wait(1000);
  return { frozen: allPaused(computerIds), after: Date.now() - since };
}

const platform = PLAIN ? "none (Chrome outside gVisor)" : env.MERCBOT_GVISOR_PLATFORM || "systrap";
console.log(`gVisor platform: ${platform}; runsc ${env.MERCBOT_RUNSC || "(tools)"}; ${os.cpus().length} CPUs, ` +
  `${(os.totalmem() / 1024 ** 3).toFixed(1)} GiB; ${SESSION ? "with" : "without"} command-line sessions; ` +
  `drop [${DROP.join(" ")}] add [${ADD.join(" ")}]; window ${SECONDS} s`);
const results = [];

async function profile() {
  console.log("| Page | vCPU, computer | Machine busy, vCPU | By part (host processes) | Inside Chrome (its own accounting) | Load / steal |");
  console.log("|---|---|---|---|---|---|");
  const t0 = Date.now();
  const computer = await manager.wake("1");
  console.log(`(woken in ${seconds(Date.now() - t0)} s)`);
  // Someone watching its screen, as far as the manager knows, so it isn't frozen while each page is measured awake.
  const watched = await manager.screen("1");
  watched.opened();
  const row = (label, measured) => console.log(`| ${label} | ${measured.computers.toFixed(2)} | ${measured.machine.toFixed(2)} | ` +
    `${list(measured.parts)} | ${list(measured.inside)} | ${measured.load} / ${measured.stealPct.toFixed(0)} % |`);
  for (const page of PAGES) {
    if (page !== "about:blank") {
      const opened = Date.now();
      await manager.browse("1", page).catch((error) => console.log(`(${page}: ${error.message})`));
      console.log(`(${page} opened in ${seconds(Date.now() - opened)} s)`);
    }
    await wait(SETTLE * 1000);
    const measured = await measureWindow([computer.cdp]);
    results.push({ page, ...measured });
    row(page, measured);
    if (process.env.MEASURE_TRACE === "1") await traceSummary(computer.page).catch((error) => console.log(`(trace: ${error.message})`));
  }
  if (process.env.MEASURE_ACTIVE === "1") {
    // In use: for the window, the computer opens one page after another, as a bot browsing does, with a screenshot after
    // each; the window's CPU, and how many pages it got through.
    let opened = 0;
    let stop = false;
    const browsing = (async () => {
      for (let index = 0; !stop; index += 1) {
        await manager.browse("1", CAPACITY_PAGES[index % CAPACITY_PAGES.length]).catch(() => {});
        await manager.screenshot("1").catch(() => {});
        opened += 1;
      }
    })();
    const measured = await measureWindow([computer.cdp]);
    stop = true;
    await browsing;
    results.push({ page: "active", opened, ...measured });
    row(`in use: ${opened} pages opened, a screenshot after each`, measured);
  }
  watched.closed();
  if (process.env.MEASURE_FREEZE === "1" && !PLAIN) {
    const { frozen, after } = await waitFrozen(["1"]);
    console.log(`(frozen: ${frozen}, ${seconds(after)} s after the screen closed)`);
    const measured = await measureWindow([], 30);
    results.push({ page: "frozen", ...measured });
    row(`${PAGES.at(-1)}, frozen`, measured);
    const thawing = Date.now();
    const shot = await manager.screenshot("1").catch((error) => `failed: ${error.message}`);
    console.log(`(a call thawed it: screenshot ${shot} in ${seconds(Date.now() - thawing)} s; paused now: ${allPaused(["1"])})`);
  }
}

async function capacity() {
  console.log("| Awake | Memory used | vCPU, just used | vCPU, frozen | Load | Pressure, just used / frozen | Wake | Page open | " +
    "Screenshot median / max | All at once |");
  console.log("|---|---|---|---|---|---|---|---|---|---|");
  const awake = [];
  for (let n = 1; n <= COMPUTERS; n += 1) {
    const computerId = String(n);
    const page = CAPACITY_PAGES[(n - 1) % CAPACITY_PAGES.length];
    let started = Date.now();
    try {
      await manager.wake(computerId);
    } catch (error) {
      console.log(`(stopped: wake ${n} failed after ${seconds(Date.now() - started)} s: ${error.message})`);
      break;
    }
    const wakeMs = Date.now() - started;
    awake.push(computerId);
    started = Date.now();
    const openError = await manager.browse(computerId, page).then(() => "", (error) => error.message);
    const openMs = Date.now() - started;
    const shots = [];
    for (const one of awake) {
      started = Date.now();
      await manager.screenshot(one).catch(() => {});
      shots.push(Date.now() - started);
    }
    started = Date.now();
    await Promise.all(awake.map((one) => manager.screenshot(one).catch(() => {})));
    const burstMs = Date.now() - started;
    const used = await measureWindow();
    let frozen = null;
    if (n % FROZEN_EVERY === 0 || n === COMPUTERS) {
      const { frozen: all, after } = await waitFrozen(awake);
      if (!all) console.log(`(not all frozen ${seconds(after)} s after their last use)`);
      frozen = await measureWindow([], 30);
    }
    const lost = awake.filter((one) => manager.status(one).state !== "awake");
    results.push({ n, page, wakeMs, openMs, openError, shots, burstMs, used, frozen, lost });
    console.log(`| ${n} | ${used.usedGiB.toFixed(1)} GiB | ${used.machine.toFixed(2)} (computers ${used.computers.toFixed(2)}) | ` +
      `${frozen ? `${frozen.machine.toFixed(2)} (computers ${frozen.computers.toFixed(2)}), ${frozen.usedGiB.toFixed(1)} GiB` : ""} | ` +
      `${used.load} | ${used.pressure} %${frozen ? ` / ${frozen.pressure} %` : ""} | ${seconds(wakeMs)} s | ` +
      `${openError ? `failed: ${openError}` : `${seconds(openMs)} s`} | ${seconds(median(shots))} / ${seconds(Math.max(...shots))} s | ` +
      `${seconds(burstMs)} s |`);
    if (openError) console.log(`(page ${page} didn't open; carrying on, as the step's other measures stand)`);
    if (lost.length) { console.log(`(stopped: computers lost: ${lost.join(", ")})`); break; }
    if (Math.max(...shots, burstMs) > 15000) { console.log("(stopped: a screenshot took over 15 s)"); break; }
    if (Math.min(used.availableMiB, frozen?.availableMiB ?? Infinity) < 512) { console.log("(stopped: under 512 MiB of memory left)"); break; }
  }
}

try {
  await (COMPUTERS ? capacity() : profile());
} finally {
  await manager.shutdown().catch((error) => console.log(`shutdown: ${error.message}`));
  for (const box of boxes.values()) await box.stop().catch(() => {});
  detach();
  server.close();
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
console.log(`JSON ${JSON.stringify(results)}`);
process.exit(0);
