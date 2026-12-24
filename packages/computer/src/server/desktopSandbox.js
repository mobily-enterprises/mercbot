import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PROXY_ENV, sandboxGateway } from "@local/files/gateway";
import {
  DESKTOP_GRAPHICS, databaseMounts, folderMount, runCommand, runsc, sandboxUser, storeMounts, toolboxRoot, toolsDir, writeBundle
} from "@local/files/gvisor";
import { programEnv } from "./programEnv.js";
import { quote } from "./shellQuote.js";

const run = promisify(execFile);
const STAGEHAND_EXTENSION = path.join(path.dirname(fileURLToPath(import.meta.resolve("@browserbasehq/stagehand"))), "extension");
const runscPath = (env) => env.MERCBOT_RUNSC || path.join(toolsDir(env), "bin", "runsc");
// The browser's remote-control port inside the sandbox, where it has a network of its own, so the
// same number serves every computer and never takes a port of this server.
const CHROME_DEBUG_PORT = 9222;

/**
 * The mount of a computer's own display's socket (Xvfb's /tmp/.X11-unix/X<display>, made before its sandbox starts), at
 * the same path in its sandbox, and of nothing else of that folder: every computer's display is a socket there, and Xvfb
 * asks a program on the same machine for no key, so a program in one computer's sandbox (a page that broke out of
 * Chrome, a document an office app opened) given the whole folder could read another chat's screen, another home's
 * included, and type and click on it. Only read, nothing in it starts, and a host's /tmp may forbid programs (D-86).
 * None while the display has no socket, or for a display that isn't a display's number: the sandbox has no display then.
 */
export function displayMounts(display) {
  if (!Number.isSafeInteger(display) || display < 0) return [];
  const socket = `/tmp/.X11-unix/X${display}`;
  return existsSync(socket) ? [folderMount(socket, socket, { readonly: true, exec: false })] : [];
}

/** Whether `zone` is a time zone this machine knows by its IANA name ("Europe/Rome"). */
function knownZone(zone) {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: String(zone) });
    return true;
  } catch {
    return false;
  }
}

/** The `TZ` a computer's desktop programs run in: its home's `zone`, UTC for none or a name that isn't a time zone. */
export const desktopZone = (zone) => (knownZone(zone) ? zone : "UTC");

/**
 * What every program on a computer's desktop runs with: its home folder and display, the proxy, and the time zone of
 * the home the computer is in (D-310: `TZ`, which Chrome's pages read as theirs, as a person's browser has its own
 * place's), UTC for a home with none or with a name that isn't a time zone. Taken as the sandbox starts, so a home whose
 * zone changes has it on its computers' next start. The programs' own settings, data, state and cache (the XDG folders:
 * Chrome's certificate store and crash reporter, sound settings) are the sandbox's, in its /tmp, never the chat's files
 * that are its home (D-25, amended 2026-12-21): those are the home's files, in Google Drive too. The office apps keep
 * theirs in the chat's .apps folder (openApps.js OPEN_CHECKED).
 */
const desktopEnv = ({ home, display, timeZone }) => [
  "PATH=/usr/local/bin:/usr/bin:/bin",
  `HOME=${home}`, `DISPLAY=:${display}`, "LANG=C.UTF-8", "LC_ALL=C.UTF-8", `TZ=${desktopZone(timeZone)}`,
  "XDG_CACHE_HOME=/tmp/.cache", "XDG_CONFIG_HOME=/tmp/.config", "XDG_DATA_HOME=/tmp/.local/share", "XDG_STATE_HOME=/tmp/.local/state",
  ...PROXY_ENV,
  `VK_ICD_FILENAMES=${DESKTOP_GRAPHICS.vulkan}`, `__EGL_VENDOR_LIBRARY_FILENAMES=${DESKTOP_GRAPHICS.egl}`
];
/**
 * The browser's own switches in the sandbox (D-310): Chrome's sandbox off, as gVisor is the sandbox and Chrome's can't
 * run inside it; `--test-type` only so Chrome shows no "unsupported command-line flag" bar for that over every page (no
 * page can read a switch); no crash-restore bubble; /tmp for what /dev/shm would hold; the gateway's proxy; Stagehand's
 * extension, from a neutral path.
 */
const CHROME_LAUNCH = Object.freeze([
  "--no-sandbox", "--test-type", "--hide-crash-restore-bubble", "--disable-dev-shm-usage",
  "--proxy-server=http://127.0.0.1:3128", "--load-extension=/opt/stagehand-extension"
]);

// Sandboxes outlive the server that started them, so those of a server that's gone (it crashed,
// or a restart came first) are removed once, when this server first starts one. Their folders
// are named after their server's process: mbd-<pid>-<random>.
let swept = false;
async function sweep(env) {
  if (swept) return;
  swept = true;
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === "EPERM";
    }
  };
  for (const name of await readdir(os.tmpdir()).catch(() => [])) {
    const pid = Number(/^mbd-(\d+)-/u.exec(name)?.[1]);
    if (!pid || alive(pid)) continue;
    const dir = path.join(os.tmpdir(), name);
    for (const id of await readdir(path.join(dir, "state")).catch(() => [])) {
      await run(...runsc(env, ["--root", path.join(dir, "state"), "delete", "-force", id]), { env: programEnv(env), timeout: 30000 }).catch(() => {});
    }
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Whether this server can run computers' apps in gVisor: gVisor and a toolbox with Chrome.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function desktopSandboxAvailable(env) {
  return existsSync(runscPath(env)) && existsSync(path.join(toolboxRoot(env), "opt", "chrome", "chrome"));
}

/**
 * One computer's apps in gVisor (D-47, branch computer-gvisor): Chrome and the Craft apps share a
 * sandbox with the computer's display, Chrome's profile and the conversation's folders, and no
 * network but the gateway. The browser listens for remote control on `debugPort` inside the
 * sandbox, offered here as the Unix socket `cdpSocket` (D-68): a published server may listen on
 * no TCP port but its own. Returns { display, chrome (a script to use as the browser's program),
 * debugPort, cdpSocket, exec(argv) (a script line running a program in it), shared(name) (a file of
 * this server's it sees in /io), freeze() and thaw() (every program in it stopped where it is, and started again),
 * stop() }. On a host whose programs come from a store (MERCBOT_TOOLBOX_STORE),
 * the sandbox sees the store too, where the toolbox's links lead. `runtimeEnv` is the server's env; `timeZone` the
 * home's (desktopEnv, D-310).
 */
export async function startDesktopSandbox({ runtimeEnv, computerId, display, profile, folders, timeZone }) {
  await sweep(runtimeEnv);
  // runsc gets none of the server's secrets (programEnv.js); the programs in the sandbox get the spec's `env` below.
  const hostEnv = programEnv(runtimeEnv);
  const id = `mb-desktop-${computerId}-${randomBytes(4).toString("hex")}`;
  const dir = path.join(os.tmpdir(), `mbd-${process.pid}-${randomBytes(4).toString("hex")}`);
  const io = path.join(dir, "io");
  const state = path.join(dir, "state");
  await mkdir(io, { recursive: true });
  await mkdir(state, { recursive: true });
  // A profile last used by another Chrome (another sandbox, or before a restart) still has its
  // locks, which would make this one refuse to start.
  for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
    await rm(path.join(profile, name), { force: true }).catch(() => {});
  }
  // The gateway and its forwarder in io/, the socket made through the folder's open handle: under a long TMPDIR its path
  // passes the 107 bytes a socket's path may have (gateway.js sandboxGateway, as a command's sandbox makes its own).
  const gateway = await sandboxGateway(io);

  const bind = (source, destination, { readonly = false, exec = true } = {}) => folderMount(source, destination, { readonly, exec });
  const apps = path.join(toolsDir(runtimeEnv), "apps");
  // The chat's folder is the desktop's home (R6): downloads land there, and its office apps' settings are the chat's,
  // as everything else on it is (D14); its programs' own state stays in the sandbox (desktopEnv).
  const home = folders?.chat ? "/files/chat" : "/tmp";
  const env = desktopEnv({ home, display, timeZone });
  const spec = {
    ociVersion: "1.0.0",
    process: {
      user: { uid: 0, gid: 0, ...(sandboxUser(runtimeEnv) ? { umask: 0o002 } : {}) },
      args: ["/usr/bin/python3", "/io/forward.py", "/io/gateway.sock", String(CHROME_DEBUG_PORT)],
      env,
      cwd: "/",
      noNewPrivileges: true,
      capabilities: { bounding: [], effective: [], inheritable: [], permitted: [], ambient: [] },
      rlimits: [{ type: "RLIMIT_NOFILE", hard: 8192, soft: 8192 }, { type: "RLIMIT_CORE", hard: 0, soft: 0 }]
    },
    root: { path: toolboxRoot(runtimeEnv), readonly: false },
    hostname: "computer",
    mounts: [
      { destination: "/proc", type: "proc", source: "proc" },
      { destination: "/dev", type: "tmpfs", source: "tmpfs" },
      { destination: "/dev/shm", type: "tmpfs", source: "shm", options: ["size=1g", "mode=1777"] },
      { destination: "/sys", type: "sysfs", source: "sysfs", options: ["nosuid", "noexec", "nodev", "ro"] },
      { destination: "/tmp", type: "tmpfs", source: "tmpfs", options: ["size=2g", "mode=1777"] },
      ...displayMounts(display),
      bind(io, "/io"),
      bind(profile, "/profile"),
      ...storeMounts(runtimeEnv),
      ...(existsSync(STAGEHAND_EXTENSION) ? [bind(STAGEHAND_EXTENSION, "/opt/stagehand-extension", { readonly: true })] : []),
      // The chat's folders (fileStore.js): a private chat's bot and home folders only read (D13).
      ...(folders ? [
        ...(folders.chat ? [bind(folders.chat, "/files/chat", { exec: false })] : []),
        ...(folders.bot ? [bind(folders.bot, "/files/bot", { readonly: folders.readOnly?.includes("bot"), exec: false })] : []),
        bind(folders.shared, "/files/shared", { readonly: folders.readOnly?.includes("shared"), exec: false }),
        // The records' Database files, to read and copy from, never to change (D-130), but the tables the computer's
        // chat can't read whole (D-130 amended 2026-12-23).
        ...databaseMounts(folders, (db) => bind(db, "/files/db", { readonly: true, exec: false }))
      ] : []),
      ...(existsSync(apps) ? [bind(apps, "/opt/apps", { readonly: true })] : [])
    ],
    linux: { namespaces: [{ type: "pid" }, { type: "network" }, { type: "ipc" }, { type: "uts" }, { type: "mount" }] }
  };
  // Refused, the desktop leaves nothing behind: its gateway closes and its folder goes.
  await writeBundle({ dir, state }, spec, () => Promise.allSettled([gateway.close(), rm(dir, { recursive: true, force: true })]));
  const [runscCommand, runscArgs] = runsc(runtimeEnv, ["--root", state]);
  const inSandbox = [runscCommand, ...runscArgs];
  await new Promise((resolve) => {
    const child = spawn(...runCommand(runtimeEnv, { id, dir, state }, { flags: ["--host-uds=all"], detach: true }), { env: hostEnv, stdio: "ignore" });
    child.on("error", resolve);
    child.on("close", resolve);
  });

  // The browser's program: Chrome in the sandbox, its profile as /profile, through the gateway.
  // Chrome's own sandbox is off; gVisor is the sandbox. Loopback stays direct: inside the sandbox
  // it reaches only the sandbox (Chrome's own remote-control port, which Stagehand's extension uses).
  // Stagehand's extension is loaded at start from a neutral path; Stagehand finds it loaded and
  // doesn't ask for its own copy by this server's path.
  const chrome = path.join(dir, "chrome.sh");
  await writeFile(chrome, `#!/bin/sh
for arg do
  shift
  case "$arg" in
    --user-data-dir=*) set -- "$@" "--user-data-dir=/profile" ;;
    *) set -- "$@" "$arg" ;;
  esac
done
exec ${[
    ...inSandbox, "exec", "--cwd", home, id, "/bin/sh", "-c", 'exec /opt/chrome/chrome "$@" >> /io/chrome.log 2>&1', "chrome",
    ...CHROME_LAUNCH
  ].map(quote).join(" ")} "$@"
`);
  await chmod(chrome, 0o755);

  return {
    id,
    display,
    chrome,
    debugPort: CHROME_DEBUG_PORT,
    // The forwarder in the sandbox listens on it (--host-uds=all), here and nowhere else.
    cdpSocket: path.join(io, "cdp.sock"),
    // Chrome's own log, where this server can read it: a browser that didn't start says why there.
    chromeLog: path.join(io, "chrome.log"),
    gateway,
    // A command line that runs `argv` in the sandbox, for the dock and opening files.
    exec: (argv, cwd = home) => [...inSandbox, "exec", "--cwd", cwd, id, ...argv],
    // A file this server writes for the sandbox to show, such as a coding run's log (codingRuns.js):
    // where it is here, and at /io inside.
    shared: (name) => ({ file: path.join(io, name), inside: `/io/${name}` }),
    // Frozen (computerManager.js), every program in the sandbox stops where it is, holding its memory, and uses no CPU
    // until it's thawed: gVisor's own pause, which needs no cgroup. A program started in it meanwhile is refused.
    freeze: () => run(...runsc(runtimeEnv, ["--root", state, "pause", id]), { env: hostEnv, timeout: 30000 }),
    thaw: () => run(...runsc(runtimeEnv, ["--root", state, "resume", id]), { env: hostEnv, timeout: 30000 }),
    async stop() {
      await run(...runsc(runtimeEnv, ["--root", state, "delete", "-force", id]), { env: hostEnv, timeout: 30000 }).catch(() => {});
      await gateway.close().catch(() => {});
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  };
}

export const __testables = Object.freeze({ desktopEnv, CHROME_LAUNCH });
