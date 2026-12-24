import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createOfficeApps } from "../../packages/files/src/server/officeApps.js";
import { testServerEnv } from "../support/testEnv.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// What the server reads back from the office apps and Piper once their sandbox ended (officeApps.js): the viewer's page
// pictures and a record's document from the sandbox's scratch folder (/out), and a voice memo from the chat's folder.
// The sandbox, and a bot's command in the chat's folder, can leave a link there to a file of this server's (its
// settings, another home's files): the server, which may read more than the sandbox, never reads through it. A stand-in
// runsc plays the sandbox: it leaves the links the test names, then ends as a run that went well.

/** A WAV's bytes as Piper writes one: its 44-byte head (22,050 samples a second) and `samples` 16-bit samples. */
function wav(samples) {
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write("RIFF", 0, "latin1");
  bytes.writeUInt32LE(22050, 24);
  samples.forEach((sample, index) => bytes.writeInt16LE(sample, 44 + index * 2));
  return bytes;
}

/**
 * Office apps for a chat's bot, on a server whose runsc stand-in leaves, on each run, once it has read all it was given:
 * `outLinks` in the run's /out ({ name: target }) and `links` ({ path: target }), as `plant` names them given the
 * store and the bot's place.
 */
async function officeWith(context, plant) {
  const dir = await tempFolder(context, "mb-office-outputs-");
  const tools = path.join(dir, "tools");
  const toolbox = path.join(dir, "toolbox");
  await mkdir(path.join(toolbox, "etc"), { recursive: true });
  await writeFile(path.join(toolbox, "etc", "mercbot-toolbox"), "");
  for (const bin of ["wordcraft", "gridcraft", "deckcraft", "pdfcraft"]) {
    await mkdir(path.join(tools, "apps", bin, "bin"), { recursive: true });
    await writeFile(path.join(tools, "apps", bin, "bin", `${bin}-cli`), "");
  }
  await mkdir(path.join(tools, "piper"), { recursive: true });
  await writeFile(path.join(tools, "piper", "piper"), "");
  const store = fileStoreIn(path.join(dir, "files"));
  const place = store.placeFor({ homeId: 3, chatId: 12, chatKind: "public", botId: 7 });
  const { outLinks = {}, links = {} } = await plant({ store, place });
  const runsc = path.join(dir, "runsc");
  await writeFile(runsc, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (!args.includes("run")) process.exit(0);
const spec = JSON.parse(fs.readFileSync(path.join(args[args.indexOf("--bundle") + 1], "config.json"), "utf8"));
const out = (spec.mounts.find((mount) => mount.destination === "/out") || {}).source;
process.stdin.resume();
process.stdin.on("end", () => {
  for (const [name, target] of Object.entries(${JSON.stringify(outLinks)})) fs.symlinkSync(target, path.join(out, name));
  for (const [at, target] of Object.entries(${JSON.stringify(links)})) {
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.symlinkSync(target, at);
  }
  process.exit(0);
});
`);
  await chmod(runsc, 0o755);
  const env = testServerEnv({ MERCBOT_RUNSC: runsc, MERCBOT_TOOLS_DIR: tools, MERCBOT_TOOLBOX_DIR: toolbox, MERCBOT_SANDBOX_USER: "", MERCBOT_TOOLBOX_STORE: "" });
  return { apps: createOfficeApps({ store, env }), store, place };
}

/** A file of this server's that no bot may read, holding `bytes`. */
async function outsideFile(context, name, bytes) {
  const file = path.join(await tempFolder(context, "mb-office-outside-"), name);
  await writeFile(file, bytes);
  return file;
}

test("the viewer's pages are never read through a link the sandbox left in its scratch folder", async (context) => {
  const outside = await outsideFile(context, "secret.png", "the server's own");
  const { apps, store, place } = await officeWith(context, async () => ({ outLinks: { "page-1.png": outside } }));
  await store.write(place, "/files/chat/report.pdf", "%PDF-1.7");

  assert.deepEqual(await apps.pagesOf(place, "/files/chat/report.pdf"), { pages: [], more: false });
});

test("a record's document is never copied through a link the sandbox left in its scratch folder", async (context) => {
  const outside = await outsideFile(context, "secret.pdf", "the server's own");
  const { apps, place } = await officeWith(context, async () => ({ outLinks: { "document.pdf": outside } }));
  const target = path.join(path.dirname(outside), "record.pdf");

  await assert.rejects(apps.htmlToPdf(place, "<p>Invoice</p>", target), { message: "The document couldn't be made." });
  assert.equal(await readFile(target).catch(() => null), null);
});

test("a voice memo is never read through a link swapped in for it while Piper ran", async (context) => {
  const outside = await outsideFile(context, "secret.wav", wav([100, -200, 300]));
  const { apps, place } = await officeWith(context, async ({ store, place: chat }) => ({
    links: { [await store.resolve(chat, "/files/chat/Voice/memo.wav")]: outside }
  }));

  await assert.rejects(apps.voiceMemo(place, "Hello there.", "/files/chat/Voice/memo.wav"), { code: "files_file_gone" });
});
