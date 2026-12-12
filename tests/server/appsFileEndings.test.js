import assert from "node:assert/strict";
import test from "node:test";
import { createFileEndings } from "../../packages/apps/src/server/fileEndings.js";

// The data gate's transactions and the record files that wait for them to end (fileEndings.js, D-130). The database's
// transaction is a stand-in that runs the work twice, each time in a transaction of its own, as a deadlock's retry does:
// the first try is undone, the second commits. A real deadlock can't be made on cue, so this is where its retry is seen.
test("a deadlock's retry removes the files the undone try wrote, and once it commits only the files it cleared", async () => {
  const removed = [];
  const { withTransaction, filesEnding } = createFileEndings({
    open: async (_options, work) => {
      await work({ trx: {} }); // undone, as a deadlock's victim
      return work({ trx: {} });
    },
    removeAll: async (_ctx, paths) => {
      removed.push([...paths]);
    }
  });
  const ctx = { options: {} };
  let tries = 0;
  const answer = await withTransaction(ctx, async (txOptions) => {
    tries += 1;
    const ending = filesEnding(ctx, txOptions);
    ending.written.push(`picture-${tries}.png`);
    ending.cleared.push("old-picture.png");
    return tries;
  });
  assert.equal(answer, 2);
  assert.deepEqual(removed, [["picture-1.png"], ["old-picture.png"]]);
});
