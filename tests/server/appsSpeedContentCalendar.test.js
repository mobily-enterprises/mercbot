import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What the Publishing desk's posts_follow_* jobs cost a run as a kind's channels grow: the posts not yet out of a kind's
// channels are read together, 100 channels and a page of posts a read, not one read per channel, so the run's 200 record
// calls go on saving posts. Counted as the script makes them, through the script checks' own records.
const READS = new Set(["list", "get", "totals", "query"]);
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const desk = __testables.TEMPLATES.find((entry) => entry.key === "content_calendar");

async function run(scriptKey, input, records) {
  const script = desk.scripts.find((entry) => entry.key === scriptKey);
  const calls = [];
  const counting = {
    run: (job) => pool.run({
      ...job,
      call: (group, operation, args) => {
        // A post an updateMany saves is counted as its own save.
        if (group === "records" && operation === "updateMany") calls.push(...args[1].map(({ id, values }) => ({ operation: "update", id, values })));
        else if (group === "records") calls.push({ operation, id: args[1], values: args[2] });
        return job.call(group, operation, args);
      }
    })
  };
  const { runTests } = createScriptChecks({ pool: counting, ready: null });
  const [result] = await runTests({ ...script, tests: [{ name: "counted", input, records }] }, templateTables(desk));
  if (result.error) throw new Error(`${scriptKey}: ${result.error}`);
  return { value: result.got ?? null, reads: calls.filter((call) => READS.has(call.operation)).length, saves: calls.filter((call) => call.operation === "update") };
}

/** One kind of channel, its limit now 300, with `channels` channels, each with one post not yet out still at 280. */
const kindWithChannels = (channels) => ({
  publishing_brands: [{ name: "Lantern Coffee" }],
  publishing_kinds: [{ name: "X post", family: "Social", max_characters: 300 }],
  publishing_channels: Array.from({ length: channels }, (_, index) => ({ name: `On X ${index + 1}`, brand: "1", kind: "1" })),
  publishing_posts: Array.from({ length: channels }, (_, index) => ({ title: `Post ${index + 1}`, text: "Soon.", channel: String(index + 1), status: "Queued", brand: "1", kind: "X post", family: "Social", limit: 280 }))
});
const kindChanged = { changes: [{ action: "update", changed: ["max_characters"], record: { id: "1" } }] };

test("posts_follow_kind reads a kind's posts not yet out the same for 3 channels as for 60, and saves each stale one", async () => {
  const few = await run("posts_follow_kind", kindChanged, kindWithChannels(3));
  const many = await run("posts_follow_kind", kindChanged, kindWithChannels(60));
  assert.deepEqual([few.value, many.value], [{ posts: 3 }, { posts: 60 }]);
  assert.deepEqual(many.saves.map((call) => [Number(call.id), call.values.limit]).sort((a, b) => a[0] - b[0]), Array.from({ length: 60 }, (_, index) => [index + 1, 300]));
  // The kind's channels, their kinds, and one read of their posts.
  assert.deepEqual([few.reads, many.reads], [3, 3]);
});
