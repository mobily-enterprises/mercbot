import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { AppBusyError, DEFAULT_PACE, PACES, busyFor, createAppRequests, paceOf, spacing } from "../../packages/integrations/src/server/appRequests.js";
import { hearingAppWaits } from "../../packages/account/src/server/appWaits.js";
import { memoryTurns } from "../support/appKey.mjs";

// The one way every request reaches a connected account's app (D-96): each waits its turn in the account's Request pace,
// a share of the limit the app's plugin.json declares, and a busy answer holds the account's requests off for as long as
// the app asks. Here on a clock the test moves: the turns as plugin_account_turns keeps them, in memory.
const PLUGINS = new URL("../../plugins/", import.meta.url);

/** Every plugin that reaches a service of its own (a sign-in, its own connection point, or API credentials). */
async function connectable() {
  const found = [];
  for (const id of await readdir(PLUGINS)) {
    const plugin = JSON.parse(await readFile(new URL(`${id}/plugin.json`, PLUGINS), "utf8").catch(() => "null"));
    // An app reaching mail servers over IMAP and SMTP (`servers: "mail"`, an Email account) makes no web requests, so it
    // has no Request pace; one reaching a server the person names (`servers: "dav"`, CalDAV) has no published limit, and
    // is paced at the unknown one (appRequests.js UNKNOWN_LIMITS), with no choice of pace, as is a workspace the person
    // names (`servers: "workspace"`, a Vibe64 workspace, D-265).
    if (plugin && (plugin.oauth || plugin.mcp || plugin.credentials) && !plugin.servers) found.push({ id, ...plugin });
  }
  return found;
}

/**
 * The test's clock: Date and the pacer's waits for a turn on context.mock.timers, from 0. `now` reads it, and moving
 * `now` on moves it, as a caller waiting does; `passWaits()` passes every wait begun, each at its full length.
 */
function testClock(context) {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  return {
    get now() {
      return Date.now();
    },
    set now(at) {
      context.mock.timers.tick(at - Date.now());
    },
    passWaits: () => context.mock.timers.runAll()
  };
}

/**
 * An account's fetch on `held` (testClock), as one server's: each wait for a turn passes on it at its full length, as the
 * pacer begins it; `answer(url, init)` is the app. Its `clock` reads from 0 when it was made, and each send's time on it
 * is in `sent`.
 */
function onClock(held, answer, { pace = null, limits = { requests: 100, seconds: 1 }, turns = memoryTurns() } = {}) {
  const start = held.now;
  const clock = {
    get now() {
      return held.now - start;
    },
    set now(at) {
      held.now = start + at;
    }
  };
  const sent = [];
  const requests = createAppRequests({ turns, systemContext: () => ({}), now: () => clock.now });
  const paced = requests.fetchFor({ id: "7", pace }, { name: "Acme", limits }, async (url, init) => {
    sent.push(clock.now);
    return answer(url, init);
  });
  // A request's turn is taken without a timer of its own; once it has had a turn of the event loop, any wait it began
  // is passed, until it's done.
  async function fetch(url, init) {
    let done = false;
    const work = paced(url, init).finally(() => {
      done = true;
    });
    work.catch(() => {});
    for (;;) {
      await new Promise((resolve) => setImmediate(resolve));
      if (done) return work;
      held.passWaits();
    }
  }
  return { fetch, sent, clock, turns };
}
/** The most of `sent` (in time order) that fall in any one window of `windowMs`. */
function busiestWindow(sent, windowMs) {
  let most = 0;
  for (let start = 0, end = 0; start < sent.length; start += 1) {
    while (end < sent.length && sent[end] < sent[start] + windowMs) end += 1;
    most = Math.max(most, end - start);
  }
  return most;
}
const busy = (status, headers = {}, body = {}) => () => new Response(JSON.stringify(body), { status, headers });
const ok = () => new Response("{}", { status: 200 });

test("every app that reaches a service declares the service's limit, and where the number comes from", async () => {
  const plugins = await connectable();
  assert.deepEqual(plugins.map((plugin) => plugin.id).sort(), [
    "calendly", "github", "gmail", "google-calendar", "google-contacts", "google-drive", "notion", "onedrive", "outlook", "sedna", "todoist"
  ]);
  for (const plugin of plugins) {
    const { requests, seconds, source, says } = plugin.limits || {};
    assert.ok(requests > 0 && seconds > 0, `${plugin.id} declares limits: { requests, seconds }`);
    assert.match(String(source), /^https:\/\//u, `${plugin.id} names where its limit is published`);
    assert.ok(String(says).length > 10, `${plugin.id} says what the source says`);
  }
});

// What a limit says is what Connect apps shows; the number it keeps to is `requests`, so the words name that number.
test("every app's limit names, in its words, the number of requests it keeps to", async () => {
  for (const plugin of await connectable()) {
    const { requests, seconds, says } = plugin.limits;
    const number = requests === seconds ? "one request a second" : requests.toLocaleString("en-US");
    assert.match(says, new RegExp(`(?<![\\d,])${number}(?![\\d,])`, "u"), `${plugin.id}: "${says}" names ${number}`);
  }
});

// An app's skill.md (D-34) is the skill Connect apps lists among what the app brings, by its name and description.
test("every app with a skill.md lists that skill, by its name and description", async () => {
  for (const plugin of await connectable()) {
    const text = await readFile(new URL(`${plugin.id}/skill.md`, PLUGINS), "utf8").catch(() => null);
    if (text === null) continue;
    const head = text.split(/^---$/mu)[0];
    const name = /^name: (.+)$/mu.exec(head)?.[1];
    const description = /^description: (.+)$/mu.exec(head)?.[1];
    assert.deepEqual(plugin.skills, [{ name, description }], `${plugin.id}: its skills list ${name}`);
  }
});

test("a connection that never chose a pace is Gentle", () => {
  assert.equal(DEFAULT_PACE, "gentle");
  for (const account of [undefined, null, {}, { pace: null }, { pace: "" }, { pace: "turbo" }, { pace: "toString" }]) {
    assert.equal(paceOf(account), "gentle", JSON.stringify(account));
  }
  assert.deepEqual(Object.keys(PACES), ["gentle", "normal", "fast"]);
  assert.equal(paceOf({ pace: "fast" }), "fast");
  assert.deepEqual(spacing({ requests: 100, seconds: 1 }, undefined), spacing({ requests: 100, seconds: 1 }, "gentle"));
});

// For each app's published limit and each pace: one caller sending as fast as it's let, for three of the limit's
// windows. No window ever holds more than the pace's share; Gentle sends well below, Fast close to the limit.
// The busiest window, Gentle, Normal and Fast: the burst at once, then one each spacing, so one under the share, or a
// few more where the spacing rounds up to a whole millisecond.
const BUSIEST = {
  calendly: [4, 19, 44],
  github: [499, 1999, 4499],
  gmail: [29, 119, 269],
  "google-calendar": [59, 239, 539],
  "google-contacts": [5, 23, 53],
  "google-drive": [299, 1199, 2683],
  notion: [17, 71, 161],
  onedrive: [299, 1199, 2695],
  outlook: [999, 3999, 8977],
  sedna: [9, 39, 88],
  todoist: [99, 399, 899]
};
test("each pace keeps every app under its share of the service's own limit, in any window", async (context) => {
  const held = testClock(context);
  for (const plugin of await connectable()) {
    for (const [index, [pace, share]] of Object.entries(PACES).entries()) {
      const { fetch, sent, clock } = onClock(held, ok, { pace, limits: plugin.limits });
      const windowMs = plugin.limits.seconds * 1000;
      while (clock.now < 3 * windowMs) {
        // A turn further off than a caller waits is refused, with when the next goes: the caller tries again a second later.
        await fetch("https://app.example/").catch((error) => {
          assert.ok(error instanceof AppBusyError, error.message);
          clock.now += 1000;
        });
      }
      const allowed = plugin.limits.requests * share;
      const most = busiestWindow(sent, windowMs);
      assert.ok(most <= allowed, `${plugin.id} ${pace}: ${most} requests in one window, over ${allowed}`);
      assert.equal(most, BUSIEST[plugin.id][index], `${plugin.id} ${pace}: ${most} requests in its busiest window, of ${allowed}`);
    }
  }
});

test("busy answers, by each service's own signal", async (context) => {
  // A date the app names, and a reset time, are read against now: here the test's own, on a whole second.
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 2, 12, 0, 0) });
  const cases = [
    [new Response("", { status: 429, headers: { "retry-after": "7" } }), 7],
    [new Response("", { status: 429, headers: { "retry-after": new Date(Date.now() + 30000).toUTCString() } }), 30],
    [new Response("", { status: 429 }), 5],
    [new Response("", { status: 429, headers: { "retry-after": "99999" } }), 3600],
    [new Response("", { status: 529 }), 5],
    [new Response("", { status: 503, headers: { "retry-after": "12" } }), 12],
    [new Response("", { status: 503 }), null],
    [new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 90) } }), 90],
    [new Response("", { status: 429, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "40" } }), 40],
    [new Response("", { status: 403, headers: { "retry-after": "60" } }), 60],
    [new Response(JSON.stringify({ error: { errors: [{ reason: "userRateLimitExceeded" }] } }), { status: 403 }), 5],
    [new Response(JSON.stringify({ error: { errors: [{ reason: "insufficientPermissions" }] } }), { status: 403 }), null],
    [new Response("", { status: 403, headers: { "x-ratelimit-remaining": "12", "x-ratelimit-reset": "40" } }), null],
    [new Response("", { status: 500 }), null],
    [new Response("", { status: 200 }), null]
  ];
  for (const [response, seconds] of cases) {
    const found = await busyFor(response);
    if (seconds === null) assert.equal(found, null, `${response.status} ${JSON.stringify([...response.headers])}`);
    else assert.equal(found, seconds, `${response.status} ${JSON.stringify([...response.headers])}`);
  }
});

test("a short busy answer is waited out once, in turn; a second one, or a long one, is the app busy, with when to try again", async (context) => {
  const held = testClock(context);
  let answers = [busy(429, { "retry-after": "3" }), ok];
  const brief = onClock(held, () => answers.shift()());
  assert.equal((await brief.fetch("https://app.example/")).status, 200);
  assert.equal(brief.sent.length, 2);
  assert.equal(brief.sent[1] - brief.sent[0], 3000, "the second waited what the app asked");

  answers = [busy(429, { "retry-after": "2" }), busy(429, { "retry-after": "8" })];
  const twice = onClock(held, () => answers.shift()());
  await assert.rejects(twice.fetch("https://app.example/"), (error) => {
    assert.ok(error instanceof AppBusyError);
    assert.deepEqual([error.code, error.statusCode, error.seconds, error.message], ["integrations_app_busy", 503, 8, "Acme is busy: try again in 8 seconds. Nothing was done."]);
    return true;
  });
  assert.equal(twice.sent.length, 2, "never a loop");

  const long = onClock(held, busy(429, { "retry-after": "120" }));
  await assert.rejects(long.fetch("https://app.example/"), { code: "integrations_app_busy", seconds: 120 });
  assert.equal(long.sent.length, 1, "a long wait is reported at once");
  long.clock.now += 1000;
  await assert.rejects(long.fetch("https://app.example/"), {
    code: "integrations_app_busy",
    why: "busy",
    seconds: 119,
    message: "Acme is busy: try again in 119 seconds. Nothing was done."
  });
  assert.equal(long.sent.length, 1, "while the app asked to wait, nothing is sent to it, and the app is still the reason");
  long.clock.now += 120000;
  await assert.rejects(long.fetch("https://app.example/"), { code: "integrations_app_busy" });
  assert.equal(long.sent.length, 2, "once it's over, the next request goes");
});

test("a busy app's wait is said in seconds below two minutes, in whole minutes up to two hours, then in hours", () => {
  const said = (seconds) => new AppBusyError("Acme", seconds).message;
  assert.equal(said(1), "Acme is busy: try again in 1 second. Nothing was done.");
  assert.equal(said(119), "Acme is busy: try again in 119 seconds. Nothing was done.");
  assert.equal(said(120), "Acme is busy: try again in 2 minutes. Nothing was done.");
  assert.equal(said(121), "Acme is busy: try again in 3 minutes. Nothing was done.", "minutes are rounded up, never sooner than asked");
  assert.equal(said(3600), "Acme is busy: try again in 60 minutes. Nothing was done.");
  assert.equal(said(7200), "Acme is busy: try again in 2 hours. Nothing was done.");
  assert.equal(said(7201), "Acme is busy: try again in 3 hours. Nothing was done.");
  assert.equal(new AppBusyError("Acme", 3600).seconds, 3600, "the seconds stay as asked for whoever counts them");
});

// Waiting on the account's own Request pace is Mercbot's choice, never the app's: its words name the pace, not a busy app.
test("a wait for the account's Request pace is said as the pace, in the same units, never as the app being busy", () => {
  const said = (seconds) => new AppBusyError("Gmail", seconds, "pace");
  assert.equal(said(20).message, "Keeping to your Request pace for Gmail: next request in 20 seconds. Nothing was done.");
  assert.equal(said(120).message, "Keeping to your Request pace for Gmail: next request in 2 minutes. Nothing was done.");
  assert.deepEqual([said(20).code, said(20).why, new AppBusyError("Gmail", 20).why], ["integrations_app_busy", "pace", "busy"]);
});

test("a 503 to a change is never sent again: the app may have made it", async (context) => {
  const held = testClock(context);
  const change = onClock(held, busy(503, { "retry-after": "4" }, { error: "unavailable" }));
  const answer = await change.fetch("https://app.example/send", { method: "POST", body: "{}" });
  assert.equal(answer.status, 503, "the caller's to report");
  assert.equal(change.sent.length, 1);
  // A 429 to a change was refused before anything was done: waited out once, as for a read.
  let answers = [busy(429, { "retry-after": "1" }), ok];
  const refused = onClock(held, () => answers.shift()());
  assert.equal((await refused.fetch("https://app.example/send", { method: "POST", body: "{}" })).status, 200);
  assert.equal(refused.sent.length, 2);
});

test("an account's turns are one line for every server: two servers' requests together keep to its pace", async (context) => {
  const held = testClock(context);
  const turns = memoryTurns();
  const one = onClock(held, ok, { turns });
  const two = onClock(held, ok, { turns });
  for (let at = 0; at < 20; at += 1) await (at % 2 ? one : two).fetch("https://app.example/");
  // Sedna-sized limits, Gentle: 5 at once, then a turn every 200 ms, whichever server sends.
  const sent = [...one.sent, ...two.sent].sort((a, b) => a - b);
  assert.deepEqual(sent.slice(0, 5), [0, 0, 0, 0, 0]);
  assert.deepEqual(sent.slice(5).map((at, index) => at - (index + 1) * 200), Array(15).fill(0));
});

test("a turn further off than a caller waits isn't taken: the account's pace says when the next request goes, and nothing is sent", async (context) => {
  const held = testClock(context);
  const { fetch, sent, clock } = onClock(held, ok, { limits: { requests: 50, seconds: 60 } });
  // Gentle on 50 a minute: 2 at once, then a turn every 24 s, longer than a caller waits (20 s).
  await fetch("https://app.example/");
  await fetch("https://app.example/");
  await assert.rejects(fetch("https://app.example/"), {
    code: "integrations_app_busy",
    why: "pace",
    seconds: 24,
    message: "Keeping to your Request pace for Acme: next request in 24 seconds. Nothing was done."
  });
  assert.deepEqual([sent.length, clock.now], [2, 0]);
});

// A request that carries several of the app's calls (Gmail's batch of a page's messages) takes as many turns as it holds,
// as the app counts each against the account's limit: a batch of 40 spaces the next request as 40 single ones would,
// and the app never sees `turns`.
test("a batch of 40 calls takes 40 turns of the account's pace, and the next request waits for them", async (context) => {
  const held = testClock(context);
  // Gmail at Gentle: 15 at once, then one every 4 s; a turn more than 20 s off is the pace's, said to the caller.
  const limits = { requests: 300, seconds: 60 };
  assert.deepEqual(spacing(limits, "gentle"), { burst: 15, everyMs: 4000 });
  const asked = [];
  const { fetch, sent } = onClock(held, (_url, init) => {
    asked.push(init);
    return ok();
  }, { limits });
  await fetch("https://app.example/batch", { method: "POST", body: "40 calls", turns: 40 });
  assert.deepEqual(asked, [{ method: "POST", body: "40 calls" }], "the app gets the request without `turns`");
  // The next turn is 40 steps on, 26 past the burst: 104 s away.
  await assert.rejects(fetch("https://app.example/next"), { why: "pace", message: "Keeping to your Request pace for Acme: next request in 104 seconds. Nothing was done." });
  assert.deepEqual(sent, [0]);
  const one = onClock(held, ok, { limits });
  await one.fetch("https://app.example/batch", { method: "POST" });
  await one.fetch("https://app.example/next");
  assert.deepEqual(one.sent, [0, 0], "a request of one call takes one turn, within the burst");
});

// A date or reset moment the app names is read against the pacer's own clock, as every turn is, never the process's.
test("a busy answer's date and reset moment are read against the pacer's own clock", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 0 });
  const at = Date.UTC(2026, 11, 2, 12, 0, 0);
  const answers = [
    new Response("", { status: 429, headers: { "retry-after": new Date(at + 30000).toUTCString() } }),
    new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(at / 1000 + 90) } })
  ];
  const requests = createAppRequests({ turns: memoryTurns(), systemContext: () => ({}), now: () => at });
  const fetchAs = (id) => requests.fetchFor({ id }, { name: "Acme", limits: { requests: 100, seconds: 1 } }, async () => answers.shift());
  await assert.rejects(fetchAs("7")("https://app.example/"), { code: "integrations_app_busy", seconds: 30 });
  await assert.rejects(fetchAs("8")("https://app.example/"), { code: "integrations_app_busy", seconds: 90 });
});

// A bot's status line says when an app holds its step up (stepLine.js): each wait is told, before it, to whoever the work
// in progress has listening, with the app's name and why: the app asked (busy), or the account's pace (pace).
test("each wait is told to the work's listener: the app's name, why, and how long", async (context) => {
  const held = testClock(context);
  const heard = [];
  const listen = (work) => hearingAppWaits((...wait) => heard.push(wait), work);
  const answers = [busy(429, { "retry-after": "3" }), ok];
  const brief = onClock(held, () => answers.shift()());
  assert.equal((await listen(() => brief.fetch("https://app.example/"))).status, 200);
  assert.deepEqual(heard, [["Acme", "busy", 3000]]);

  heard.length = 0;
  // Gentle on 50 a minute: 2 at once, then a turn every 24 s; the third request's turn, 20 s off once 4 s have passed.
  const paced = onClock(held, ok, { limits: { requests: 50, seconds: 60 } });
  await listen(() => paced.fetch("https://app.example/"));
  await listen(() => paced.fetch("https://app.example/"));
  paced.clock.now += 4000;
  await listen(() => paced.fetch("https://app.example/"));
  assert.deepEqual(heard, [["Acme", "pace", 20000]], "a request sent at once has no wait to tell");
  await paced.fetch("https://app.example/").catch(() => {});
  assert.equal(heard.length, 1, "work nobody listens to tells nobody");

  heard.length = 0;
  // The app asked another request to wait 15 s, longer than one is waited out: this one waits the app's hold-off, so
  // the app is why, though it never answered this request busy.
  const turns = memoryTurns();
  const held15 = onClock(held, busy(429, { "retry-after": "15" }), { turns });
  await assert.rejects(held15.fetch("https://app.example/"), { why: "busy", seconds: 15 });
  const after = onClock(held, ok, { turns });
  await listen(() => after.fetch("https://app.example/"));
  assert.deepEqual(heard, [["Acme", "busy", 15000]]);
});
