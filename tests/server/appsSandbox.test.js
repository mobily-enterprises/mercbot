import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { runFunction, runScript } from "../../packages/apps/src/shared/sandbox.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { __testables as webAccessTestables, createWebAccess } from "../../packages/apps/src/server/webAccess.js";
import { nextSlot, nextSlotOf } from "../../packages/apps/src/server/scriptSchedule.js";
import { isPrivateAddress } from "../../packages/account/src/server/publicAddress.js";
import { seal, vaultKey } from "../../packages/account/src/server/vaultCrypto.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { jobSchedule } from "../../packages/apps/src/shared/schedules.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

const { originOf } = webAccessTestables;
// The pool's wall clock (scriptPool.js) runs on a clock the test moves; the sandbox's own CPU limit on the real one.
const POOL = "apps/src/server/scriptPool.js";
/** A host call's stand-in that never answers, and a promise of its first call. */
function unanswered() {
  let heard;
  const called = new Promise((resolve) => {
    heard = resolve;
  });
  return { called, call: () => (heard(), new Promise(() => {})) };
}

/** Scripts' web access on a home whose web list's rows are `rows`, with `options` (env, insecure) over an empty env. */
const webAccessOn = (rows, options = {}) => createWebAccess({ resources: { appWebAccess: { queryAll: async () => rows }, auditEvents: {} }, env: {}, sealed: sealedValuesFor(options.env ?? {}), ...options });

// The script sandbox (D-35): runaway scripts are stopped without affecting the server, only JSON
// crosses, host calls are answered one at a time, and the pool keeps working afterwards.
test("scripts run sealed off, and runaway ones are stopped", async (context) => {
  const clock = moduleClock(context, POOL);
  const pool = createScriptPool({ warm: 1, size: 2 });
  context.after(() => pool.close());
  const calls = [];
  const run = (code, extra = {}) => pool.run({ code, input: { n: 3 }, cpuMs: 300, memory: 16 * 1024 * 1024, wallMs: 3000, host: { records: { list: true } }, call: async (group, name, args) => {
    calls.push([group, name, args]);
    return [{ id: "1", name: args[0] }];
  }, ...extra });
  const failure = async (code, message, extra) => assert.equal((await run(code, extra).catch((error) => error)).message, message, code);

  const ok = await run("async function main(input) { console.log('n is', input.n); const rows = await records.list('people'); return { double: input.n * 2, first: rows[0].name } }");
  assert.deepEqual(ok.value, { double: 6, first: "people" });
  assert.deepEqual(ok.logs, ["n is 3"]);
  assert.equal(ok.calls, 1);
  assert.deepEqual(calls, [["records", "list", ["people"]]]);
  assert.equal((await run("function main(input) { return input.n + 1 }")).value, 4, "a plain main works too");

  await failure("function main() { for (;;) {} }", "it ran too long");
  await failure("function main() { const deeper = (n) => deeper(n + 1) + 1; return deeper(0) }", "it went too deep (stack overflow)");
  await failure("function main() { return 'x'.repeat(64 * 1024 * 1024) }", "it used too much memory");
  await failure("async function main() { await new Promise(() => {}) }", "it waited for something that never happens");
  await failure("function main() { return /(a+)+$/.test('a'.repeat(40) + 'b') }", "it ran too long");
  await failure("const x = 1", "the script must define a function called main");
  await failure("function main( {", "SyntaxError: invalid property name");
  await failure("async function main() { return await records.missing() }", "TypeError: not a function");
  // The server's own objects aren't there: no require, process or network.
  assert.deepEqual((await run("function main() { return [typeof require, typeof process, typeof fetch, typeof setTimeout] }")).value, ["undefined", "undefined", "undefined", "undefined"]);
  assert.deepEqual((await run("function main() { return { when: new Date(0), fn: () => 1, list: [1, undefined] } }")).value, { when: "1970-01-01T00:00:00.000Z", list: [1, null] }, "only JSON comes back");
  // Running out of time while answers keep coming is "ran too long", not "never happens".
  await failure("async function main() { let n = 0; for (;;) { n += (await records.list('x')).length; for (let i = 0; i < 2000; i += 1) n += i } }", "it ran too long");
  // A worker stuck past its wall time is replaced; the next run still works.
  const slow = unanswered();
  const stuck = run("async function main() { await records.list('slow') }", { wallMs: 1000, call: slow.call }).catch((error) => error);
  await slow.called;
  await clock.advance(1000);
  assert.equal((await stuck).message, "it ran longer than 1 second");
  assert.equal((await run("function main() { return 'fine' }")).value, "fine");
});

test("formula functions are pure, quick and synchronous", async () => {
  const quickjs = await newQuickJSWASMModuleFromVariant(variant);
  assert.equal(runFunction(quickjs, "function main(amount) { return Math.round(amount * 0.22) }", [1000]), 220);
  assert.throws(() => runFunction(quickjs, "function main() { for (;;) {} }", []), { message: "it ran too long" });
  assert.throws(() => runFunction(quickjs, "async function main() { return 1 }", []), { message: "a function used in formulas can't be async" });
  assert.throws(() => runFunction(quickjs, "function main() { return records.list() }", []), { message: "ReferenceError: 'records' is not defined" });
});

// Guest code that runs while its arguments are handed in or its answer read (its own JSON.parse or stringify, a toJSON)
// counts toward its time, so it can't hold the server's main thread, where formula functions run, past it.
const BUSY = "const end = Date.now() + 400; while (Date.now() < end) {}";
test("a formula function's own JSON.parse, run as its arguments are handed in, is stopped at its time limit", async () => {
  const quickjs = await newQuickJSWASMModuleFromVariant(variant);
  assert.throws(() => runFunction(quickjs, `JSON.parse = function () { ${BUSY}; return 1 }; function main() { return 2 }`, [1]), { message: "it ran too long" });
});

test("a formula function's own JSON.stringify, run as its answer is read, is stopped at its time limit", async () => {
  const quickjs = await newQuickJSWASMModuleFromVariant(variant);
  assert.throws(() => runFunction(quickjs, `JSON.stringify = function () { ${BUSY}; return "1" }; function main() { return 2 }`, []), { message: "it ran too long" });
});

test("a script's answer whose toJSON keeps running is stopped at its time limit", async () => {
  const quickjs = await newQuickJSWASMModuleFromVariant(variant);
  const code = `async function main() { return { toJSON() { ${BUSY}; return 1 } } }`;
  await assert.rejects(runScript(quickjs, { code, input: null, cpuMs: 100, call: async () => null }), { message: "it ran too long" });
});

test("a host call's answer whose then getter keeps running is stopped at the script's time limit", async () => {
  const quickjs = await newQuickJSWASMModuleFromVariant(variant);
  const code = `Object.defineProperty(Object.prototype, "then", { get() { ${BUSY}; return undefined } });
    async function main() { await records.list(); return 1 }`;
  const run = runScript(quickjs, { code, input: null, cpuMs: 100, host: { records: { list: true } }, call: async () => ({ rows: [] }) });
  await assert.rejects(run, { message: "it ran too long" });
});

// A run frees every value it made in QuickJS however it ends, so its runtime is freed: one still alive makes QuickJS
// refuse (it aborts, printing "Assertion failed: list_empty(&rt->gc_obj_list) … JS_FreeRuntime") and the worker that ran
// it is retired.
/** `quickjs`, with whether each runtime a run made was freed, in order. */
function watchedFrees(quickjs) {
  const freed = [];
  const watched = {
    newRuntime: (...args) => {
      const runtime = quickjs.newRuntime(...args);
      const dispose = runtime.dispose.bind(runtime);
      runtime.dispose = () => {
        try {
          dispose();
          freed.push(true);
        } catch (error) {
          freed.push(false);
          throw error;
        }
      };
      return runtime;
    }
  };
  return { watched, freed };
}

test("a run whose input can't be handed in still frees its runtime", async () => {
  const { watched, freed } = watchedFrees(await newQuickJSWASMModuleFromVariant(variant));
  const run = (code, input) => runScript(watched, { code, input, cpuMs: 100, call: async () => null });
  await assert.rejects(run("function main(input) { return input }", 10n), { message: "Do not know how to serialize a BigInt" });
  await assert.rejects(run(`JSON.parse = function () { ${BUSY}; return 1 }; function main() { return 2 }`, 1), { message: "it ran too long" });
  assert.deepEqual(freed, [true, true]);
});

test("a run whose answer can't be read out still frees its runtime", async () => {
  const { watched, freed } = watchedFrees(await newQuickJSWASMModuleFromVariant(variant));
  const run = (code) => runScript(watched, { code, input: null, cpuMs: 100, call: async () => null });
  await assert.rejects(run("async function main() { const answer = {}; answer.self = answer; return answer }"), { message: "TypeError: circular reference" });
  await assert.rejects(run(`async function main() { return { toJSON() { ${BUSY}; return 1 } } }`), { message: "it ran too long" });
  assert.deepEqual(freed, [true, true]);
});

test("a script's call to a listed IPv6 address of the private network is refused before connecting", async () => {
  // Each origin is on the home's list, so only the private address check stands in the way.
  const web = webAccessOn([{ headers: null }]);
  for (const [address, host] of [["https://[::1]/x", "::1"], ["https://[::ffff:127.0.0.1]/x", "::ffff:7f00:1"], ["https://[fe80::1]/x", "fe80::1"]]) {
    await assert.rejects(web.fetch(address, {}, {}), { message: `${host} is a private network address` }, address);
  }
});

test("the home's web list still lists its addresses without the vault key, each with secret headers marking theirs unavailable", async () => {
  // A header sealed under some key: without MERCBOT_VAULT_KEY its names can't be read, but the Scripts tab still loads.
  const sealed = { v: 1, iv: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", data: "AA==" };
  const rows = [{ origin: "https://a.example", headers: sealed }, { origin: "https://b.example", headers: null }];
  const web = webAccessOn(rows);
  assert.deepEqual(await web.list({}), [
    { origin: "https://a.example", secretHeaders: [], secretHeadersUnavailable: true },
    { origin: "https://b.example", secretHeaders: [] }
  ]);
  // Sealed under another key than the server's now: the same.
  const otherKey = webAccessOn(rows, { env: { MERCBOT_VAULT_KEY: Buffer.alloc(32, 7).toString("base64") } });
  assert.deepEqual((await otherKey.list({}))[0], { origin: "https://a.example", secretHeaders: [], secretHeadersUnavailable: true });
});

test("the Scripts tab's address list is refused with what to do next: too many, a header name, secret headers without the vault", async () => {
  const web = webAccessOn([]);
  const many = Array.from({ length: 51 }, (_, index) => ({ origin: `https://a${index}.example` }));
  await assert.rejects(web.set({}, many, {}), { message: "Scripts may call at most 50 addresses: remove one you no longer use first." });
  await assert.rejects(web.set({}, [{ origin: "https://a.example", headers: { X_API_KEY: "s" } }], {}), {
    message: "\"X_API_KEY\" isn't a header name: use letters, digits and hyphens, such as X-Api-Key."
  });
  await assert.rejects(web.set({}, [{ origin: "https://a.example", headers: { "X-Api-Key": "s" } }], {}), {
    message: "Secret headers can't be kept on this server: its vault isn't set up. Save the address without them; whoever runs this copy sets MERCBOT_VAULT_KEY."
  });
});

// A call has 10 seconds in all (help/apps-logic.md), not 10 between bytes: an address that keeps sending a little
// never holds the connection past them. The stand-in answers on this machine, so `insecure` lets it be listed.
test("a script's call to an address that keeps answering a byte at a time ends at 10 seconds in all", async (context) => {
  const clock = moduleClock(context, "apps/src/server/webAccess.js");
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.write("a");
  });
  server.on("connection", (socket) => sockets.add(socket));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  const web = webAccessOn([{ headers: null }], { insecure: true });
  const asked = new Promise((resolve) => server.once("request", resolve));
  const call = web.fetch(`http://127.0.0.1:${server.address().port}/drip`, {}, {}).then(
    () => "answered",
    (error) => error.message
  );
  // Where the call stands after the event loop has had its turns.
  const now = () => Promise.race([call, new Promise((resolve) => setImmediate(() => resolve("still open")))]);
  await asked;
  await clock.advance(9999);
  assert.equal(await now(), "still open");
  await clock.advance(1);
  assert.equal(await now(), "the address didn't finish answering within 10 seconds");
  assert.equal(clock.timeouts(), 0);
});

// A script names the address; the server alone says which host it is for. A Host header of the script's own would
// send the address's secret headers to another site behind the same server or CDN (its TLS name follows the header).
test("a script's call can't name its own Host, so an address's secret headers reach only that address", async (context) => {
  const heard = [];
  const server = http.createServer((request, response) => {
    heard.push({ host: request.headers.host, key: request.headers["x-api-key"] ?? null });
    response.end("ok");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => server.close());
  const env = { MERCBOT_VAULT_KEY: Buffer.alloc(32, 3).toString("base64") };
  const web = webAccessOn([{ headers: seal({ "X-Api-Key": "s3cret" }, vaultKey(env)) }], { env, insecure: true });
  const address = `http://127.0.0.1:${server.address().port}/hello`;
  for (const name of ["Host", "host", "Connection", "Transfer-Encoding", "Content-Length"]) {
    await assert.rejects(web.fetch(address, { headers: { [name]: "other.example" } }, {}), {
      message: `"${name}" is a header the server sets itself: a script's call goes only to the address it names.`
    }, name);
  }
  assert.deepEqual(heard, [], "nothing was sent");
  assert.equal((await web.fetch(address, { headers: { "X-Trace": "1" } }, {})).text, "ok");
  assert.deepEqual(heard, [{ host: `127.0.0.1:${server.address().port}`, key: "s3cret" }], "the address's own host, with its secret header");
});

test("private, loopback and cloud metadata addresses are private; public ones aren't", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.20.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a00:1", "0.0.0.0"]) assert.equal(isPrivateAddress(address), true, address);
  for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:808:808"]) assert.equal(isPrivateAddress(address), false, address);
});

test("a web address's origin is its https scheme and host; another scheme has none", () => {
  assert.equal(originOf("https://api.example.com/v1/x?y=1"), "https://api.example.com");
  assert.equal(originOf("ftp://example.com"), null);
});

test("a job's next run is the next hourly, daily or weekly slot after now, in its time zone", () => {
  const from = new Date("2026-10-29T10:15:00Z");
  assert.equal(nextSlot({ every: "hour", at: "00:30" }, from).toISOString(), "2026-10-29T10:30:00.000Z");
  assert.equal(nextSlot({ every: "hour", at: "00:00" }, from).toISOString(), "2026-10-29T11:00:00.000Z");
  assert.equal(nextSlot({ every: "day", at: "08:00", timeZone: "Europe/Rome" }, from).toISOString(), "2026-10-30T07:00:00.000Z", "08:00 in Rome is 07:00 UTC in winter");
  assert.equal(nextSlot({ every: "day", at: "12:00", timeZone: "Europe/Rome" }, from).toISOString(), "2026-10-29T11:00:00.000Z");
  assert.equal(nextSlot({ every: "week", day: 1, at: "09:00", timeZone: "UTC" }, from).toISOString(), "2026-11-02T09:00:00.000Z", "the next Monday");
});

test("an hourly job runs at its minutes on the local clock, in a time zone a half or three quarters of an hour off UTC", () => {
  const from = new Date("2026-10-29T10:15:00Z");
  // 10:15 UTC is 15:45 in Kolkata (UTC+5:30) and 16:00 in Kathmandu (UTC+5:45).
  assert.equal(nextSlot({ every: "hour", at: "00:00", timeZone: "Asia/Kolkata" }, from).toISOString(), "2026-10-29T10:30:00.000Z", "16:00 in Kolkata");
  assert.equal(nextSlot({ every: "hour", at: "00:20", timeZone: "Asia/Kolkata" }, from).toISOString(), "2026-10-29T10:50:00.000Z", "16:20 in Kolkata");
  assert.equal(nextSlot({ every: "hour", at: "00:00", timeZone: "Asia/Kathmandu" }, from).toISOString(), "2026-10-29T11:15:00.000Z", "17:00 in Kathmandu, never the moment it is");
  assert.equal(nextSlot({ every: "hour", at: "00:15", timeZone: "Europe/Rome" }, from).toISOString(), "2026-10-29T11:15:00.000Z", "a whole hour off UTC is as before");
});

test("a job's next run every 15 minutes, on chosen weekdays, or monthly on a day or the last day (D-140)", () => {
  const at = (iso) => new Date(iso);
  assert.equal(nextSlot({ every: "15min" }, at("2026-11-27T10:07:12Z")).toISOString(), "2026-11-27T10:15:00.000Z");
  assert.equal(nextSlot({ every: "15min" }, at("2026-11-27T10:45:00Z")).toISOString(), "2026-11-27T11:00:00.000Z", "never the moment it is");
  // Friday 27 November 2026, 10:00 UTC: weekdays at 08:00 next run Monday; Friday and Saturday's next is Saturday.
  assert.equal(nextSlot({ every: "day", days: [1, 2, 3, 4, 5], at: "08:00" }, at("2026-11-27T10:00:00Z")).toISOString(), "2026-11-30T08:00:00.000Z");
  assert.equal(nextSlot({ every: "day", days: [5, 6], at: "08:00" }, at("2026-11-27T10:00:00Z")).toISOString(), "2026-11-28T08:00:00.000Z");
  assert.equal(nextSlot({ every: "month", dayOfMonth: 1, at: "09:00" }, at("2026-11-27T10:00:00Z")).toISOString(), "2026-12-01T09:00:00.000Z");
  assert.equal(nextSlot({ every: "month", dayOfMonth: "last", at: "17:00" }, at("2026-01-31T18:00:00Z")).toISOString(), "2026-02-28T17:00:00.000Z", "February's last day");
  assert.equal(nextSlot({ every: "month", dayOfMonth: "last", at: "17:00", timeZone: "Australia/Perth" }, at("2026-11-27T10:00:00Z")).toISOString(), "2026-11-30T09:00:00.000Z", "17:00 in Perth");
});

test("a job on the home's time zone runs at its hour where the home is (D-308)", async () => {
  const from = new Date("2026-11-27T10:00:00Z");
  const perth = async () => "Australia/Perth";
  // 10:00 UTC is 18:00 in Perth (UTC+8): its next 07:30 is the 28th's, 23:30 UTC on the 27th.
  assert.equal((await nextSlotOf({ every: "day", at: "07:30", timeZone: "home" }, perth, from)).toISOString(), "2026-11-27T23:30:00.000Z");
  assert.equal((await nextSlotOf({ every: "week", day: 1, at: "07:30", timeZone: "home" }, perth, from)).toISOString(), "2026-11-29T23:30:00.000Z", "Monday 07:30 in Perth");
  assert.equal((await nextSlotOf({ every: "day", at: "07:30", timeZone: "Europe/Rome" }, perth, from)).toISOString(), "2026-11-28T06:30:00.000Z", "a named zone is its own, whatever the home's");
});

test("a job's timetable on the home's time zone is kept so and said so in words (D-308)", () => {
  const { checkScript } = createScriptChecks({ pool: null, ready: null });
  const checked = checkScript({ key: "morning", kind: "job", summary: "Says what to use first", code: "async function main() {}", tests: [{}], settings: { every: "day", at: "07:30", timeZone: "home" } }, []);
  assert.deepEqual([checked.errors, checked.settings], [[], { every: "day", at: "07:30", timeZone: "home" }]);
  assert.equal(jobSchedule({ every: "week", day: 1, at: "07:30", timeZone: "home" }), "Every Monday at 07:30 (the home's time zone)");
});

test("a job's timetable is said in words, with its time zone", () => {
  assert.equal(jobSchedule({ every: "15min" }), "Every 15 minutes");
  assert.equal(jobSchedule({ every: "day", days: [1, 2, 3, 4, 5], at: "08:00" }), "Every weekday at 08:00 (UTC)");
  assert.equal(jobSchedule({ every: "day", days: [0, 6], at: "10:00", timeZone: "Europe/Rome" }), "Every Sunday, Saturday at 10:00 (Europe/Rome)");
  assert.equal(jobSchedule({ every: "month", dayOfMonth: "last", at: "17:00" }), "Every month on the last day at 17:00 (UTC)");
});

test("a job's weekdays are kept sorted once each, and a timetable that can't run is refused in words", () => {
  const { checkScript } = createScriptChecks({ pool: null, ready: null });
  const job = (settings) => checkScript({ key: "tidy", kind: "job", summary: "Tidies", code: "async function main() {}", tests: [{}], settings }, []);
  assert.deepEqual(job({ every: "day", days: [5, 1, 1], at: "08:00" }).settings.days, [1, 5]);
  assert.equal(job({ every: "month", dayOfMonth: "last", at: "08:00" }).settings.dayOfMonth, "last");
  const refused = (settings) => job(settings).errors.map((error) => [error.path, error.message]);
  assert.deepEqual(refused({ every: "week", days: [1] }), [
    ["settings.days", "with every day, the weekdays it runs on: 0 (Sunday) to 6 (Saturday), e.g. [1, 2, 3, 4, 5]."],
    ["settings.day", "the weekday, 0 (Sunday) to 6 (Saturday)."]
  ]);
  assert.deepEqual(refused({ every: "month", dayOfMonth: 31 }), [["settings.dayOfMonth", 'the day of the month: 1 to 28, or "last".']]);
  assert.deepEqual(refused({ every: "minute" }), [["settings.every", "a job runs every 15min, hour, day, week or month, or on a watch: { watch: { table, on, condition? } }."]]);
});

test("a script's saved tests sort a list as a live run does, a sort given as a list too", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const tables = [{ key: "deals", label: "Deals", obsolete: false, fields: [{ key: "amount", label: "Amount", type: "number", options: {}, obsolete: false }] }];
  const code = "async function main(input) { return (await records.list('deals', { sort: input.sort })).map((deal) => deal.amount) }";
  const records = { deals: [{ amount: 1 }, { amount: 3 }, { amount: 2 }] };
  const results = await runTests({ kind: "action", code, tests: [
    { name: "text", input: { sort: "-amount" }, records, expect: [3, 2, 1] },
    { name: "list", input: { sort: ["-amount"] }, records, expect: [3, 2, 1] }
  ] }, tables);
  assert.deepEqual(results, [{ name: "text", passed: true }, { name: "list", passed: true }]);
});

// A saved test's answer from a connected app is the real call's (appConnected.js run): an answer with an error is the
// app's refusal, which the script sees thrown, its reason the error's message, as a live run does (D-136).
test("a script's saved test of a connected account's refusal throws it, as a live run does", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const code = `async function main() {
  try {
    return await connected.run("google-calendar", "delete_calendar_event", { eventId: "g-1" });
  } catch (error) {
    return { refused: error.message };
  }
}`;
  const results = await runTests({ kind: "action", code, tests: [
    { name: "refused", input: {}, connected: { "google-calendar.delete_calendar_event": { error: "Not allowed" } }, expect: { refused: "Not allowed" } },
    { name: "done", input: {}, connected: { "google-calendar.delete_calendar_event": { status: "done" } }, expect: { status: "done" } }
  ] }, []);
  assert.deepEqual(results, [{ name: "refused", passed: true }, { name: "done", passed: true }]);
});

// A program on the computer (D-146) keeps its own time limit: while a script waits for one, its wall clock stands still,
// and it runs on once the answer comes; any other call's wait counts.
test("a script's wall clock stops while the computer runs its program", async (context) => {
  const clock = moduleClock(context, POOL);
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const run = (group, call) => pool.run({
    code: `async function main() { const answer = await ${group}.run(); return answer.exitCode; }`,
    input: null, cpuMs: 300, memory: 16 * 1024 * 1024, wallMs: 300,
    host: { [group]: { run: true } }, call
  });
  // The program takes twice the script's wall time; the script runs on once it answers.
  let answer;
  let heard;
  const called = new Promise((resolve) => {
    heard = resolve;
  });
  const computer = run("computer", () => new Promise((resolve) => {
    answer = () => resolve({ exitCode: 0 });
    heard();
  }));
  await called;
  await clock.advance(600);
  answer();
  assert.equal((await computer).value, 0);
  // Another call's wait counts.
  const web = unanswered();
  const waited = run("web", web.call).catch((error) => error);
  await web.called;
  await clock.advance(300);
  assert.equal((await waited).message, "it ran longer than its limit of less than a second");
});

/** The home's web list with `rows` stored, keeping what a save writes (`saved`), on `env`. */
function webListOn(rows, env) {
  const saved = [];
  const appWebAccess = {
    queryAll: async () => rows,
    withTransaction: async (_options, work) => work({}),
    deleteWhere: async () => {},
    createMany: async (made) => saved.push(...made)
  };
  return { saved, web: createWebAccess({ resources: { appWebAccess, auditEvents: { create: async () => {} } }, env, sealed: sealedValuesFor(env) }) };
}

// The Scripts tab lists an address whose secret headers this server can't read (no vault key, or another than they were
// sealed with) with none shown, and saves it back so (AppsScripts.vue): the rest of the list still saves, and those
// headers stay as they were for the key that reads them, never a server error.
test("the web list saves beside an address whose secret headers this server can't read, keeping them sealed", async () => {
  const sealed = seal({ "X-Api-Key": "s3cret" }, Buffer.alloc(32, 9));
  const rows = [{ origin: "https://a.example", headers: sealed }];
  for (const env of [{}, { MERCBOT_VAULT_KEY: Buffer.alloc(32, 7).toString("base64") }]) {
    const { saved, web } = webListOn(rows, env);
    await web.set("7", [{ origin: "https://a.example", headers: {} }, { origin: "https://b.example" }], {});
    assert.deepEqual(saved, [
      { origin: "https://a.example", headers: sealed, createdBy: "7" },
      { origin: "https://b.example", headers: null, createdBy: "7" }
    ], env.MERCBOT_VAULT_KEY ? "another key" : "no key");
  }
});

// A secret header is added to every call to its address (fetch), so one the server sets itself would do what a script's
// own Host can't: refused when saved, naming it.
test("the web list refuses a secret header the server sets itself, such as Host", async () => {
  const { saved, web } = webListOn([], { MERCBOT_VAULT_KEY: Buffer.alloc(32, 3).toString("base64") });
  for (const name of ["Host", "content-length"]) {
    await assert.rejects(web.set("7", [{ origin: "https://a.example", headers: { [name]: "other.example" } }], {}), {
      statusCode: 400,
      code: "apps_web_header_server",
      message: `"${name}" is a header the server sets itself, so it can't be a secret header: remove it.`
    }, name);
  }
  assert.deepEqual(saved, []);
});
