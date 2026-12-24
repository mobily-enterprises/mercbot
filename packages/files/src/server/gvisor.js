import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { programEnv } from "./programEnv.js";

const run = promisify(execFile);

// Everything bots run is in gVisor (D-47, D-49). This is one gVisor sandbox's part: where gVisor
// and the toolbox are, how runsc runs (as the sandbox user when there is one), a sandbox's OCI
// spec and its folders, and running one to its end with its memory watched from outside, so that
// it's gone however it ends. The command line (shell.js), the office apps (officeApps.js), the
// computers' desktop and coding runs (@local/computer) are each made of these. runsc, and what starts it (sudo, nice, a
// window on a computer's screen), gets none of the server's secrets (programEnv.js); the sandbox's programs get its
// spec's `env`.

/**
 * Where scripts/install-tools.sh puts gVisor, the toolbox and the apps.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function toolsDir(env) {
  return path.resolve(env.MERCBOT_TOOLS_DIR || ".tools");
}

const runscPath = (env) => env.MERCBOT_RUNSC || path.join(toolsDir(env), "bin", "runsc");

/**
 * Where sandboxes are given folders of the server's (shell.js, officeApps.js and @local/computer's desktop, coding and
 * apps sandboxes, each a folderMount at one of these or inside a folder mounted at one): every toolbox has them from
 * when it's made (storeToolbox.js, scripts/build-toolbox.sh). gVisor makes a missing mount point in the toolbox
 * itself, which only works where the user running runsc may write in it; a toolbox made by root for a host's servers
 * to share, or the server's own while MERCBOT_SANDBOX_USER runs the sandboxes, starts no sandbox that mounts a folder
 * at a point it lacks ("cannot create sandbox"). A sandbox given a folder at a new point adds it here.
 */
export const TOOLBOX_MOUNT_POINTS = Object.freeze([
  "/files/chat", "/files/bot", "/files/shared", "/files/db", "/runs", "/gateway", "/out", "/io", "/profile", "/work",
  "/opt/apps", "/opt/coding", "/opt/piper", "/opt/stagehand-extension"
]);

/**
 * Makes each of the sandboxes' mount points (TOOLBOX_MOUNT_POINTS) `spec` gives a folder at that its toolbox lacks,
 * just before the sandbox starts, so none waits for gVisor to make it: a toolbox this server may write in gets it from
 * the server, its own one too while MERCBOT_SANDBOX_USER, who can't write there, runs runsc. One it may not make (a
 * toolbox made by root for a host's servers to share) refuses the sandbox, naming the command the toolbox's owner
 * runs, in place of gVisor's "cannot create sandbox"; `undo` first takes away what the caller started for it.
 * @param {{ root: { path: string }, mounts: { destination: string, type: string }[] }} spec
 * @param {() => Promise<unknown>} [undo]
 */
export async function ensureMountPoints(spec, undo = async () => {}) {
  const root = spec.root.path;
  // A toolbox that isn't there is left so (the sandbox fails as gVisor says): nothing is made in its place.
  if (!(await fs.stat(root).then((found) => found.isDirectory(), () => false))) return;
  const missing = [];
  for (const { destination, type } of spec.mounts) {
    if (type !== "bind" || !TOOLBOX_MOUNT_POINTS.includes(destination)) continue;
    const point = path.join(root, destination);
    if (await fs.stat(point).then((found) => found.isDirectory(), () => false)) continue;
    await fs.mkdir(point, { recursive: true }).catch(() => missing.push(destination));
  }
  if (missing.length) {
    await undo().catch(() => {});
    throw new Error(`The sandboxes' toolbox at ${root} lacks ${missing.join(", ")}, where this sandbox is given a folder, and this `
      + `server can't make it there: the toolbox's owner runs node scripts/toolbox-mount-points.mjs ${root}`);
  }
}

/**
 * Who the sandboxes run as (D-49). With MERCBOT_SANDBOX_USER set (scripts/setup-sandbox-user.sh,
 * run once as root), every gVisor sandbox runs as that powerless user through one sudo rule, so a
 * program that got out of gVisor still couldn't read this server's settings, keys or database
 * password. That user and the server share a group, and both write group-writable files (umask
 * 002), so each can change what the other made in the folders.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function sandboxUser(env) {
  return String(env.MERCBOT_SANDBOX_USER || "").trim();
}

/**
 * `[command, args]` that run runsc with `args`, as the sandbox user when there is one.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {string[]} args
 */
export function runsc(env, args) {
  const user = sandboxUser(env);
  return user ? ["sudo", ["-n", "-u", user, "--", runscPath(env), ...args]] : [runscPath(env), args];
}

/**
 * A scratch folder of this server's that the sandbox may also write in.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {string} prefix
 */
export async function sharedScratch(env, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  if (sandboxUser(env)) await fs.chmod(dir, 0o2770);
  return dir;
}
/**
 * The toolbox's folder, the system every sandbox runs on: MERCBOT_TOOLBOX_DIR, else the one scripts/install-tools.sh
 * builds (<tools>/toolbox/rootfs). On a host whose programs come from a store, storeToolbox.js makes it at start.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function toolboxRoot(env) {
  const dir = String(env.MERCBOT_TOOLBOX_DIR || "").trim();
  return dir ? path.resolve(dir) : path.join(toolsDir(env), "toolbox", "rootfs");
}

/**
 * Where a computer's desktop sandbox has its Vulkan loader and glvnd find Mesa's software drivers, which the office
 * apps' windows draw with (desktopSandbox.js's VK_ICD_FILENAMES and __EGL_VENDOR_LIBRARY_FILENAMES): Ubuntu Mesa's own
 * places in the toolbox scripts/build-toolbox.sh builds, which storeToolbox.js fills from the store's Mesa.
 */
export const DESKTOP_GRAPHICS = Object.freeze({
  vulkan: "/usr/share/vulkan/icd.d/lvp_icd.json",
  egl: "/usr/share/glvnd/egl_vendor.d/50_mesa.json"
});

/**
 * gVisor's platform: its default (systrap), or KVM when MERCBOT_GVISOR_PLATFORM=kvm. KVM is only
 * faster on a machine with hardware virtualisation of its own (bare metal); inside a virtual
 * machine (nested KVM) it measured slower on everything that matters (D-49), so it's turned on per
 * server after measuring with scripts/measure-browser-speed.mjs.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function platformFlags(env) {
  const chosen = String(env.MERCBOT_GVISOR_PLATFORM || "").trim();
  return chosen ? [`--platform=${chosen}`] : [];
}

/**
 * Whether gVisor and the toolbox are installed.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function shellAvailable(env) {
  return existsSync(runscPath(env)) && existsSync(path.join(toolboxRoot(env), "etc", "mercbot-toolbox"));
}

/**
 * A folder of the server's shown in a sandbox at `destination`. Folders hold files, never programs:
 * nothing there can be started (scripts still run through bash, python3 or node) unless `exec`. It is
 * always nosuid and nodev: gVisor mounts it again with these options, and in Mercbot's own user
 * namespace the host refuses a mount that would drop one it set (D-86).
 * @param {string} source
 * @param {string} destination
 * @param {{ readonly?: boolean, exec?: boolean }} [options]
 */
export function folderMount(source, destination, { readonly = false, exec = false } = {}) {
  return {
    destination,
    type: "bind",
    source,
    options: ["rbind", readonly ? "ro" : "rw", ...(exec ? [] : ["noexec"]), "nosuid", "nodev"]
  };
}

/**
 * A sandbox's Database files (D-130, amended 2026-12-23): the folder at /files/db, read-only, with each table its reader
 * can't read whole (`dirs.dbHidden`, the file store's sandboxFolders) covered by an empty folder of the sandbox's own, so
 * no command sees those records' files. Folders not made for a sandbox (no `dbHidden`), and those with a folder to hide
 * that no table could have (a name that isn't a table's key, which isn't covered by a path), get no Database files at all.
 * @param {{ db?: string | null, dbHidden?: string[] }} dirs
 * @param {(source: string) => object} mountDb the folder's mount, as the sandbox mounts folders
 */
export function databaseMounts(dirs, mountDb) {
  if (!dirs?.db || !Array.isArray(dirs.dbHidden)) return [];
  if (!dirs.dbHidden.every((key) => /^[a-z0-9][a-z0-9_-]{0,63}$/iu.test(key))) return [];
  const cover = (key) => ({
    destination: `/files/db/tables/${key}`,
    type: "tmpfs",
    source: "tmpfs",
    options: ["size=4k", "mode=0555", "nosuid", "nodev", "noexec"]
  });
  return [mountDb(dirs.db), ...dirs.dbHidden.map(cover)];
}

/**
 * The read-only store a host's programs come from (MERCBOT_TOOLBOX_STORE, such as /nix), or "" where the
 * toolbox is Mercbot's own build (scripts/build-toolbox.sh). Such a host's toolbox is a small system of
 * links into the store (storeToolbox.js), so every sandbox sees the store read-only at the same path.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function toolboxStore(env) {
  const store = String(env.MERCBOT_TOOLBOX_STORE || "").trim();
  return store ? path.resolve(store) : "";
}

/**
 * The store's mount for a sandbox (toolboxStore): read-only, its programs startable; none without one.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function storeMounts(env) {
  const store = toolboxStore(env);
  return store ? [folderMount(store, store, { readonly: true, exec: true })] : [];
}

/**
 * The OCI bundle of a gVisor sandbox: the toolbox as its system (read-only with `rootReadOnly`,
 * otherwise its changes vanish with the sandbox), a private /tmp of `limits.scratch`, no
 * capabilities and no new privileges, namespaces of its own (processes, network, IPC, host name,
 * mounts), the `limits` on processes, open files, file size and, unless it's 0, each process's
 * memory, and only the `mounts` given (with the host's store, storeMounts). `env` is the whole environment: never the
 * server's.
 * @param {object} options
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} options.runtimeEnv the server's env, for the tools folder and the sandbox user
 * @param {string[]} options.args
 * @param {string} options.cwd
 * @param {string[]} options.env
 * @param {{ processes: number, openFiles: number, fileSize: number, processMemory: number, scratch: string }} options.limits
 * @param {object[]} [options.mounts]
 * @param {boolean} [options.rootReadOnly]
 * @param {string} [options.hostname]
 * @param {boolean} [options.terminal] the program gets the terminal runsc runs in (a window on a computer's screen)
 */
export function sandboxSpec({ runtimeEnv, args, cwd, env, limits, mounts = [], rootReadOnly = false, hostname = "bot", terminal = false }) {
  const limit = (type, value) => ({ type, hard: value, soft: value });
  return {
    ociVersion: "1.0.0",
    process: {
      ...(terminal ? { terminal: true } : {}),
      user: { uid: 0, gid: 0, ...(sandboxUser(runtimeEnv) ? { umask: 0o002 } : {}) },
      args,
      env,
      cwd,
      noNewPrivileges: true,
      capabilities: { bounding: [], effective: [], inheritable: [], permitted: [], ambient: [] },
      rlimits: [
        limit("RLIMIT_NPROC", limits.processes),
        limit("RLIMIT_NOFILE", limits.openFiles),
        limit("RLIMIT_FSIZE", limits.fileSize),
        ...(limits.processMemory ? [limit("RLIMIT_AS", limits.processMemory)] : []),
        limit("RLIMIT_CORE", 0)
      ]
    },
    root: { path: toolboxRoot(runtimeEnv), readonly: rootReadOnly },
    hostname,
    mounts: [
      { destination: "/proc", type: "proc", source: "proc" },
      { destination: "/dev", type: "tmpfs", source: "tmpfs" },
      { destination: "/sys", type: "sysfs", source: "sysfs", options: ["nosuid", "noexec", "nodev", "ro"] },
      { destination: "/tmp", type: "tmpfs", source: "tmpfs", options: [`size=${limits.scratch}`, "mode=1777"] },
      ...storeMounts(runtimeEnv),
      ...mounts
    ],
    linux: { namespaces: [{ type: "pid" }, { type: "network" }, { type: "ipc" }, { type: "uts" }, { type: "mount" }] }
  };
}

/**
 * What a sandbox holds in memory, in bytes, as gVisor counts it: its programs', its files kept in
 * memory and its own. gVisor's process's resident memory doesn't show the programs': they're in a
 * memory file it maps only for them. null once the sandbox has gone.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {{ id: string, state: string }} place
 */
export async function sandboxMemory(env, { id, state }) {
  const stats = await run(...runsc(env, ["--root", state, "events", "-stats", id]), { env: programEnv(env), timeout: 10000 })
    .then((result) => JSON.parse(result.stdout))
    .catch(() => null);
  const used = stats?.data?.memory?.usage?.usage;
  return Number.isFinite(used) ? used : null;
}

/**
 * Calls `check` every `ms`, skipping a tick while the last call still runs: a sandbox's memory read (`runsc events`) can
 * take up to its 10 s timeout on a busy server, and ticks that started one beside it each time only added to the load.
 * Answers the timer, for clearInterval.
 * @param {() => Promise<unknown>} check
 * @param {number} ms
 */
export function everyFreeTick(check, ms) {
  let running = false;
  return setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await check();
    } finally {
      running = false;
    }
  }, ms);
}

/**
 * Where a new sandbox lives: its id and a folder named after this server's process, so a server
 * that starts after this one has gone removes what it left (sweepSandboxes). `kind` names it.
 * @param {string} [kind]
 */
export function sandboxPlace(kind = "") {
  const id = `mb-${kind ? `${kind}-` : ""}${randomUUID()}`;
  const dir = path.join(os.tmpdir(), "mercbot-shell", `${process.pid}-${id}`);
  return { id, dir, state: path.join(dir, "state") };
}

/**
 * Writes a sandbox's bundle in its place (sandboxPlace): its spec as config.json beside its state folder, its mount
 * points made first (ensureMountPoints, which runs `undo` before it refuses).
 * @param {{ dir: string, state: string }} place
 * @param {object} spec
 * @param {() => Promise<unknown>} [undo]
 */
export async function writeBundle({ dir, state }, spec, undo) {
  await ensureMountPoints(spec, undo);
  await fs.mkdir(state, { recursive: true });
  await fs.writeFile(path.join(dir, "config.json"), JSON.stringify(spec));
}

/**
 * `[command, args]` that start the sandbox whose bundle is in `place` (writeBundle): rootless, with no network but what
 * `flags` add, and the toolbox's changes in memory; `detach` returns once it runs.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {{ id: string, dir: string, state: string }} place
 * @param {{ flags?: string[], detach?: boolean }} [how]
 */
export function runCommand(env, { id, dir, state }, { flags = [], detach = false } = {}) {
  return runsc(env, [
    "--rootless", "--network=none", "--ignore-cgroups", "--overlay2=root:memory", ...flags, ...platformFlags(env),
    "--root", state, "run", ...(detach ? ["--detach"] : []), "--bundle", dir, id
  ]);
}

/**
 * Removes a sandbox and its folder, however far it got: what's gone already is fine.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {{ id: string, dir: string, state: string }} place
 */
export async function removeSandbox(env, { id, dir, state }) {
  await run(...runsc(env, ["--root", state, "delete", "-force", id]), { env: programEnv(env), timeout: 30000 }).catch(() => {});
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

/**
 * Runs the sandbox `spec` describes (sandboxSpec) in `place` (sandboxPlace) to its end, rootless,
 * with no network but what `flags` add and the toolbox's changes in memory. Its output goes to
 * `onOutput`; its whole memory is watched from outside (sandboxMemory) and it's killed past
 * `memory` bytes, or `maxSeconds`. However it ends, the sandbox and its folder go.
 * `wrap` turns runsc's command line into the one started instead, such as a window on a computer's
 * screen that runs it. Resolves once it's started, to { done, kill(reason), stdin }: `done`
 * resolves to { exitCode, seconds, killed } and never rejects.
 * @param {object} options
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} options.env the server's env
 * @param {{ id: string, dir: string, state: string }} options.place
 * @param {object} options.spec
 * @param {string[]} [options.flags]
 * @param {number} options.maxSeconds
 * @param {number} options.memory
 * @param {(text: string) => void} [options.onOutput]
 * @param {(argv: string[]) => string[]} [options.wrap]
 * @param {boolean} [options.input] keep the sandbox's stdin open, as `stdin`
 */
export async function runSandboxed({ env, place, spec, flags = [], maxSeconds, memory, onOutput = () => {}, wrap, input = false }) {
  const started = Date.now();
  await sweepSandboxes(env);
  try {
    await writeBundle(place, spec);
  } catch (error) {
    await removeSandbox(env, place);
    throw error;
  }
  const [command, args] = runCommand(env, place, { flags });
  const [program, ...programArgs] = (wrap || ((argv) => argv))(["nice", "-n", "10", command, ...args]);
  const child = spawn(program, programArgs, { env: programEnv(env), stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
  let killed = null;
  const kill = async (reason) => {
    if (killed) return;
    killed = reason;
    await run(...runsc(env, ["--root", place.state, "kill", place.id, "KILL"]), { env: programEnv(env), timeout: 30000 }).catch(() => {});
    child.kill("SIGKILL");
  };
  child.stdin?.on("error", () => {});
  child.stdout.setEncoding("utf8").on("data", onOutput);
  child.stderr.setEncoding("utf8").on("data", onOutput);
  const timer = setTimeout(() => kill("time"), maxSeconds * 1000);
  const watchdog = everyFreeTick(async () => {
    if ((await sandboxMemory(env, place)) > memory) kill("memory");
  }, 1000);
  const done = new Promise((resolve) => {
    child.on("error", (error) => {
      onOutput(`\n${error.message}`);
      resolve(127);
    });
    child.on("close", (code) => resolve(code ?? 137));
  }).then(async (exitCode) => {
    clearTimeout(timer);
    clearInterval(watchdog);
    await removeSandbox(env, place);
    return { exitCode, seconds: Math.round((Date.now() - started) / 100) / 10, killed };
  });
  return { done, kill, stdin: child.stdin };
}

// Sandboxes outlive the server that started them; those of a server that's gone are removed once,
// when this server first starts a sandbox. Their folders begin with their server's process id.
let swept = false;
export async function sweepSandboxes(env) {
  if (swept) return;
  swept = true;
  const parent = path.join(os.tmpdir(), "mercbot-shell");
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === "EPERM";
    }
  };
  for (const name of await fs.readdir(parent).catch(() => [])) {
    const pid = Number(/^(\d+)-mb-/u.exec(name)?.[1]);
    if (!pid || alive(pid)) continue;
    const dir = path.join(parent, name);
    await removeSandbox(env, { id: name.slice(String(pid).length + 1), dir, state: path.join(dir, "state") });
  }
}

