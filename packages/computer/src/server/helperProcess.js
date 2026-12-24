import { spawn } from "node:child_process";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import net from "node:net";
import { REFUSED } from "./openApps.js";
import { programEnv } from "./programEnv.js";
import { toldPeople } from "./wakeLimits.js";

// Starting the helper programs of a bot's computer (computerManager.js): Xvfb and x11vnc, each waited on until it's ready,
// and the windows opened on its screen.

/** Waits `ms` milliseconds. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long a helper program has to get ready, asked every tenth of a second. */
const READY_MS = 8000;

/**
 * Start a helper program. If it fails before `ready()` is true, or isn't ready within `READY_MS` (it's stopped then),
 * what it said goes to the log, where its words about the server's own folders belong, and the error, which the
 * computer's screen shows its people, says only that the desktop didn't start.
 */
export function startProcess(name, command, args, { env, ready }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "ignore", "pipe"] });
    let output = "";
    let settled = false;
    const failed = (why) => {
      console.warn(why);
      reject(toldPeople("The computer's desktop didn't start."));
    };
    child.stderr.on("data", (chunk) => {
      output = (output + chunk).slice(-2000);
    });
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      failed(`${name} couldn't start: ${error.message}`);
    });
    child.once("exit", (code) => {
      if (settled) return;
      settled = true;
      failed(`${name} exited with code ${code}: ${output.trim().slice(-500)}`);
    });
    (async () => {
      const deadline = Date.now() + READY_MS;
      while (!settled && Date.now() < deadline) {
        if (await ready()) {
          settled = true;
          resolve(child);
          return;
        }
        await sleep(100);
      }
      if (!settled) {
        settled = true;
        child.kill();
        failed(`${name} didn't get ready within ${READY_MS / 1000}s: ${output.trim().slice(-500)}`);
      }
    })();
  });
}

/**
 * Starts `argv` on the computer's screen, kept with its other open windows (`computer.opened`), which close when it
 * goes to sleep. Resolves once it has started: an office app says so on its output once the desktop's check let it
 * (openApps.js), and a program that ends well has. Rejects when it ends otherwise: refused by that check (code
 * REFUSED), with the check's own words; any other way, saying only that it didn't start, while the log has what it
 * said, which may name the server's own folders.
 */
export function openOnScreen(computer, [program, ...args]) {
  // A window names its display itself (xtermCommand); it gets none of the server's secrets (programEnv.js).
  const child = spawn(program, args, { env: programEnv(process.env), stdio: ["ignore", "pipe", "pipe"] });
  computer.opened = [...(computer.opened || []).filter((open) => open.exitCode === null), child];
  let said = "";
  child.stderr.on("data", (chunk) => (said = `${said}${chunk}`.slice(-2000)));
  return new Promise((resolve, reject) => {
    let started = false;
    const start = () => {
      started = true;
      resolve();
    };
    const failed = (code) => {
      if (started) return;
      started = true;
      // The desktop's own check refused the file (openApps.js): said to the person as it is, a refusal, not a failure.
      if (code === REFUSED && said.trim()) return reject(new AppError(409, said.trim().slice(-500), { code: "computer_open_refused" }));
      console.warn(`An app didn't start on computer ${computer.computerId}'s desktop (code ${code}): ${said.trim().slice(-500)}`);
      reject(toldPeople("The app didn't start on the computer's desktop."));
    };
    child.stdout.on("data", () => started || start());
    child.once("error", (error) => {
      said = error.message;
      failed("none");
    });
    child.once("close", (code, signal) => (code === 0 ? started || start() : failed(code ?? signal)));
  });
}

export function canConnect(socketPath) {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}
