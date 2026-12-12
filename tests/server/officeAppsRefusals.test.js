import assert from "node:assert/strict";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createOfficeApps } from "../../packages/files/src/server/officeApps.js";
import { testServerEnv } from "../support/testEnv.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// What a bot's office apps session refuses (officeApps.js session): an app that isn't one of the four, and a tool its app
// doesn't have. The server has a stand-in runsc, whose sandbox answers an app's MCP initialize and tools/list, the
// toolbox and the apps' programs, so the apps are available as they are where gVisor is installed.

/** An office apps' session for a chat's bot, on a server with the stand-in runsc, the toolbox and the apps. */
async function officeSession(context) {
  const dir = await tempFolder(context, "mb-office-refusals-");
  const tools = path.join(dir, "tools");
  const toolbox = path.join(dir, "toolbox");
  await mkdir(path.join(toolbox, "etc"), { recursive: true });
  await writeFile(path.join(toolbox, "etc", "mercbot-toolbox"), "");
  for (const bin of ["wordcraft", "gridcraft", "deckcraft", "pdfcraft"]) {
    await mkdir(path.join(tools, "apps", bin, "bin"), { recursive: true });
    await writeFile(path.join(tools, "apps", bin, "bin", `${bin}-cli`), "");
  }
  const runsc = path.join(dir, "runsc");
  await writeFile(runsc, `#!/bin/sh
for arg do case "$arg" in run|delete) verb="$arg"; break ;; esac; done
[ "$verb" = run ] || exit 0
while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) printf '%s\\n' '{"jsonrpc":"2.0","id":1,"result":{}}' ;;
    *'"tools/list"'*) printf '%s\\n' '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"open","description":"Opens a document."}]}}' ;;
  esac
done
`);
  await chmod(runsc, 0o755);
  const env = testServerEnv({ MERCBOT_RUNSC: runsc, MERCBOT_TOOLS_DIR: tools, MERCBOT_TOOLBOX_DIR: toolbox, MERCBOT_SANDBOX_USER: "", MERCBOT_TOOLBOX_STORE: "" });
  const store = fileStoreIn(path.join(dir, "files"));
  const session = createOfficeApps({ store, env }).session(store.placeFor({ homeId: 3, chatId: 12, chatKind: "public", botId: 7 }));
  context.after(() => session.close());
  return session;
}

test("an app that isn't one of the office apps is refused, naming the four", async (context) => {
  const session = await officeSession(context);

  await assert.rejects(session.help("paint"), { message: "There's no app called paint. Use one of: word, sheet, slides, pdf." });
});

test("a tool its app doesn't have is refused, naming the app", async (context) => {
  const session = await officeSession(context);
  assert.equal(await session.help("word"), "open: Opens a document.");

  await assert.rejects(session.help("word", "nope"), { message: "WordCraft has no tool called nope." });
});
