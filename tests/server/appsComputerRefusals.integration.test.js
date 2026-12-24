import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { HostRefusal } from "../../packages/apps/src/server/hostRefusal.js";
import { createScriptComputer } from "../../packages/apps/src/server/scriptComputer.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// Programs on the app's bot's computer (D-146), refused before and around the run, which needs no sandbox: the files
// feature's programs are a stand-in here (tests/server/toolbox/appsComputer.toolbox.js runs the real ones). Where the
// server has no sandbox; at most 3 programs a button's run and 10 a job's; at most 3 records' files; keeping only in a
// file field; a home with no bot to run it; a draft's preview keeping nothing; a program's own refusals; and the
// computer's one call.

const RUN = `async function main(input) {
  const result = await computer.run(input);
  return { exitCode: result.exitCode, output: result.output, timedOut: result.timedOut, files: result.files, kept: result.kept };
}`;
const TESTS = [{ name: "answers the run", input: { command: "true" }, computer: { run: { exitCode: 0, output: "", timedOut: false, files: {}, kept: {} } }, expect: { exitCode: 0, output: "", timedOut: false, files: {}, kept: {} } }];
// The home's main bot, as the bots' directory answers it: the app has no bot of its own.
const MAIN = Object.freeze({ id: "41", name: "Main", color: "#1E86FC", shape: "cloud", archivedAt: null });
const DONE = Object.freeze({ exitCode: 0, output: "", seconds: 0, timedOut: false, files: {}, kept: {} });
/** The files feature's programs, as a stand-in: available, each run answered by `answer` (DONE), each request kept. */
const standIn = (answer = async () => DONE) => {
  const runs = [];
  return { runs, available: () => true, run: async (request) => (runs.push(request), answer(request)) };
};

test("programs on the computer, refused before and around the run", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-computer-refusals" });
  const { options } = home;
  let scripts = null;
  // What the server has: the home's main bot, and its programs (null before the files feature plugs in). Each test says
  // what it has first, so none depends on another's.
  let mainBot = MAIN;
  let programs = standIn();
  const serverHas = (given = {}) => {
    mainBot = given.mainBot === undefined ? MAIN : given.mainBot;
    programs = given.programs ?? standIn();
  };
  const directory = { findBot: async () => null, liveMainBot: async () => mainBot };
  const computer = () => programs;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), directory, computer });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  await registry.createTable(owner, { key: "books", fields: [{ key: "title", type: "text" }, { key: "file", type: "file" }, { key: "counts", type: "file" }] }, options);
  const book = await gate.create(home.ctx(owner), "books", { title: "Seeds" });
  await apps.createApp(owner, { name: "Runner" }, options);
  assert.deepEqual((await scripts.save(owner, "runner", { key: "run", kind: "action", summary: "Runs a program", code: RUN, tests: TESTS }, options)).errors, []);
  assert.deepEqual((await apps.saveDraft(owner, "runner", { home: "main", screens: { main: { content: [{ type: "text", value: "Runner" }] } } }, "", options)).errors ?? [], []);
  await apps.publish(owner, "runner", {}, options);
  const app = await apps.find("runner", options);
  const press = (input) => scripts.runNamed("action", app.id, "run", input, { kind: "button" }, null, options);
  /** What a person reads of the button's failure, with the script's own words. */
  const failed = (words) => ({ statusCode: 422, code: "apps_script_failed", message: `Something went wrong in “Runs a program”: ${words}` });
  // The host's computer calls for one button run, as scripts.js makes them, on the home's own handles and gate.
  const button = { kind: "action", workspaceId: home.workspaceId };
  const hostCalls = (ctx = {}) => createScriptComputer({ resources, gate, directory, computer })
    .forRun({ options, actor: { type: "script", id: "s1", name: "Runs a program" }, via: { kind: "script", appId: app.id, script: "run" }, ...ctx }, button);
  const counts = (await gate.tableFor("books", options)).table.fields.find((field) => field.key === "counts").id;

  await context.test("where the server has no sandbox, a program is refused in words", async () => {
    serverHas({ programs: { available: () => false, run: async () => assert.fail("never runs") } });
    await assert.rejects(press({ command: "true" }), failed("Apps can't run programs on this server: it has no computer for them (gVisor and its toolbox aren't installed)."));
  });

  await context.test("a button's run asking for more than 3 records' files is refused before the program runs", async () => {
    serverHas();
    const file = { table: "books", id: book.id, field: "file" };
    await assert.rejects(press({ command: "true", recordFiles: { "a.txt": file, "b.txt": file, "c.txt": file, "d.txt": file } }), failed("at most 3 recordFiles a run"));
    assert.deepEqual(programs.runs, []);
  });

  await context.test("a program can't keep a file in a field that isn't a file field", async () => {
    serverHas();
    await assert.rejects(press({ command: "true", keep: { "out.txt": { table: "books", id: book.id, field: "title" } } }), failed("Books has no file field \"title\" to keep out.txt in"));
    assert.deepEqual(programs.runs, []);
  });

  await context.test("a home with no bot whose computer can run it is refused", async () => {
    serverHas({ mainBot: null });
    await assert.rejects(press({ command: "true" }), failed("this home has no bot whose computer can run it"));
    assert.deepEqual(programs.runs, []);
  });

  await context.test("a draft's preview runs the program but keeps nothing on the record, noting what it would have kept", async () => {
    serverHas({ programs: standIn(async (request) => ({ ...DONE, kept: { "counts.txt": await request.keep["counts.txt"]("/work/counts.txt", 2) } })) });
    const practice = { simulated: [] };
    const answer = await hostCalls({ practice })("run", [{ command: "wc -w < book.txt > counts.txt", keep: { "counts.txt": { table: "books", id: book.id, field: "counts" } } }]);
    assert.deepEqual(answer.kept, { "counts.txt": { simulated: true, size: 2 } });
    assert.deepEqual(practice.simulated, [{ computer: { keep: "counts.txt" }, script: "run" }]);
    assert.deepEqual([programs.runs.length, (await gate.get(home.ctx(owner), "books", book.id))[counts] ?? null], [1, null], "it ran, and the record has no file");
  });

  await context.test("a program's own refusal reaches the script in its words alone", async () => {
    const words = "two of the files have the same name";
    serverHas({ programs: standIn(async () => {
      throw Object.assign(new Error(words), { programRefusal: "invalid" });
    }) });
    await assert.rejects(hostCalls()("run", [{ command: "true" }]), (error) => {
      assert.deepEqual([error.constructor, error.message, error.programRefusal, error.statusCode], [HostRefusal, words, undefined, undefined]);
      return true;
    });
  });

  await context.test("a computer that can't run programs now is refused as unavailable", async () => {
    const words = "This server is shutting down; try again in a moment.";
    serverHas({ programs: standIn(async () => {
      throw Object.assign(new Error(words), { programRefusal: "unavailable" });
    }) });
    await assert.rejects(hostCalls()("run", [{ command: "true" }]), { statusCode: 503, code: "apps_computer_unavailable", message: words });
  });

  await context.test("the computer has no call but run", async () => {
    serverHas();
    await assert.rejects(hostCalls()("stop", []), { message: "computer has no stop" });
  });

  // A button's person is waiting, so it runs at most 3 programs a run; a job, such as one checking a course's new
  // lessons, may run 10.
  const many = (count) => `async function main() { for (let i = 0; i < ${count}; i += 1) await computer.run({ command: "true" }); return ${count}; }`;
  await context.test("a button runs at most 3 programs a run", async () => {
    serverHas();
    assert.equal(await press({ command: "true" }).then((result) => result.exitCode), 0);
    const saved = await scripts.save(owner, "runner", { key: "four", kind: "action", summary: "Runs four", code: many(4), tests: [{ name: "runs", input: null, computer: { run: {} }, expect: 4 }] }, options);
    assert.deepEqual(saved.errors, []);
    await apps.publish(owner, "runner", {}, options);
    await assert.rejects(scripts.runNamed("action", app.id, "four", null, { kind: "button" }, null, options), {
      statusCode: 422,
      code: "apps_script_failed",
      message: "Something went wrong in “Runs four”: at most 3 computer.run a run"
    });
  });

  await context.test("a job runs at most 10 programs a run", async () => {
    serverHas();
    for (const [key, count] of [["ten", 10], ["eleven", 11]]) {
      const job = await scripts.save(owner, "runner", { key, kind: "job", summary: `Runs ${count}`, code: many(count), settings: { every: "hour" }, tests: [{ name: "runs", input: {}, computer: { run: {} }, expect: count }] }, options);
      assert.deepEqual(job.errors, []);
    }
    await apps.publish(owner, "runner", {}, options);
    await home.knex("app_scripts").where({ app_id: app.id, kind: "job", draft: false }).update({ next_run_at: new Date(Date.now() - 1000) });
    await scripts.runDue({ matchChanges: async () => ({ matches: [], count: 0 }) });
    const runs = await home.knex("app_script_runs as r").join("app_scripts as s", "s.id", "r.script_id").where("s.app_id", app.id).where("s.kind", "job").select("s.key", "r.ok", "r.error");
    assert.deepEqual(runs.map((run) => [run.key, run.ok, run.error]).sort(), [["eleven", false, "Error: at most 10 computer.run a run"], ["ten", true, null]]);
  });
});
