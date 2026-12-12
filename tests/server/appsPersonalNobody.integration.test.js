import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";

// A personal table (D-145) keeps each record its person's, set from who is acting: a call that names nobody (not a
// member's, not a bot's for a person, not a job's run, which names whose each record is) adds nothing to it.

test("a call naming no person adds no record to a personal table", async (context) => {
  const home = await appsHome(context, { slug: "apps-personal-nobody" });
  const { registry, gate } = appsParts(home);
  const owner = { type: "person", id: home.userId, name: "Ann" };
  await registry.createTable(owner, { key: "scores", personal: true, fields: [{ key: "game", type: "text" }] }, home.options);
  // The home's system call options, which carry no person, and no job's `everyone`.
  const nobody = { options: home.job, actor: { type: "system", id: null, name: "Nobody" }, via: { kind: "data" } };

  await assert.rejects(gate.create(nobody, "scores", { game: "Chess" }), {
    statusCode: 403,
    code: "apps_personal_nobody",
    message: "Scores is each person's own: only someone of this home adds to it."
  });
  assert.deepEqual((await gate.read({ ...nobody, everyone: true }, "scores")).records, [], "no record made");
});
