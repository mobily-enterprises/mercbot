// What the toolbox tests of the bots' and apps' internet (commandInternet, commandGithub and programInternet) share: a
// TMPDIR as long as production's, so a sandbox's gateway socket path is as long as it is there, programs run with their
// input closed, and a test certificate authority for a stand-in's name (fakeDrive.mjs's proxy's too).
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

/** A deployed server's long TMPDIR, the server's work folder's: a sandbox's folder under it, and so its gateway's socket, fits 107 bytes. */
const PRODUCTION_TMPDIR = "/var/lib/mercbot-server-work/tmp";

/**
 * `execFile`'s promise, with the program's input closed: a git that reads its input (a host's wrapper, say) would
 * otherwise wait for it.
 * @param {...any} args execFile's
 */
export function runInputClosed(...args) {
  const running = promisify(execFile)(...args);
  running.child.stdin.end();
  return running;
}

/**
 * A new folder under the system's temporary folder whose path is at least as long as production's TMPDIR (longer, where
 * this machine's own already is), named from `letter`, made this process's TMPDIR, so the sandboxes made under it are as
 * long as there. The caller removes it.
 * @param {string} letter
 */
export async function productionLengthTmpdir(letter) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), letter.repeat(Math.max(1, PRODUCTION_TMPDIR.length - os.tmpdir().length - 7))));
  process.env.TMPDIR = dir;
  return dir;
}

/**
 * A test certificate authority and a certificate for `name` signed by it, made in `dir` with openssl: the authority's
 * file (the gateway's `caFile`), and the certificate's key and chain for the stand-in's server.
 * @param {string} dir
 * @param {string} name
 * @returns {Promise<{ caFile: string, key: Buffer, cert: Buffer }>}
 */
export async function testCertificates(dir, name) {
  const file = (base) => path.join(dir, base);
  const ec = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
  await runInputClosed("openssl", ["req", "-x509", ...ec, "-keyout", file("ca.key"), "-out", file("ca.pem"), "-days", "2", "-subj", "/CN=Mercbot test authority",
    "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign"]);
  await runInputClosed("openssl", ["req", ...ec, "-keyout", file("leaf.key"), "-out", file("leaf.csr"), "-subj", `/CN=${name}`]);
  await fs.writeFile(file("leaf.ext"), `subjectAltName=DNS:${name}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
  await runInputClosed("openssl", ["x509", "-req", "-in", file("leaf.csr"), "-CA", file("ca.pem"), "-CAkey", file("ca.key"), "-CAcreateserial",
    "-out", file("leaf.pem"), "-days", "2", "-extfile", file("leaf.ext")]);
  return { caFile: file("ca.pem"), key: await fs.readFile(file("leaf.key")), cert: await fs.readFile(file("leaf.pem")) };
}
