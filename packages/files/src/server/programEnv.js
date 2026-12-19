import { existsSync } from "node:fs";

// The environment of each program this server starts on its own machine: gVisor's runsc (the bots' commands, their
// computers' command-line sessions and desktops, the office apps and their MCP servers, voice memos), the computers'
// desktop programs (Xvfb, x11vnc, openbox, hsetroot, tint2, the windows on their screens, Chrome's sandbox) and tar. It
// is the machine's basics and what those programs read, never the server's whole environment, which holds its secrets
// (session and Vault keys, AI and sign-in keys, the database's password). A program, and whatever it starts, can't
// read what it was never given. What runs inside a sandbox gets only its spec's own `env`.

// PATH, HOME, TMPDIR and XDG_RUNTIME_DIR: where programs are found (runsc, sudo, nice, unshare, xterm in the desktop's
// launchers), x11vnc's ~/.x11vncrc, temporary files and rootless runsc's runtime folder. LANG, LC_* and TZ: the
// desktop's text and clock; TZDIR (zoneFolder) where the clock finds the zones. FONTCONFIG_FILE: the fonts of the
// desktop's own programs on a host whose programs come from a store (scripts/serve.sh). __EGL_VENDOR_LIBRARY_FILENAMES:
// Mesa's software EGL, which Xvfb draws with (scripts/hosting/lib/ubuntu.sh). DISPLAY and the desktop's XDG folders are
// each caller's `extra`.
const PASSED = new Set(["PATH", "HOME", "TMPDIR", "XDG_RUNTIME_DIR", "LANG", "TZ", "TZDIR", "FONTCONFIG_FILE", "__EGL_VENDOR_LIBRARY_FILENAMES"]);
const passed = (name) => PASSED.has(name) || name.startsWith("LC_");

// Where a system keeps its time zones (tzdata).
const SYSTEM_ZONES = "/usr/share/zoneinfo";
/**
 * The TZDIR programs are given: the server's, else the system's time zones where this machine has them. A program from a
 * Nix store has a glibc that looks for zones only in its own store folder, which has none, and reads every zone, the
 * home's in TZ included, as UTC without it (D-310: the desktop's top-bar clock). Elsewhere it changes nothing.
 * @param {Record<string, string | undefined>} env
 */
const zoneFolder = (env) => env?.TZDIR || (existsSync(SYSTEM_ZONES) ? SYSTEM_ZONES : null);

/**
 * The allow-listed settings of the server's `env`, with the time zones' folder (zoneFolder) and `extra` (such as DISPLAY)
 * on top.
 * @param {Record<string, string | undefined>} env The server's env (its RuntimeEnv, or process.env where none is in reach).
 * @param {Record<string, string>} [extra]
 * @returns {Record<string, string>}
 */
export function programEnv(env, extra = {}) {
  const kept = Object.entries(env || {}).filter(([name, value]) => value !== undefined && passed(name));
  const zones = zoneFolder(env);
  return { ...Object.fromEntries(kept), ...(zones ? { TZDIR: zones } : {}), ...extra };
}
