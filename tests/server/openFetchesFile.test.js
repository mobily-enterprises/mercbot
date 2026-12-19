import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { __testables } from "../../packages/computer/src/server/computers.js";

// A computer's folders are its server's copy of the chat's files, pulled as it woke (D-197): a file a bot made since, on
// another server, isn't on the computer until it's fetched. "Edit on computer" fetches the file to the computer's server
// first (existingFile pulls the folders again when it's missing), so its app finds it. Seen 19 Dec, on a copy with several servers: the
// desktop's check refused a spreadsheet the bot had just made, in 0.16 s, and the app never opened.
test("opening a file on a computer fetches it to the computer's server before its app's command is made", async (context) => {
  const tools = await mkdtemp(path.join(os.tmpdir(), "mercbot-open-fetch-"));
  context.after(() => rm(tools, { recursive: true, force: true }));
  await mkdir(path.join(tools, "apps"));
  const steps = [];
  const files = {
    store: {
      placeFor: (place) => ({ ...place }),
      existingFile: async (place, virtualPath) => steps.push(["fetched", place.homeId, place.chatId, virtualPath])
    }
  };
  const placeOf = async () => ({ workspaceId: "4", chatId: "114", chatKind: "private" });
  const box = { exec: (argv) => (steps.push(["command", argv.at(-1)]), argv) };
  const apps = __testables.desktopApps({ placeOf, botPlaceOf: async () => null }, { MERCBOT_TOOLS_DIR: tools }, files, new Map([["114", box]]));

  await apps.command("114", ":1", "/files/chat/rainy-day-plans-comparison.xlsx");

  assert.deepEqual(steps, [
    ["fetched", "4", "114", "/files/chat/rainy-day-plans-comparison.xlsx"],
    ["command", "/files/chat/rainy-day-plans-comparison.xlsx"]
  ]);
});
