import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";
import { createMeter, withoutSecrets } from "../../packages/account/src/server/meter.js";
import { deepinfra } from "../../packages/account/src/server/providers/deepinfra.js";
import { gemini } from "../../packages/account/src/server/providers/gemini.js";
import { AI_KINDS, WORK, aiFetch, aiKind, aiReady, aiSettingsNeeded, aiSettingsProblems, botsAiOff, checkAiSettings, modelSettings } from "../../packages/account/src/server/providers/index.js";
import { together } from "../../packages/account/src/server/providers/together.js";
import { botsMeter } from "../../packages/bots/src/server/model.js";
import { makePicture } from "../../packages/bots/src/server/pictureMaker.js";
import { tempFolder } from "../support/tempFolder.mjs";
import { installFetch } from "../support/routeFetch.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

const runFile = promisify(execFile);

// The three kinds of AI from settings (D-72): what startup asks for, where each kind of work runs, how a provider's
// failures are kept (through the meter's recordError), the balances providers report and the pictures' layer.
const ALL = Object.freeze({
  AI_PREMIUM_PROVIDER: "together",
  AI_PREMIUM_API_KEY: "premium-secret",
  AI_ECONOMY_PROVIDER: "deepinfra",
  AI_ECONOMY_API_KEY: "economy-secret",
  AI_IMAGES_PROVIDER: "gemini",
  AI_IMAGES_API_KEY: "images-secret"
});
const SECRETS = ["premium-secret", "economy-secret", "images-secret"];
/** The premium and economy AI set up, and no images. */
const { AI_IMAGES_PROVIDER: _type, AI_IMAGES_API_KEY: _key, ...TWO_KINDS } = ALL;
/**
 * Until `kept` holds `count` failures, a turn of the event loop at a time: the meter records a call's failure after the
 * call, without holding it up. Fails in words after 5 seconds, which only a hang takes.
 */
async function recorded(kept, count) {
  const end = Date.now() + 5000;
  while (kept.length < count) {
    if (Date.now() > end) assert.fail(`Never kept ${count} failures: ${JSON.stringify(kept)}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("any kind of AI may be left out without stopping startup", () => {
  assert.doesNotThrow(() => checkAiSettings(ALL));
  assert.doesNotThrow(() => checkAiSettings({}));
  assert.deepEqual(aiSettingsProblems({}), []);
  assert.deepEqual(aiSettingsProblems({ ...ALL, AI_ECONOMY_API_KEY: "  " }), []);
});

test("a staging or production start stops while MERCBOT_TRACE_DIR, which writes what the AI is sent to disk, is set", () => {
  for (const APP_ENV of ["staging", "production"]) {
    assert.throws(() => checkAiSettings({ ...ALL, APP_ENV, NODE_ENV: "production", MERCBOT_TRACE_DIR: "/tmp/traces" }), {
      message: `Mercbot's AI isn't set up. MERCBOT_TRACE_DIR is set, and it writes everything sent to the AI to disk: it's for development only, so remove it in ${APP_ENV}.`
    });
    assert.doesNotThrow(() => checkAiSettings({ ...ALL, APP_ENV, NODE_ENV: "production", MERCBOT_TRACE_DIR: "  " }), APP_ENV);
  }
  assert.doesNotThrow(() => checkAiSettings({ ...ALL, APP_ENV: "development", MERCBOT_TRACE_DIR: "/tmp/traces" }));
});

test("what a kind of AI still needs is its type and its key, or only the one missing", () => {
  assert.deepEqual(aiSettingsNeeded({}, "premium"), ["AI_PREMIUM_PROVIDER", "AI_PREMIUM_API_KEY"]);
  assert.deepEqual(aiSettingsNeeded({ ...ALL, AI_ECONOMY_API_KEY: "  " }, "economy"), ["AI_ECONOMY_API_KEY"]);
  assert.deepEqual(aiSettingsNeeded({ ...ALL, AI_IMAGES_PROVIDER: "" }, "images"), ["AI_IMAGES_PROVIDER"]);
  assert.deepEqual(aiSettingsNeeded(ALL, "premium"), []);
});

test("a kind of AI left out, or without its key, is off", () => {
  assert.equal(aiReady(TWO_KINDS, "images"), false);
  assert.equal(aiReady({ ...ALL, AI_IMAGES_API_KEY: " " }, "images"), false);
  assert.equal(aiReady(ALL, "images"), true);
});

test("startup stops only for a type a kind of AI doesn't accept, naming it, never a key", () => {
  assert.deepEqual(aiSettingsProblems({ ...ALL, AI_PREMIUM_PROVIDER: "deepseek", AI_IMAGES_PROVIDER: "together" }), [
    "AI_PREMIUM_PROVIDER is \"deepseek\", which Premium AI doesn't support: it can be \"together\".",
    "AI_IMAGES_PROVIDER is \"together\", which Images doesn't support: it can be \"gemini\"."
  ]);
  assert.throws(() => checkAiSettings({ ...ALL, AI_ECONOMY_PROVIDER: "toString" }), (error) => {
    assert.equal(
      error.message,
      "Mercbot's AI isn't set up. AI_ECONOMY_PROVIDER is \"toString\", which Slower, cheaper AI doesn't support: it can be \"deepinfra\"."
    );
    for (const secret of SECRETS) assert.ok(!error.message.includes(secret));
    return true;
  });
  // A key put in the provider setting by mistake isn't said back, so it never reaches the startup log.
  const misplaced = "tgp_v1_0123456789abcdefFAKEkey";
  assert.deepEqual(aiSettingsProblems({ ...ALL, AI_PREMIUM_PROVIDER: misplaced, AI_PREMIUM_API_KEY: "together" }), [
    "AI_PREMIUM_PROVIDER names a provider Premium AI doesn't support: it can be \"together\"."
  ]);
});

test("bots are off, saying which settings to add, until the premium and economy AI are both set up", () => {
  assert.equal(
    botsAiOff({}),
    "Bots can't work on this copy of Mercbot yet: its AI isn't set up. Whoever runs it sets AI_PREMIUM_PROVIDER, AI_PREMIUM_API_KEY, AI_ECONOMY_PROVIDER and AI_ECONOMY_API_KEY, then starts it again."
  );
  assert.equal(
    botsAiOff({ ...ALL, AI_ECONOMY_API_KEY: "" }),
    "Bots can't work on this copy of Mercbot yet: its AI isn't set up. Whoever runs it sets AI_ECONOMY_API_KEY, then starts it again."
  );
  assert.equal(botsAiOff(TWO_KINDS), "", "images isn't needed for bots to work");
  assert.equal(botsAiOff({ AI_PREMIUM_PROVIDER: "together", AI_ECONOMY_PROVIDER: "deepinfra", MERCBOT_TEST_AI_URL: "http://127.0.0.1:4999", APP_ENV: "test" }), "", "the stand-in needs no key");
});

test("the meter bots run on pauses every home with that notice, and is the account's own once the AI is set up", async () => {
  const meter = Object.freeze({ track: async (_who, run) => run(), pausedMessage: async () => null });
  assert.equal(botsMeter(meter, ALL), meter);
  const off = botsMeter(meter, { AI_PREMIUM_PROVIDER: "together", AI_PREMIUM_API_KEY: "premium-secret" });
  assert.equal(await off.pausedMessage("7"), botsAiOff({ AI_PREMIUM_PROVIDER: "together", AI_PREMIUM_API_KEY: "premium-secret" }));
  assert.equal(
    await off.pausedMessage("7"),
    "Bots can't work on this copy of Mercbot yet: its AI isn't set up. Whoever runs it sets AI_ECONOMY_PROVIDER and AI_ECONOMY_API_KEY, then starts it again."
  );
  assert.equal(off.track, meter.track);
});

test("a kind of AI without its type or key sends nothing, and says which setting is missing", async (context) => {
  let sent = 0;
  installFetch(context, async () => {
    sent += 1;
    return new Response("{}");
  });
  await assert.rejects(aiFetch({ ...ALL, AI_PREMIUM_API_KEY: "" }, "chat")("https://api.together.xyz/v1/chat/completions", { body: "{}" }), {
    message: "Premium AI isn't set up here: AI_PREMIUM_API_KEY isn't set."
  });
  await assert.rejects(aiFetch({}, "background")("https://d", { body: "{}" }), {
    message: "Slower, cheaper AI isn't set up here: AI_ECONOMY_PROVIDER and AI_ECONOMY_API_KEY aren't set."
  });
  assert.equal(sent, 0);
});

// Started as `npm start` starts it (server.js startServer), in a process of its own given only the test's environment and
// run in an empty folder, so it reads no .env: were the check gone, what it started would hold no real key.
test("a server refuses to start while a kind of AI names a type it doesn't accept", async (context) => {
  const folder = await tempFolder(context, "ai-kinds-");
  const start = `import { startServer } from ${JSON.stringify(new URL("../../server.js", import.meta.url).href)};
    try {
      const app = await startServer({ host: "127.0.0.1", port: 0 });
      await app.close();
      console.log("started");
    } catch (error) {
      console.log(String(error));
    }`;
  const env = testServerEnv({ APP_ENV: "test", AI_PREMIUM_PROVIDER: "deepseek", AI_PREMIUM_API_KEY: "premium-secret" });
  const { stdout } = await runFile(process.execPath, ["--input-type=module", "-e", start], { cwd: folder, env });
  assert.equal(stdout, "Error: Mercbot's AI isn't set up. AI_PREMIUM_PROVIDER is \"deepseek\", which Premium AI doesn't support: it can be \"together\".\n");
});

test("every kind of work runs on one of the three kinds, from one table", () => {
  const routes = Object.fromEntries(Object.entries(WORK).map(([id, work]) => [id, work.tier ? `${work.kind}/${work.tier}` : work.kind]));
  assert.deepEqual(routes, { chat: "premium", browser: "premium", build: "economy", background: "economy/flex", pictures: "images", photos: "images" });
  assert.deepEqual(
    Object.values(AI_KINDS).map((kind) => [kind.name, kind.providerSetting, kind.keySetting, Object.keys(kind.types)]),
    [
      ["Premium AI", "AI_PREMIUM_PROVIDER", "AI_PREMIUM_API_KEY", ["together"]],
      ["Slower, cheaper AI", "AI_ECONOMY_PROVIDER", "AI_ECONOMY_API_KEY", ["deepinfra"]],
      ["Images", "AI_IMAGES_PROVIDER", "AI_IMAGES_API_KEY", ["gemini"]]
    ]
  );
});

/** A meter whose failures go to `kept`, and a fetch whose answer is `provider.answer(url, init)`, for the test. */
function failingProvider(context) {
  const kept = [];
  // Recorded nowhere: what these calls used isn't what's checked here.
  const recorder = { open: async () => ({}), finish: async () => {} };
  const meter = createMeter({ recorder, recordError: async (failure) => kept.push(failure) });
  const provider = { kept, meter, answer: null };
  installFetch(context, async (url, init) => provider.answer(url, init));
  return provider;
}

test("a provider's failure is kept in its own words, without the key or any part of it", async (context) => {
  const provider = failingProvider(context);
  const { kept, meter } = provider;
  provider.answer = () => new Response(JSON.stringify({ error: { message: "Invalid API key provided: premium-secret (request 0123456789abcdef0123456789abcdef42)" } }), { status: 401 });
  const send = aiFetch(ALL, "chat");
  await meter.track({ userId: "1" }, () => send("https://api.together.xyz/v1/chat/completions", { body: "{}" }));
  await recorded(kept, 1);
  assert.deepEqual(kept, [{ kind: "premium", provider: "together", status: 401, message: "Invalid API key provided: [key] (request […])" }]);

  // Part of a key said back, its start or its end, goes too, with the word around it.
  kept.length = 0;
  provider.answer = () => new Response(JSON.stringify({ error: { message: "Incorrect API key provided: premium-****ret. Check it." } }), { status: 401 });
  await meter.track({ userId: "1" }, () => send("https://t", { body: "{}" }));
  await recorded(kept, 1);
  assert.equal(kept[0].message, "Incorrect API key provided: [key] Check it.");
  assert.equal(withoutSecrets("Key ****-premium-secret!", "premium-secret"), "Key [key]");
});

test("a call that got no answer is a failure, unless its caller stopped it; one outside tracked work is kept nowhere", async (context) => {
  const provider = failingProvider(context);
  const { kept, meter } = provider;
  const send = aiFetch(ALL, "chat");
  provider.answer = () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(meter.track({ userId: "1" }, () => aiFetch(ALL, "pictures")("https://g", { body: "{}" })), /fetch failed/u);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(meter.track({ userId: "1" }, () => send("https://t", { body: "{}", signal: stop.signal })), /fetch failed/u);
  // A request that ran out of its own time (as Gemini's 150 s) is a failure, unlike one its caller stopped.
  const timedOut = AbortSignal.abort(new DOMException("The operation timed out.", "TimeoutError"));
  await assert.rejects(meter.track({ userId: "1" }, () => send("https://t", { body: "{}", signal: timedOut })), /fetch failed/u);
  provider.answer = () => new Response("Service unavailable", { status: 503 });
  await send("https://t", { body: "{}" });
  await recorded(kept, 2);
  assert.deepEqual(
    kept,
    [
      { kind: "images", provider: "gemini", status: null, message: "fetch failed" },
      { kind: "premium", provider: "together", status: null, message: "fetch failed" }
    ],
    "a stopped call is no failure, nor one outside tracked work"
  );
});

test("a Flex call DeepInfra refused and then answered at Standard is no failure", async (context) => {
  const provider = failingProvider(context);
  const { kept, meter } = provider;
  let tries = 0;
  provider.answer = () => new Response("{}", { status: (tries += 1) === 1 ? 429 : 200 });
  await meter.track({ userId: "1" }, () => aiFetch(ALL, "background")("https://d", { body: JSON.stringify({ messages: [] }) }));
  assert.equal(tries, 2);
  // A failure the meter does keep, sent after: it's kept after anything the Flex call left to keep, so once it's in,
  // the Flex call's refusal would be too.
  provider.answer = () => new Response("Service unavailable", { status: 503 });
  await meter.track({ userId: "1" }, () => aiFetch(ALL, "chat")("https://t", { body: "{}" }));
  await recorded(kept, 1);
  assert.deepEqual(kept, [{ kind: "premium", provider: "together", status: 503, message: "Service unavailable" }]);
});

test("DeepInfra's balance comes from its billing checklist; Together and Gemini report none", async () => {
  const asked = [];
  const answering = (status, body) => async (url, init) => {
    asked.push({ url: String(url), key: new Headers(init.headers).get("authorization") });
    return new Response(JSON.stringify(body), { status });
  };
  assert.deepEqual(await deepinfra.balance("k", answering(200, { stripe_balance: -12.5, recent: 3 })), { amount: 12.5, currency: "USD" });
  assert.deepEqual(asked[0], { url: "https://api.deepinfra.com/payment/checklist", key: "Bearer k" });
  assert.deepEqual(await deepinfra.balance("k", answering(200, { stripe_balance: 4 })), { amount: -4, currency: "USD" }, "money owed is below zero");
  await assert.rejects(deepinfra.balance("k", answering(403, {})), /DeepInfra answered 403/u);
  await assert.rejects(deepinfra.balance("k", answering(200, { stripe_balance: null })), /no balance/u);
  assert.equal(Object.hasOwn(together, "balance"), false);
  assert.equal(Object.hasOwn(gemini, "balance"), false);
});

test("pictures are drawn by the images kind's layer, and a refusal says why in the bot's words", async (context) => {
  const sent = [];
  let answer = { status: 200, body: { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "cG5n" } }] } }] } };
  installFetch(context, async (url, init) => {
    sent.push({ url: String(url), key: new Headers(init.headers).get("x-goog-api-key"), body: JSON.parse(init.body) });
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
  const picture = await makePicture(ALL, "A cake", [{ type: "image/jpeg", data: Buffer.from("jpg") }]);
  assert.deepEqual(picture, { data: Buffer.from("png"), type: "image/png" });
  assert.equal(sent[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent");
  assert.equal(sent[0].key, "images-secret");
  assert.deepEqual(sent[0].body.contents[0].parts, [{ inlineData: { mimeType: "image/jpeg", data: Buffer.from("jpg").toString("base64") } }, { text: "A cake" }]);
  // Every harm category is set at its strictest (D-90).
  assert.deepEqual(sent[0].body.safetySettings, [
    { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_LOW_AND_ABOVE" },
    { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_LOW_AND_ABOVE" },
    { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_LOW_AND_ABOVE" },
    { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_LOW_AND_ABOVE" }
  ]);
  const refusal = async (status, body) => {
    answer = { status, body };
    return makePicture(ALL, "A cake").then(() => "made", (error) => error.message);
  };
  assert.equal(
    await refusal(429, { error: { message: "Quota exceeded, limit: 0" } }),
    "Making pictures isn't switched on for this copy of Mercbot yet (the picture service's billing isn't set up), so say you can't make pictures right now."
  );
  assert.equal(
    await refusal(402, { error: { message: "Your prepayment credits are depleted." } }),
    "Making pictures isn't switched on for this copy of Mercbot yet (the picture service's billing isn't set up), so say you can't make pictures right now."
  );
  assert.equal(await refusal(429, { error: { message: "Slow down" } }), "The picture service is at its limit right now; try again later.");
  assert.equal(await refusal(400, { error: { message: "Bad image" } }), "Bad image");
  assert.equal(await refusal(200, { candidates: [{ finishReason: "IMAGE_SAFETY" }] }), "The picture couldn't be made (IMAGE_SAFETY). Try describing it differently.");
  assert.equal(await refusal(200, { promptFeedback: { blockReason: "SAFETY" } }), "The picture couldn't be made (SAFETY). Try describing it differently.");
  const { AI_IMAGES_API_KEY: _key, ...withoutImages } = ALL;
  assert.equal(
    await makePicture(withoutImages, "A cake").then(() => "made", (error) => error.message),
    "Pictures aren't set up on this copy of Mercbot. Tell the person that plainly, in one line: you can't make or edit pictures here."
  );
});

test("a test copy with a stand-in model sends every kind there, needs no key, and never reaches a provider; staging and production ignore it", async (context) => {
  const standIn = "http://127.0.0.1:4999";
  const types = { AI_PREMIUM_PROVIDER: "together", AI_ECONOMY_PROVIDER: "deepinfra", AI_IMAGES_PROVIDER: "gemini" };
  const env = { ...types, MERCBOT_TEST_AI_URL: `${standIn}/`, APP_ENV: "test" };
  assert.deepEqual(aiSettingsNeeded(env, "premium"), [], "no key is needed");
  for (const kind of ["premium", "economy", "images"]) {
    const ai = aiKind(env, kind);
    assert.deepEqual([ai.standIn, ai.layer.baseURL, ai.apiKey, aiReady(env, kind)], [true, `${standIn}/${kind}`, "stand-in", true], kind);
    assert.equal(Object.hasOwn(ai.layer, "balance") || Object.hasOwn(ai.layer, "billingUrl"), false, `${kind}: no balance or billing page`);
  }
  assert.equal(aiKind(env, "economy").layer.model, deepinfra.model, "the provider's model and needs stay");
  assert.equal(modelSettings(env, "chat").baseURL, `${standIn}/premium`);

  const sent = [];
  installFetch(context, async (url) => {
    sent.push(String(url));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "cG5n" } }] } }] }), { status: 200 });
  });
  await makePicture(env, "A cake");
  assert.deepEqual(sent, [`${standIn}/images/models/gemini-3.1-flash-image:generateContent`], "pictures go to the stand-in too");
  await assert.rejects(aiFetch(env, "chat")("https://api.together.xyz/v1/chat/completions", { body: "{}" }), /stand-in model at http:\/\/127\.0\.0\.1:4999\/premium, so a request for https:\/\/api\.together\.xyz wasn't sent/u);
  assert.equal(sent.length, 1, "nothing else went out");

  // A test copy that inherited a key stays on the stand-in: only a Preview says it uses its own keys.
  const inherited = aiKind({ ...env, AI_PREMIUM_API_KEY: "premium-secret" }, "premium");
  assert.deepEqual([inherited.standIn, inherited.layer.baseURL, inherited.apiKey], [true, `${standIn}/premium`, "stand-in"], "an inherited key reaches no provider");
  for (const notQuite of ["0", "yes", "true", ""]) {
    assert.equal(aiKind({ ...env, AI_PREMIUM_API_KEY: "premium-secret", MERCBOT_PREVIEW_AI_KEYS: notQuite }, "premium").standIn, true, notQuite);
  }

  // A Preview keeps its AI keys (D-118, MERCBOT_PREVIEW_AI_KEYS=1, which develop.js sets): a kind given its own key uses
  // its provider beside the stand-in; the others stay on the stand-in.
  const preview = { ...env, MERCBOT_PREVIEW_AI_KEYS: "1", AI_PREMIUM_API_KEY: "premium-secret" };
  const keyed = aiKind(preview, "premium");
  assert.deepEqual([keyed.standIn, keyed.layer.baseURL, keyed.apiKey], [false, together.baseURL, "premium-secret"], "a kind with its key uses its provider");
  assert.equal(aiKind(preview, "economy").standIn, true, "a kind without one stays on the stand-in");

  // A development copy uses it too; staging and production, which refuse development shortcuts (APP_ENV, D-87), never
  // do: there each kind is its provider's, with its key, as before. A copy that doesn't say where it runs is refused.
  assert.equal(aiKind({ ...env, APP_ENV: "development" }, "premium").standIn, true);
  assert.throws(() => aiKind({ ...types, MERCBOT_TEST_AI_URL: standIn }, "premium"), /APP_ENV is not set/u);
  for (const live of [{ APP_ENV: "staging" }, { APP_ENV: "production" }]) {
    const copy = { ...ALL, ...live, MERCBOT_TEST_AI_URL: standIn };
    const ai = aiKind(copy, "premium");
    assert.deepEqual([ai.standIn, ai.layer, ai.apiKey], [false, together, "premium-secret"], JSON.stringify(live));
    assert.deepEqual(aiSettingsNeeded({ ...types, ...live, MERCBOT_TEST_AI_URL: standIn }, "premium"), ["AI_PREMIUM_API_KEY"], "the key is needed there");
  }
});
