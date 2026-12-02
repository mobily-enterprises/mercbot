import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createFileStore } from "../../../packages/files/src/server/fileStore.js";
import { toolsDir } from "../../../packages/files/src/server/gvisor.js";
import { createOfficeApps } from "../../../packages/files/src/server/officeApps.js";
import { toolboxSkip } from "../../support/toolbox.mjs";
import { testServerEnv } from "../../support/testEnv.mjs";

// The office apps bots work with (D-20), in the bots' gVisor sandbox with the toolbox (D-49): a bot's app saves only
// into its place's folders, and its previews, text, charts and voice memos come from the apps there. Needs gVisor, the
// toolbox and the apps (scripts/install-tools.sh).
const places = createFileStore({ root: "", fallback: os.tmpdir(), ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
/** Chat `chatId` in home `homeId`, with bot `botId` at work there, in a Public chat. */
const at = (homeId, chatId, botId) => places.placeFor({ homeId, chatId, chatKind: "public", botId });

test("the office apps, in gVisor, save only into the bot's folders", { skip: toolboxSkip(["gvisor", "apps"]) }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-files-test-"));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const apps = createOfficeApps({ store, env: testServerEnv() });
  assert.equal(await apps.available(), true, "the server finds the apps and gVisor where this machine has them");
  const session = apps.session(at(3, 12, 7));
  try {
    await session.call("word", "new_document", {});
    await session.call("word", "type_text", { text: "Hello" });
    assert.equal((await session.call("word", "save_document", { path: "/files/chat/hello.docx" })).ok, true);
    assert.equal((await session.call("word", "save_document", { path: "/etc/hello.docx" })).ok, false);
    assert.deepEqual((await store.list(at(3, 12, 7))).chat.map((file) => file.path), ["/files/chat/hello.docx"]);
    const preview = await apps.pagesOf(at(3, 12, 7), "/files/chat/hello.docx");
    assert.equal(preview.pages.length, 1);
    assert.equal(preview.pages[0].subarray(1, 4).toString(), "PNG");
    assert.equal(await apps.textOf(at(3, 12, 7), "/files/chat/hello.docx"), "Hello\n");
    await apps.chartImage(at(3, 12, 7), { title: "Sales", categories: ["A", "B"], series: [{ name: "Sales", values: [3, 5] }] }, "/files/chat/chart.png");
    assert.equal((await fs.readFile(path.join(dir, "homes/3/chats/12/chart.png"))).subarray(1, 4).toString(), "PNG");
  } finally {
    session.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// The voice memos' speech (piper, which scripts/install-tools.sh installs with the toolbox): where this machine lacks it,
// the test says so rather than passing over its memo.
const PIPER = existsSync(path.join(toolsDir(process.env), "piper", "piper")) ? false : `piper isn't installed (${path.join(toolsDir(process.env), "piper")}): npm run tools:install`;

test("a voice memo is spoken in gVisor into the bot's folder", { skip: toolboxSkip(["gvisor"]) || PIPER }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-memo-test-"));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const apps = createOfficeApps({ store, env: testServerEnv() });
  try {
    const memo = await apps.voiceMemo(at(3, 12, 7), "Hello from the sandbox.", "/files/chat/Voice/memo.wav");
    assert.ok(memo.seconds > 0.5, JSON.stringify(memo));
    assert.equal((await fs.readFile(path.join(dir, "homes/3/chats/12/Voice/memo.wav"))).subarray(0, 4).toString(), "RIFF");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
