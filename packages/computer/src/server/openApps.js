import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { APPS } from "@local/files/office-apps";
import { programEnv } from "./programEnv.js";

// The office apps on a bot's desktop (D-23), and which of them are open, so a wake opens them again, each with its file
// (D-181). Each app's window is a program of its own in the computer's desktop sandbox (desktopSandbox.js),
// `/opt/apps/<bin>/bin/<bin>`, given the file it opened, one of the chat's (`/files/...`), or none when it was opened
// from the dock. What an app holds unsaved isn't kept here: the apps keep their own recovery copies in the chat's files.

const run = promisify(execFile);
const LIST_MS = 10000;
const PROGRAMS = new Map(Object.entries(APPS).map(([app, { bin }]) => [`/opt/apps/${bin}/bin/${bin}`, app]));
// Every program's command line in the sandbox, oldest first, as JSON, from /proc there: a file's name keeps its spaces.
const LIST = ["/usr/bin/python3", "-c", [
  "import json, os",
  "out = []",
  "for pid in sorted(int(name) for name in os.listdir('/proc') if name.isdigit()):",
  "    try:",
  "        with open('/proc/%d/cmdline' % pid, 'rb') as f: out.append([part.decode() for part in f.read().split(b'\\0')[:-1]])",
  "    except (OSError, UnicodeDecodeError): pass",
  "print(json.dumps(out))"
].join("\n")];

// An app opens its file by path inside the desktop's sandbox, which holds the browser's profile too (/profile: cookies,
// saved logins, coding tools' sign-ins), and a bot can put a link where a file was after Mercbot checked it, or among
// the files a wake opens again. So every app starts through this check, in the sandbox (`sh -c OPEN_CHECKED open <app>
// [file]`): the file's real path there, every link followed (`realpath -e`), must be the path given, a file, in one of
// the computer's folders (/files/chat, /files/bot, /files/shared, or /files/db, which it may only read). The app and its
// file are the script's arguments, never part of it, so no file's name is ever run. Refused, it says why and ends with
// code REFUSED, and the app never starts; let through, it says "opening" and the app takes its place, its own output
// going nowhere, as before. A link swapped in within the microseconds between the check and the app opening its file
// still wins that race: the app opens by path. An app keeps its settings and recovery copies in the chat's .apps folder
// (its HOME and settings folder there, its data and state under that HOME), apart from the desktop's other programs,
// whose own state stays in the sandbox (desktopSandbox.js desktopEnv).
export const REFUSED = 3;
export const OPEN_CHECKED = [
  `if [ "$#" -gt 2 ]; then echo "Not opened: an app opens one file at a time." >&2; exit ${REFUSED}; fi`,
  'if [ "$#" -eq 2 ]; then',
  '  real=$(/usr/bin/realpath -e -- "$2" 2>/dev/null) || real=',
  '  case "$real" in /files/chat/*|/files/bot/*|/files/shared/*|/files/db/*) ;; *) real= ;; esac',
  '  if [ -z "$real" ] || [ "$real" != "$2" ] || [ ! -f "$real" ]; then',
  `    printf "%s wasn't opened: only a file in the computer's folders opens, by its own path, never through a link.\\n" "$2" >&2`,
  `    exit ${REFUSED}`,
  "  fi",
  "fi",
  "echo opening",
  'exec /usr/bin/env -u XDG_DATA_HOME -u XDG_STATE_HOME HOME=/files/chat/.apps XDG_CONFIG_HOME=/files/chat/.apps "$@" >/dev/null 2>&1'
].join("\n");

/**
 * A Craft app on the desktop, run in the computer's desktop sandbox `box` through its check (OPEN_CHECKED), on one of
 * the chat's files or none.
 * @param {{ exec: (argv: string[], cwd?: string) => string[] }} box
 * @param {keyof typeof APPS} app
 * @param {string} [file]
 */
export function craftCommand(box, app, file = "") {
  const bin = APPS[app].bin;
  return box.exec(["/bin/sh", "-c", OPEN_CHECKED, "open", `/opt/apps/${bin}/bin/${bin}`, ...(file ? [file] : [])]);
}

/**
 * A kept app as it may open again: one of the office apps, with no file or one of the chat's; otherwise null.
 * @param {unknown} kept
 * @returns {{ app: keyof typeof APPS, file: string } | null}
 */
export function keptApp(kept) {
  const app = typeof kept?.app === "string" && Object.hasOwn(APPS, kept.app) ? kept.app : null;
  const file = typeof kept?.file === "string" ? kept.file : "";
  if (!app || (file && (!file.startsWith("/files/") || file.includes("\0")))) return null;
  return { app, file };
}

/**
 * The office apps open in the desktop sandbox `box` now, oldest first, each app and file once.
 * @param {{ exec: (argv: string[], cwd?: string) => string[] }} box
 * @returns {Promise<{ app: keyof typeof APPS, file: string }[]>}
 */
export async function openAppsIn(box) {
  if (!box) throw new Error("The computer's desktop isn't running.");
  const [command, ...args] = box.exec(LIST, "/");
  const { stdout } = await run(command, args, { env: programEnv(process.env), timeout: LIST_MS, maxBuffer: 8 * 1024 * 1024 });
  const seen = new Set();
  const open = [];
  for (const [program, file = "", ...more] of JSON.parse(stdout)) {
    const kept = !more.length && PROGRAMS.has(program) ? keptApp({ app: PROGRAMS.get(program), file }) : null;
    if (!kept || seen.has(`${kept.app} ${kept.file}`)) continue;
    seen.add(`${kept.app} ${kept.file}`);
    open.push(kept);
  }
  return open;
}

/**
 * The command that opens a kept app again in the desktop sandbox `box`, or null for one that isn't an office app on one
 * of the chat's files (`keptApp`), or with no sandbox.
 * @param {{ exec: (argv: string[], cwd?: string) => string[] } | undefined} box
 * @param {unknown} kept
 */
export function reopenCommand(box, kept) {
  const app = box && keptApp(kept);
  return app ? craftCommand(box, app.app, app.file) : null;
}

/**
 * As a computer wakes, once its tabs are back: the office apps its desktop had open (`computer.kept.apps`, from its
 * saved browser) open again, oldest first, each shown by `show`; the ones that can't are dropped. From then on what its
 * desktop has open is read from it (`readApps`).
 * @param {{ computerId: string, kept: { apps: object[] }, appsBack?: boolean }} computer
 * @param {{ openAgain: (computerId: string, kept: object) => string[] | null }} apps The desktop's apps (computers.js).
 * @param {(argv: string[]) => void} show Runs a command on the computer's screen.
 */
export function reopenApps(computer, apps, show) {
  computer.kept.apps = computer.kept.apps.filter((kept) => {
    const argv = apps.openAgain(computer.computerId, kept);
    if (argv) show(argv);
    return Boolean(argv);
  });
  computer.appsBack = true;
}

/**
 * What a computer's desktop has open now, as `computer.kept.apps`, once its wake opened its apps again: before then (a
 * wake that failed first) its desktop holds none of them, and the ones it was given stay. A list that can't be read
 * keeps the last one known.
 * @param {{ computerId: string, kept: { apps: object[] }, appsBack?: boolean }} computer
 * @param {{ openNow: (computerId: string) => Promise<object[]> }} apps The desktop's apps (computers.js).
 */
export async function readApps(computer, apps) {
  if (!computer.appsBack) return;
  computer.kept.apps = (await apps.openNow(computer.computerId).catch(() => null)) ?? computer.kept.apps;
}
