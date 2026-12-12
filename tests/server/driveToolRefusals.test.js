import assert from "node:assert/strict";
import test from "node:test";
import { buildDriveTools } from "../../packages/bots/src/server/driveTools.js";
import { appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// What the drive tools (D-42) refuse from the input alone: each refusal names what's missing, and comes before anything
// is asked of Google Drive and before any approval card.

/** The drive tools on the person's Google Drive, every action on; Drive is never reached, and attempts are kept. */
function driveTools(context) {
  const reached = routeFetch(context, {}, {
    record: ({ url }) => url,
    otherwise: (_url, { url }) => {
      throw new Error(`Drive isn't reached in these tests: ${url}`);
    }
  });
  const attempts = [];
  const tools = buildDriveTools({
    attempt: async (id, args) => {
      attempts.push([id, args]);
      return { status: "asked" };
    },
    attempted: [],
    removed: [],
    failed: (error) => ({ error: error.message }),
    account: () => undefined,
    pickDrive: async () => ({ pluginId: "google-drive", account: "pat@example.com", key: appKey("k") }),
    inTime: (work) => work,
    keep: async () => "/files/chat/Drive/x"
  });
  return { tools, attempts, reached };
}

test("drive_change refuses a change missing what it needs, before Drive or a card", async (context) => {
  const { tools, attempts, reached } = driveTools(context);
  const refused = [
    [{ action: "create_folder" }, "Give the name."],
    [{ action: "create_file", name: "notes.txt" }, "Give the file's text."],
    [{ action: "update", text: "New words" }, "Give the fileId."],
    [{ action: "copy" }, "Give the fileId."],
    [{ action: "share", fileId: "d1" }, "Give the email address to share with."],
    [{ action: "move", fileId: "d1" }, "Give a folder to move it to, a new name, or both."]
  ];
  for (const [input, error] of refused) assert.deepEqual(await tools.driveChange.execute(input), { error }, input.action);
  assert.deepEqual([attempts, reached], [[], []]);
});

test("drive_find details with no fileId is refused before Drive is asked", async (context) => {
  const { tools, reached } = driveTools(context);
  assert.deepEqual(await tools.driveFind.execute({ action: "details" }), { error: "Give the fileId." });
  assert.deepEqual(reached, []);
});

test("drive_read export with no format is refused before Drive is asked", async (context) => {
  const { tools, reached } = driveTools(context);
  assert.deepEqual(await tools.driveRead.execute({ action: "export", fileId: "d1" }), { error: "Say which format in format, e.g. pdf." });
  assert.deepEqual(reached, []);
});

test("drive_comments add or reply with no text is refused before Drive or a card", async (context) => {
  const { tools, attempts, reached } = driveTools(context);
  assert.deepEqual(await tools.driveComments.execute({ action: "add", fileId: "d1", text: "  " }), { error: "Give the comment's text." });
  assert.deepEqual(await tools.driveComments.execute({ action: "reply", fileId: "d1", commentId: "c1" }), { error: "Give the comment's text." });
  assert.deepEqual([attempts, reached], [[], []]);
});

test("drive_comments reply with no commentId is refused before Drive or a card", async (context) => {
  const { tools, attempts, reached } = driveTools(context);
  assert.deepEqual(await tools.driveComments.execute({ action: "reply", fileId: "d1", text: "Agreed." }), { error: "Give the commentId from list." });
  assert.deepEqual([attempts, reached], [[], []]);
});
