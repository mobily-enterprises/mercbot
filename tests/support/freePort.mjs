// A loopback port nothing listens on, for a server a test starts to listen on next. No node:test here, so a browser
// spec can import it as well as a node test.
//
// The port is let go before the caller's server listens on it, so two things could take it in between; neither can:
// - another freePort, in any test file's process: each port it hands out is claimed first, by a file made only if it
//   isn't there (`wx`), and a claim holds for at least a minute (CLAIM_MS), far longer than a server takes to listen;
// - anything the system gives a port: a server listening on port 0 and every outgoing connection get theirs from the
//   system's ephemeral range, and freePort's ports lie just below it.
import { readdirSync, readFileSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const CLAIM_MS = 60_000;
const SPAN = 10_000;
const TRIES = 200;
const CLAIMS = path.join(os.tmpdir(), "free-port-claims");

/** The first port of the system's ephemeral range (Linux's own setting; elsewhere IANA's 49152). */
export function ephemeralStart() {
  try {
    return Number(readFileSync("/proc/sys/net/ipv4/ip_local_port_range", "utf8").trim().split(/\s+/u)[0]);
  } catch {
    return 49152;
  }
}

// The machine's own clock, in milliseconds since 1970: Date may be held by the test that asks.
const now = () => performance.timeOrigin + performance.now();

const swept = new Set();

/**
 * Claims `port` in `claims` for this window of CLAIM_MS and the next one, so any claim of it made until the next window
 * ends finds one of the two taken. Claims of windows before the last one are no longer looked at, and go once a
 * process.
 */
function claim(port, claims) {
  const window = Math.floor(now() / CLAIM_MS);
  if (!swept.has(claims)) {
    swept.add(claims);
    mkdirSync(claims, { recursive: true });
    for (const name of readdirSync(claims)) {
      if (Number(name.split(".")[1]) < window - 1) {
        try { unlinkSync(path.join(claims, name)); } catch { /* another process swept it */ }
      }
    }
  }
  try {
    writeFileSync(path.join(claims, `${port}.${window}`), "", { flag: "wx" });
    writeFileSync(path.join(claims, `${port}.${window + 1}`), "", { flag: "wx" });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

const listenable = (port) => new Promise((resolve) => {
  const probe = net.createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => {
    probe.close(() => resolve(true));
  });
});

/**
 * A free port on 127.0.0.1 that no other freePort hands out for at least a minute, below the system's ephemeral range.
 * @param {{ claims?: string }} [options] the folder of claims (the system's temporary folder's free-port-claims)
 */
export async function freePort({ claims = CLAIMS } = {}) {
  const end = ephemeralStart();
  const start = Math.max(1024, end - SPAN);
  for (let tries = 0; tries < TRIES; tries += 1) {
    const port = start + Math.floor(Math.random() * (end - start));
    if (claim(port, claims) && await listenable(port)) return port;
  }
  throw new Error(`freePort: no free port of ${start}-${end - 1} after ${TRIES} tries`);
}
