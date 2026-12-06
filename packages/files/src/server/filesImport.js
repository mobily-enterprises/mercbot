// readable-check: allow no-direct-knex - infrastructure: a data import tool, run by hand outside the server: it opens the server's database and closes it, and reads and keeps files_keys only through the table's resource handle (databaseFilesKeys)
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createDatabase } from "@jskit-ai/database-runtime/server/database";
import { createStandaloneResources } from "@jskit-ai/resource-runtime/server";
import { openStream, sealedSize } from "./filesCipher.js";
import { MARKER, bucketFilesKey, bucketRemote, databaseFilesKeys } from "./filesVolume.js";
import { createS3Bucket, s3Settings } from "./s3Bucket.js";
import { filesKeyResource } from "./tableResources.js";

// `npm run files:import -- <folder> [--write]` (D-91): brings a files folder a server kept without a files bucket into
// the bucket, so a server given a bucket starts with those files. Run with the server's own environment: the bucket's
// settings, MERCBOT_FILES_PASSPHRASE and, when the bucket has no key record yet, the database (files_keys).
// - Each file goes to the bucket at its path in the folder, sealed with the bucket's files key, as a server's push
//   sends it (bucketRemote); the key is found as a server finds it (bucketFilesKey), so there is never a second one.
// - A file the bucket already holds is compared by its opened contents (sealedSize first, then a SHA-256 of both): the
//   same is skipped, and a different one is a clash, never overwritten, listed, and the exit is 1. So is a file where
//   the bucket has a folder, or a folder where it has a file.
// - Left out: the bucket's bookkeeping at the folder's top (`.mercbot-files*`, `.mbsync`), and links, which the bucket
//   never keeps (syncedTree.js). A folder with nothing brought in it is made as a folder, as a push makes it.
// - Without --write it is a dry run: it reads the folder, the bucket and the database, and writes nothing anywhere. It
//   never changes the folder; once every file is there, the folder is emptied or moved aside by hand.
const TRANSFERS = 8;
const USAGE = "Usage: npm run files:import -- <folder> [--write]";

/** The bucket's own names at a files folder's top: its key record, a working copy's stamp, a push's temporary folder. */
const bookkeeping = (name) => name.startsWith(MARKER) || name === ".mbsync";

/** What's in the folder: its files, the folders with nothing brought in them, and what's left out. */
async function walk(root) {
  const found = { files: [], emptyFolders: [], links: 0, special: 0 };
  async function visit(rel) {
    let brought = false;
    for (const entry of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
      if (!rel && bookkeeping(entry.name)) continue;
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) found.links += 1;
      else if (entry.isFile()) found.files.push(child);
      else if (entry.isDirectory()) await visit(child);
      else found.special += 1;
      brought ||= entry.isFile() || entry.isDirectory();
    }
    if (rel && !brought) found.emptyFolders.push(rel);
  }
  await visit("");
  return found;
}

/** The bucket's files (key to sealed size) and folders, every level, from one listing. */
async function bucketContents(bucket) {
  const files = new Map();
  const folders = new Set();
  for (const { key, size } of await bucket.list("")) {
    const rel = key.replace(/\/$/u, "");
    for (let at = rel.indexOf("/"); at !== -1; at = rel.indexOf("/", at + 1)) folders.add(rel.slice(0, at));
    if (key.endsWith("/")) folders.add(rel);
    else files.set(rel, size);
  }
  return { files, folders };
}

async function digest(stream, ...through) {
  const hash = createHash("sha256");
  await pipeline(stream, ...through, hash);
  return hash.digest("hex");
}

/** Runs `work` on each item, at most TRANSFERS at once. */
async function eachAtMost(items, work) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(TRANSFERS, items.length) }, async () => {
    while (next < items.length) {
      next += 1;
      await work(items[next - 1]);
    }
  }));
}

/** The files_keys the database keeps, opened only when asked, on the server's database; `close` ends it. */
function lazyKeys(env) {
  let opened = null;
  const open = () => (opened ??= (async () => {
    // Mercbot's database is PostgreSQL, reached as a server reaches it.
    const { knex } = createDatabase({ driver: { DIALECT_ID: "pg" }, env });
    const { resources, systemContext } = await createStandaloneResources({
      knex,
      feature: "mercbot.files-import",
      owns: [filesKeyResource],
      systemScope: "read and keep which files key a files bucket uses, to bring a files folder into it"
    });
    return { knex, keys: databaseFilesKeys({ filesKeys: resources.filesKeys, systemContext }) };
  })());
  return {
    keep: async (bucket, record) => (await open()).keys.keep(bucket, record),
    kept: async (bucket) => (await open()).keys.kept(bucket),
    close: async () => opened && (await opened).knex.destroy()
  };
}

/** What `write` would do with each of the folder's files and empty folders, done when it's set. */
async function bringIn({ root, bucket, key, write, found }) {
  const result = { uploaded: { files: 0, folders: 0 }, there: { files: 0, folders: 0 }, clashes: [], failed: [] };
  const { files, folders } = await bucketContents(bucket);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-files-import-"));
  const remote = bucketRemote(bucket, key, temporary);
  // A file in the bucket where the folder has a folder above this path.
  const underFile = (rel) => rel.split("/").slice(0, -1).some((_, at, parts) => files.has(parts.slice(0, at + 1).join("/")));
  try {
    await eachAtMost(found.files, async (rel) => {
      try {
        const file = path.join(root, rel);
        if (underFile(rel) || folders.has(rel)) return result.clashes.push(rel);
        if (files.has(rel)) {
          if (files.get(rel) !== sealedSize((await fs.stat(file)).size)) return result.clashes.push(rel);
          if (!key) throw new Error("the bucket holds it, and has no files key to open it with");
          let there = null;
          await bucket.readInto(rel, async (body) => (there = await digest(body, openStream(key))));
          if (there === null) throw new Error("the bucket's copy went while it was read");
          if (there !== await digest(createReadStream(file))) return result.clashes.push(rel);
          result.there.files += 1;
          return;
        }
        if (write) await remote.upload(file, rel);
        result.uploaded.files += 1;
      } catch (error) {
        result.failed.push({ rel, error });
      }
    });
    for (const rel of found.emptyFolders) {
      if (underFile(rel) || files.has(rel)) {
        result.clashes.push(`${rel}/`);
        continue;
      }
      if (folders.has(rel)) {
        result.there.folders += 1;
        continue;
      }
      try {
        if (write) await remote.makeDir(rel);
        result.uploaded.folders += 1;
      } catch (error) {
        result.failed.push({ rel: `${rel}/`, error });
      }
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
  return result;
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const counted = ({ files, folders }) => `${files}${folders ? ` and ${plural(folders, "empty folder")}` : ""}`;
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

/** The report: counts, then each clash and failure. Answers the exit code: 1 with a clash or a failure, else 0. */
function report({ root, write, found, result, print, warn }) {
  print(`Bringing ${root} into the files bucket${write ? "." : ": a dry run, which writes nothing. Add --write to upload."}`);
  print(`${write ? "Uploaded" : "Would upload"}: ${counted(result.uploaded)}`);
  print(`Already there: ${counted(result.there)}`);
  const clashes = result.clashes.sort();
  print(`Clashes: ${clashes.length}${clashes.length ? " (a different file is in the bucket at the same path, and stays as it is)" : ""}`);
  for (const rel of clashes) print(`  ${rel}`);
  if (found.links) {
    print(`Left out: ${plural(found.links, "link")} (the files bucket keeps no links)`);
  }
  if (found.special) {
    print(`Left out: ${plural(found.special, "special file")} (pipes, sockets and devices)`);
  }
  if (result.failed.length) {
    warn(`Failed: ${result.failed.length}`);
    for (const { rel, error } of result.failed.sort((a, b) => a.rel.localeCompare(b.rel))) warn(`  ${rel}: ${error?.message ?? error}`);
  }
  return clashes.length || result.failed.length ? 1 : 0;
}

/**
 * The command: `argv` its arguments (`<folder> [--write]`), `env` the server's environment. Answers its exit code: 0
 * when everything is there or would be, 1 with a clash or a failure, 2 when it can't start.
 * @param {{ argv: string[], env: Record<string, string | undefined>, print: (line: string) => void,
 *   warn: (line: string) => void }} options
 */
export async function runFilesImport({ argv, env, print, warn }) {
  const write = argv.includes("--write");
  const rest = argv.filter((arg) => arg !== "--write");
  if (rest.length !== 1 || rest[0].startsWith("-")) {
    warn(USAGE);
    return 2;
  }
  const settings = s3Settings(env);
  const passphrase = String(env.MERCBOT_FILES_PASSPHRASE ?? "");
  const missing = [...(settings ? settings.missing : ["MERCBOT_FILES_S3_BUCKET"]), ...(passphrase ? [] : ["MERCBOT_FILES_PASSPHRASE"])];
  if (missing.length) {
    warn(`This server has no files bucket to bring the folder into: set ${listed(missing)}, as the server has them.`);
    return 2;
  }
  const root = path.resolve(rest[0]);
  if (!(await fs.stat(root).catch(() => null))?.isDirectory()) {
    warn(`${root} isn't a folder. ${USAGE}`);
    return 2;
  }

  const bucket = createS3Bucket(settings);
  const keys = lazyKeys(env);
  try {
    const found = await walk(root);
    const key = await bucketFilesKey({ bucket, settings, passphrase, keys, make: write });
    const result = await bringIn({ root, bucket, key, write, found });
    return report({ root, write, found, result, print, warn });
  } catch (error) {
    warn(`Nothing more was brought into the files bucket: ${error?.message ?? error}`);
    return 1;
  } finally {
    bucket.close();
    await keys.close();
  }
}
