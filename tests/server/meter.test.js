import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  createMeter, createMeteredFetch, keepingErrors, logUntrackedCalls, refusalOf, refuseWork, sendingFixedStart, sendingSharedStart, streamedUsageOf, untracked, usageOf
} from "../../packages/account/src/server/meter.js";
import { gemini } from "../../packages/account/src/server/providers/gemini.js";
import { callUsage, measuresOf } from "../../packages/account/src/server/usage.js";
import { installFetch } from "../support/routeFetch.mjs";

// Metering every AI call (D-56, D-73): written down before it goes out, recorded with the provider's own figures
// before the response is handed back, and as an estimate when it fails, is cut or comes back without them.

/**
 * The provider's stand-in for the test of `context`: `answer` answers each request from now on, and node:test puts the
 * real fetch back when the test ends.
 */
function standIn(context, answer) {
  installFetch(context, answer);
}

/** A recorder that keeps each call as it was opened, and how it ended; `refuse` is what opening throws. */
function keptCalls({ refuse = null } = {}) {
  const calls = [];
  return {
    calls,
    open: async (call) => {
      if (refuse) throw refuse;
      calls.push({ call, outcome: null });
      return { id: String(calls.length) };
    },
    finish: async (ticket, outcome) => {
      calls[Number(ticket.id) - 1].outcome = outcome;
    }
  };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const send = (env = {}, provider = "together") => createMeteredFetch(env, provider)("https://provider", { method: "POST", body: "x".repeat(400) });

test("the provider's own figures are read in each form it gives them", () => {
  assert.deepEqual(usageOf({ usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } } }), {
    state: "done", cacheHit: 40, cacheMiss: 60, output: 10
  });
  assert.deepEqual(usageOf({ usage: { prompt_cache_hit_tokens: 5, prompt_cache_miss_tokens: 7, completion_tokens: 3, estimated_cost: 0.001 }, service_tier: "flex" }), {
    state: "done", tier: "flex", reportedCost: 0.001, cacheHit: 5, cacheMiss: 7, output: 3
  });
  assert.deepEqual(usageOf({ usage: { input_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 5, output_tokens: 8 } }), {
    state: "done", cacheHit: 20, cacheMiss: 15, output: 8
  });
  const picture = {
    candidates: [{ content: { parts: [{ text: "Here" }, { inlineData: { mimeType: "image/png", data: "AAAA" } }] } }],
    usageMetadata: { promptTokenCount: 30, cachedContentTokenCount: 10, candidatesTokenCount: 1290 }
  };
  assert.deepEqual(usageOf(picture), { state: "done", cacheHit: 10, cacheMiss: 20, output: 1290, images: 1 }, "a Gemini picture counts as one");
  assert.equal(usageOf({ choices: [] }), null);
});

test("a streamed reply's figures come from its last chunk with usage, or Anthropic's start and delta", () => {
  const openai = ["data: {\"choices\":[]}", "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":4}}", "data: [DONE]"].join("\n");
  assert.deepEqual(streamedUsageOf(openai), { state: "done", cacheHit: 0, cacheMiss: 9, output: 4 });
  const anthropic = [
    "event: message_start",
    "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":12,\"cache_read_input_tokens\":3,\"output_tokens\":1}}}",
    "data: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":50}}"
  ].join("\n");
  assert.deepEqual(streamedUsageOf(anthropic), { state: "done", cacheHit: 3, cacheMiss: 12, output: 50 });
  assert.equal(streamedUsageOf("data: {\"choices\":[]}\n"), null);
});

test("each call is written down before it goes out and recorded before its answer comes back", async (context) => {
  const recorder = keptCalls();
  const meter = createMeter({ recorder });
  const order = [];
  standIn(context, async () => {
    order.push(`sent after ${recorder.calls.length} written down`);
    return json({ usage: { prompt_tokens: 100, completion_tokens: 10 } });
  });
  await meter.track({ userId: "1", botId: "2", workspaceId: "3", work: "build" }, () => send({}, "deepinfra"));
  assert.deepEqual(order, ["sent after 1 written down"]);
  assert.deepEqual(recorder.calls[0].call, {
    userId: "1", botId: "2", workspaceId: "3", task: undefined, work: "build", chatId: null, chatKind: null, appId: null, turnId: null,
    kind: undefined, provider: "deepinfra", startKey: null, model: null, requestChars: 400, mostOutput: undefined, capsOutput: false, pictures: 0, pictureSize: null
  });
  assert.deepEqual(recorder.calls[0].outcome, { state: "done", cacheHit: 0, cacheMiss: 100, output: 10 });
});

test("work that counts its own calls hears what each used, failed ones too, and nothing done outside it (D-115)", async (context) => {
  const recorder = keptCalls();
  const meter = createMeter({ recorder });
  const answers = [json({ usage: { prompt_tokens: 100, completion_tokens: 10, estimated_cost: 0.002 } }), json({ error: "busy" }, 503)];
  standIn(context, async () => answers.shift() ?? json({ usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  const calls = [];
  let carried;
  await meter.counting(calls, () => meter.track({ userId: "1", botId: "2" }, async () => {
    carried = meter.currentMeter();
    await send({}, "deepinfra");
    await send({}, "deepinfra");
  }));
  await meter.track({ userId: "1", botId: "2" }, () => send({}, "deepinfra"));
  assert.deepEqual(carried, { userId: "1", botId: "2" }, "what goes to another server carries no calls");
  assert.deepEqual(await Promise.all(calls), [
    { provider: "deepinfra", kind: undefined, state: "done", cacheHit: 0, cacheMiss: 100, output: 10, images: 0, reportedCost: 0.002 },
    { provider: "deepinfra", kind: undefined, state: "failed", cacheHit: 0, cacheMiss: 0, output: 0, images: 0 }
  ], "the two calls inside it; the third, outside, isn't counted");
  assert.equal(recorder.calls.length, 3, "all three are recorded as ever");
});

test("a call that can't be opened doesn't go out: the database is down, or the recorder refuses the work", async (context) => {
  let sent = 0;
  standIn(context, async () => {
    sent += 1;
    return json({});
  });
  const refused = () => refuseWork("This home's work is paused.", { code: "work_paused", notice: "(Paused.)" });
  await assert.rejects(createMeter({ recorder: keptCalls({ refuse: new Error("The database is down.") }) }).track({ userId: "1" }, () => send()), /database is down/u);
  await assert.rejects(createMeter({ recorder: keptCalls({ refuse: refused() }) }).track({ userId: "1" }, () => send()),
    (error) => error.status === 402 && error.code === "work_paused");
  assert.equal(sent, 0);
  assert.deepEqual(refusalOf(new Error("A step failed.", { cause: refused() })), { message: "This home's work is paused.", notice: "(Paused.)" },
    "found through what an error was caused by");
  assert.deepEqual(refusalOf(refuseWork("No.", { code: "no" })), { message: "No.", notice: "No." }, "the notice is the sentence unless given");
  assert.equal(refusalOf(new Error("A step failed.")), null);
});

test("a refusal may name what a person has to do (ask), which refusalOf answers with it, through its causes (D-281)", () => {
  const ask = { userId: "12", title: "Agree to how Mercbot uses AI", body: "Read how it uses AI, then agree.", actionLabel: "Review and agree", code: "ai_terms" };
  const refused = refuseWork("Agree first.", { code: "agree_first", notice: "(Agree first.)", ask });
  assert.deepEqual(refusalOf(new Error("A step failed.", { cause: refused })), { message: "Agree first.", notice: "(Agree first.)", ask });
  assert.throws(() => refuseWork("Agree first.", { code: "agree_first", ask: { ...ask, userId: "" } }),
    { name: "TypeError", message: "refuseWork's ask names a person (userId), a title, a body, an actionLabel and a code." });
});

test("work hears once that it has started working, when its first AI call goes out, and a refused call hasn't (D-132)", async (context) => {
  standIn(context, async () => json({ usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  const refused = refuseWork("This home's work is paused.", { code: "work_paused" });
  let started = 0;
  const onWork = () => {
    started += 1;
  };
  await assert.rejects(createMeter({ recorder: keptCalls({ refuse: refused }) }).track({ userId: "1", onWork }, () => send()),
    { status: 402, code: "work_paused", message: "This home's work is paused." });
  await createMeter({ recorder: keptCalls() }).track({ userId: "1" }, () => send());
  assert.equal(started, 0, "work whose call is refused, and other work, hasn't started");
  const recorder = keptCalls();
  const meter = createMeter({ recorder });
  const who = await meter.track({ userId: "1", onWork }, async () => {
    await send();
    // Calls inside work that counts its own calls, or inside more work tracked within it, are its calls too.
    await meter.counting([], () => send());
    await meter.track({ botId: "2" }, () => send());
    return meter.currentMeter();
  });
  assert.equal(started, 1, "it hears once, at its first call");
  assert.equal(recorder.calls.length, 3);
  assert.deepEqual(who, { userId: "1" }, "it isn't part of who the work is for");
});

test("a call is opened with the most it may cost, from the reply length and pictures it asks for", async (context) => {
  const recorder = keptCalls();
  standIn(context, async () => json({ usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  const fetch = createMeteredFetch({}, "gemini");
  await createMeter({ recorder }).track({ userId: "1" }, async () => {
    await fetch("https://provider", { method: "POST", body: JSON.stringify({ max_tokens: 900, messages: [] }) });
    await fetch("https://provider", { method: "POST", body: JSON.stringify({ generationConfig: { maxOutputTokens: 300, candidateCount: 2 } }) });
    await fetch("https://provider", { method: "POST", body: JSON.stringify({ generationConfig: { responseModalities: ["IMAGE"], candidateCount: 2 } }) });
    await fetch("https://provider", { method: "POST", body: JSON.stringify({ generationConfig: { responseModalities: ["IMAGE"] } }) });
  });
  assert.deepEqual(
    recorder.calls.map(({ call }) => [call.mostOutput, call.pictures]),
    [[900, 0], [300, 0], [undefined, 2], [undefined, 1]],
    "pictures only when a call asks for them: text candidates aren't pictures"
  );
});

test("a picture call is opened with the size it asks for, or none when it names none", async (context) => {
  const recorder = keptCalls();
  standIn(context, async () => json({ usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  const fetch = createMeteredFetch({}, "gemini");
  const asking = (generationConfig) => fetch("https://provider", { method: "POST", body: JSON.stringify({ generationConfig }) });
  await createMeter({ recorder }).track({ userId: "1" }, async () => {
    await asking({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:4", imageSize: "2K" } });
    await asking({ responseModalities: ["IMAGE"], imageConfig: { imageSize: "4K" } });
    await asking({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:4" } });
    await asking({ maxOutputTokens: 300, imageConfig: { imageSize: "2K" } });
  });
  assert.deepEqual(
    recorder.calls.map(({ call }) => [call.pictures, call.pictureSize]),
    [[1, "2K"], [1, "4K"], [1, null], [0, null]],
    "the provider's default size is named by none, and a call that asks for no picture has no size"
  );
});

test("a call is opened with the model it asks for, from its body or, as Gemini names it, its address", async (context) => {
  const recorder = keptCalls();
  standIn(context, async () => json({ usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  await createMeter({ recorder }).track({ userId: "1" }, async () => {
    await createMeteredFetch({}, "together")("https://provider/v1/chat/completions", { method: "POST", body: JSON.stringify({ messages: [], model: "deepseek-ai/DeepSeek-V4.1-Flash" }) });
    await createMeteredFetch({}, "gemini")("https://provider/v1beta/models/gemini-3.1-flash-image:generateContent", { method: "POST", body: "{}" });
    await createMeteredFetch({}, "gemini")(new URL("https://provider/v1beta/models/gemini-flash-latest:generateContent"), { method: "POST", body: "{}" });
    await createMeteredFetch({}, "together")("https://provider/v1/chat/completions", { method: "POST", body: JSON.stringify({ messages: [] }) });
  });
  assert.deepEqual(recorder.calls.map(({ call }) => call.model), ["deepseek-ai/DeepSeek-V4.1-Flash", "gemini-3.1-flash-image", "gemini-flash-latest", null]);
});

// One shared start for every home (D-274): a provider's cache only serves a prefix where the request lands, so every
// call that sends the shared start asks to be routed with the others (prompt_cache_key, which Together and DeepInfra
// route by), under a key the start itself names: the same for every home and server, new when the start changes.
test("a call that sends the shared start carries the key its provider routes such calls by; any other call carries none", async (context) => {
  const recorder = keptCalls();
  const sent = [];
  standIn(context, async (_input, init) => {
    sent.push(JSON.parse(init.body));
    return json({ usage: { prompt_tokens: 1, completion_tokens: 1 } });
  });
  const call = (system, rest) => createMeteredFetch({}, "together")("https://provider/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "deepseek-ai/DeepSeek-V4.1-Flash", messages: [{ role: "system", content: system }, ...rest.messages], tools: rest.tools })
  });
  await createMeter({ recorder }).track({ userId: "1" }, async () => {
    await sendingSharedStart(() => call("Mercbot's rules.", { messages: [{ role: "user", content: "Home one's notes" }], tools: [{ type: "function", function: { name: "a" } }] }));
    await sendingSharedStart(() => call("Mercbot's rules.", { messages: [{ role: "user", content: "Home two's notes" }], tools: [{ type: "function", function: { name: "b" } }] }));
    await sendingSharedStart(() => call("Mercbot's rules, changed.", { messages: [], tools: [] }));
    await call("Mercbot's rules.", { messages: [], tools: [] });
  });
  const keys = sent.map((body) => body.prompt_cache_key);
  assert.match(keys[0], /^mercbot-start-[0-9a-f]{24}$/u);
  assert.equal(keys[1], keys[0], "two homes' calls are routed as one group");
  assert.notEqual(keys[2], keys[0], "a changed start is a group of its own");
  assert.equal(keys[3], undefined, "a call that doesn't send the shared start asks for no group");
  assert.deepEqual(sent[0].messages, [{ role: "system", content: "Mercbot's rules." }, { role: "user", content: "Home one's notes" }], "the rest is sent as it was");
});

// The owner, 7 Dec: a warm-up is held back only by a call that sent all of what it warms. A call that begins with the
// shared start but goes on otherwise (an app's task on the fast AI, a goal round on the slow one) is still routed with
// the others, as it shares their beginning, but isn't recorded as sending the shared start.
test("a call that shares only the shared start's beginning is routed with it, and isn't recorded as sending it", async (context) => {
  const recorder = keptCalls();
  const sent = [];
  standIn(context, async (_input, init) => {
    sent.push(JSON.parse(init.body));
    return json({ usage: { prompt_tokens: 1, completion_tokens: 1 } });
  });
  const call = () => createMeteredFetch({}, "together")("https://provider/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "deepseek-ai/DeepSeek-V4.1-Flash", messages: [{ role: "system", content: "Mercbot's rules." }] })
  });
  await createMeter({ recorder }).track({ userId: "1" }, async () => {
    await sendingSharedStart(call);
    await sendingSharedStart(call, false);
  });
  assert.equal(sent[1].prompt_cache_key, sent[0].prompt_cache_key, "one group");
  assert.deepEqual(recorder.calls.map(({ call: opened }) => opened.sharedStart), [true, undefined]);
});

// A path whose system text is fixed (Stagehand's browser steps, the script writer, summaries…) is the same in every home
// too, so its calls ask to be routed together, under a key of their own (D-274): never the bots' shared start's, and
// never recorded as sending it, so they never hold its warm-up back.
test("a call that sends a fixed start of its own carries a key of its own, and isn't recorded as sending the shared start", async (context) => {
  const recorder = keptCalls();
  const sent = [];
  standIn(context, async (_input, init) => {
    sent.push(JSON.parse(init.body));
    return json({ usage: { prompt_tokens: 1, completion_tokens: 1 } });
  });
  const call = (system, words) => createMeteredFetch({}, "together")("https://provider/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "deepseek-ai/DeepSeek-V4.1-Flash", messages: [{ role: "system", content: system }, { role: "user", content: words }] })
  });
  await createMeter({ recorder }).track({ userId: "1" }, async () => {
    await sendingFixedStart("browser-step", () => call("Stagehand's act prompt.", "Click Send on home one's page"));
    await sendingFixedStart("browser-step", () => call("Stagehand's act prompt.", "Click Send on home two's page"));
    await sendingFixedStart("browser-step", () => call("Stagehand's extract prompt.", "Read the price"));
    await sendingSharedStart(() => call("Stagehand's act prompt.", "The same text, as the bots' start"));
  });
  const keys = sent.map((body) => body.prompt_cache_key);
  assert.match(keys[0], /^mercbot-browser-step-[0-9a-f]{24}$/u);
  assert.equal(keys[1], keys[0], "two homes' steps are routed as one group");
  assert.notEqual(keys[2], keys[0], "another fixed text is a group of its own");
  assert.match(keys[3], /^mercbot-start-/u, "the bots' shared start keeps its own name");
  assert.deepEqual(recorder.calls.map(({ call: opened }) => opened.sharedStart), [undefined, undefined, undefined, true]);
});

// Mercbot keeps no price list (D-272): its own recorder counts a call at what its provider reported, else unknown.
test("a call is recorded at its provider's reported cost, else as unknown, counted apart and never as $0", () => {
  const ticket = { provider: "together", requestChars: 400, pictures: 0 };
  assert.equal(callUsage(ticket, { state: "done", cacheMiss: 100, output: 10 }).costNano, null, "no report: unknown");
  assert.equal(callUsage({ ...ticket, provider: "deepinfra" }, { state: "done", cacheMiss: 100, reportedCost: 0.002 }).costNano, 2e6);
  assert.equal(callUsage(ticket, { state: "cut", outputChars: 40 }).costNano, null, "an estimate's cost is unknown too");
  assert.equal(callUsage(ticket, { state: "failed" }).costNano, 0, "a failed call cost nothing");
  const unknown = measuresOf({ kind: "premium", ...callUsage(ticket, { state: "done", cacheMiss: 100 }) });
  assert.deepEqual([unknown.costNano, unknown.unknownCostCalls], [0, 1], "a total adds nothing for it and counts it apart");
  assert.deepEqual([measuresOf({ kind: "premium", state: "done", costNano: 5 }).unknownCostCalls, measuresOf({ kind: "computer", state: "done", seconds: 9, costNano: 0 }).unknownCostCalls], [0, 0]);
});

// A recorder may answer a shorter reply than the call asked for: the call that goes out asks for that many tokens, so
// it never writes more than the recorder opened it for. A body that names no limit can't be capped.
test("a call asks the provider for no longer a reply than its recorder opened it for", async (context) => {
  const sent = [];
  standIn(context, async (_input, init) => {
    sent.push(JSON.parse(init.body));
    return json({ usage: { prompt_tokens: 1, completion_tokens: 1 } });
  });
  const opened = [];
  const answering = (mostOutput) => ({
    open: async (call) => {
      opened.push(call);
      return { id: String(opened.length), mostOutput };
    },
    finish: async () => {}
  });
  const fetch = createMeteredFetch({}, "deepinfra");
  const call = (recorder, body) => createMeter({ recorder }).track({ userId: "1" }, () => fetch("https://provider", { method: "POST", body: JSON.stringify(body) }));
  await call(answering(499), { model: "m", max_tokens: 32000, messages: [] });
  await call(answering(40000), { model: "m", max_tokens: 32000, messages: [] });
  await call(answering(undefined), { model: "m", max_completion_tokens: 900, messages: [] });
  await call(answering(499), { model: "m", messages: [] });
  assert.deepEqual(opened.map((one) => [one.mostOutput, one.capsOutput]), [[32000, true], [32000, true], [900, true], [undefined, false]]);
  assert.deepEqual(
    sent.map((body) => body.max_tokens ?? body.max_completion_tokens ?? null),
    [499, 32000, 900, null],
    "only a shorter reply rewrites the limit, and a body without one is sent as it was"
  );
});

test("a call is opened as the kind of AI its work runs on, and reading a photo for the Vault is recorded with its own figures", async (context) => {
  const recorder = keptCalls();
  const read = { candidates: [{ content: { parts: [{ text: "{}" }] } }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 20 } };
  standIn(context, async () => json(read));
  await createMeter({ recorder }).track({ userId: "1", work: "chat" }, async () => {
    await createMeteredFetch({}, "gemini", { kind: "images", purpose: "photos" })("https://provider", { method: "POST", body: "{}" });
    const picture = JSON.stringify({ generationConfig: { responseModalities: ["IMAGE"] } });
    await createMeteredFetch({}, "gemini", { kind: "images", purpose: "pictures" })("https://provider", { method: "POST", body: picture });
  });
  assert.deepEqual(recorder.calls.map(({ call }) => [call.kind, call.work, call.pictures]), [["images", "photos", 0], ["images", "pictures", 1]]);
  assert.deepEqual(recorder.calls[0].outcome, { state: "done", cacheHit: 0, cacheMiss: 300, output: 20, images: 0 }, "a photo read is recorded with Gemini's own figures, no picture");
  assert.equal(recorder.calls[1].outcome.images, 0, "a picture call that drew none records none");
});

// A photo goes to Gemini as base64, four characters for three bytes, but Gemini bills it as a fixed number of tokens at
// the resolution the request asks (aistudio.google.com/docs/media-resolution: 1,120 an image at high). A request's size
// counts each such image as those tokens, four characters a token, so a big photo isn't counted as millions of tokens.
test("a photo read is opened at its image's tokens and a capped reply, whatever the photo's size", async () => {
  const recorder = keptCalls();
  const sent = [];
  const answer = async (_input, init) => {
    sent.push(init.body);
    return json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] });
  };
  const fetch = createMeteredFetch({}, "gemini", { kind: "images", purpose: "photos" }, answer);
  const read = (bytes) => gemini.readPicture({
    baseURL: "https://provider", apiKey: "k", instructions: "Read it.", prompt: "Read the contact details in this photo.",
    picture: { type: "image/jpeg", data: Buffer.alloc(bytes, 7) }, fields: ["fullName", "email"], fetch
  });
  await createMeter({ recorder }).track({ userId: "1" }, async () => {
    await read(250 * 1024);
    await read(8 * 1024 * 1024);
  });
  const text = (body) => body.length - JSON.parse(body).contents[0].parts[0].inlineData.data.length;
  assert.equal(JSON.parse(sent[0]).generationConfig.mediaResolution, "MEDIA_RESOLUTION_HIGH", "asked at the resolution its tokens are counted at");
  assert.deepEqual(
    recorder.calls.map(({ call }) => [call.requestChars, call.mostOutput, call.capsOutput]),
    [[text(sent[0]) + 1120 * 4, 2048, true], [text(sent[1]) + 1120 * 4, 2048, true]],
    "its text, its image as 1,120 tokens and a reply of at most 2,048 tokens, the same for a small photo and a big one"
  );
  assert.deepEqual(
    callUsage({ requestChars: recorder.calls[1].call.requestChars }, { state: "no_usage", outputChars: 0 }).cacheMiss,
    Math.round(text(sent[1]) / 4) + 1120,
    "a read that comes back without figures is estimated at the same count"
  );
});

test("an image whose resolution its request doesn't name is counted by its characters, as any other request", async () => {
  const recorder = keptCalls();
  const fetch = createMeteredFetch({}, "gemini", {}, async () => json({}));
  const bodies = [
    JSON.stringify({ contents: [{ parts: [{ inlineData: { mimeType: "image/png", data: "A".repeat(4000) } }] }] }),
    JSON.stringify({ messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: `data:image/png;base64,${"A".repeat(4000)}` } }] }] })
  ];
  await createMeter({ recorder }).track({ userId: "1" }, async () => {
    for (const body of bodies) await fetch("https://provider", { method: "POST", body });
  });
  assert.deepEqual(recorder.calls.map(({ call }) => call.requestChars), bodies.map((body) => body.length));
});

test("a failed, cut or figureless call is still recorded, as what it was", async (context) => {
  const recorder = keptCalls();
  const meter = createMeter({ recorder });
  standIn(context, async () => json({ error: { message: "busy" } }, 503));
  await meter.track({ userId: "1" }, () => send());
  standIn(context, async () => {
    throw new Error("socket hang up");
  });
  await assert.rejects(meter.track({ userId: "1" }, () => send()), /socket hang up/u);
  standIn(context, async () => new Response("not json", { status: 200 }));
  await meter.track({ userId: "1" }, () => send());
  assert.deepEqual(recorder.calls.map((call) => call.outcome), [
    { state: "failed" },
    { state: "cut" },
    { state: "no_usage", outputChars: 8 }
  ]);
});

test("a streamed reply is recorded once its stream ends", async (context) => {
  const recorder = keptCalls();
  const meter = createMeter({ recorder });
  standIn(context, async () => new Response("data: {\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":2}}\n\ndata: [DONE]\n", {
    status: 200,
    headers: { "content-type": "text/event-stream" }
  }));
  const response = await meter.track({ userId: "1" }, () => send());
  assert.equal(await response.text(), "data: {\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":2}}\n\ndata: [DONE]\n", "the caller reads the whole stream");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(recorder.calls[0].outcome, { state: "done", cacheHit: 0, cacheMiss: 7, output: 2 });
});

// A recorder that opened a call for a shorter reply than it asked for may say what the call ends with when that limit
// cuts its reply (the ticket's whenCapReached): the call is recorded as it ended, told that its limit cut it, and then
// refused, as work the recorder refuses is, whatever the reply wrote.
const CAP_REACHED = Object.freeze({ message: "This home's work is paused.", code: "work_paused", notice: "(Paused: the reply was cut.)" });

/** A recorder that keeps each call and how it ended, opening each for `mostOutput` tokens and naming CAP_REACHED. */
function cappingCalls(mostOutput) {
  const recorder = keptCalls();
  return { ...recorder, open: async (call) => ({ ...(await recorder.open(call)), mostOutput, whenCapReached: CAP_REACHED }) };
}

const sendAsking = (meter, maxTokens) => meter.track({ userId: "1" }, () => createMeteredFetch({}, "together")("https://provider", {
  method: "POST", body: JSON.stringify({ model: "m", max_tokens: maxTokens, messages: [] })
}));
const refusedAtCap = (error) => error.status === 402 && error.code === "work_paused" &&
  refusalOf(error)?.notice === CAP_REACHED.notice && error.message === CAP_REACHED.message;
const USED = Object.freeze({ prompt_tokens: 9, completion_tokens: 256 });

test("a capped call its limit cut is recorded as reaching its cap, then ends with its recorder's refusal, in each form a provider says so", async (context) => {
  const stops = [
    { choices: [{ message: { content: null, reasoning_content: "Let me think" }, finish_reason: "length" }], usage: USED },
    { content: [{ type: "thinking", thinking: "Let me" }], stop_reason: "max_tokens", usage: { input_tokens: 9, output_tokens: 256 } },
    { candidates: [{ content: { parts: [] }, finishReason: "MAX_TOKENS" }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 256 } }
  ];
  const recorded = { state: "done", cacheHit: 0, cacheMiss: 9, output: 256, capReached: true };
  for (const [stop, outcome] of [[stops[0], recorded], [stops[1], recorded], [stops[2], { ...recorded, images: 0 }]]) {
    const recorder = cappingCalls(256);
    standIn(context, async () => json(stop));
    await assert.rejects(sendAsking(createMeter({ recorder }), 32000), refusedAtCap, JSON.stringify(stop));
    assert.deepEqual(recorder.calls[0].outcome, outcome, "recorded before it was refused");
  }
});

test("a capped call its limit cut with part of an answer written ends with its recorder's refusal too", async (context) => {
  const recorder = cappingCalls(256);
  standIn(context, async () => json({ choices: [{ message: { content: "Here is the first half of the a" }, finish_reason: "length" }], usage: USED }));
  await assert.rejects(sendAsking(createMeter({ recorder }), 32000), refusedAtCap);
  assert.equal(recorder.calls[0].outcome.capReached, true);
});

test("a capped call's stream its limit cut ends with its recorder's refusal once the call is recorded", async (context) => {
  const recorder = cappingCalls(256);
  const stream = [
    "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"Let me\"}}]}",
    "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"length\"}],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":256}}",
    "data: [DONE]",
    ""
  ].join("\n\n");
  standIn(context, async () => new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }));
  const response = await sendAsking(createMeter({ recorder }), 32000);
  await assert.rejects(response.text(), refusedAtCap);
  assert.deepEqual(recorder.calls[0].outcome, { state: "done", cacheHit: 0, cacheMiss: 9, output: 256, capReached: true });
});

test("a capped call that finished keeps its answer, and is recorded as it ended", async (context) => {
  const recorder = cappingCalls(256);
  const answer = { choices: [{ message: { content: "Done." }, finish_reason: "stop" }], usage: { prompt_tokens: 9, completion_tokens: 40 } };
  standIn(context, async () => json(answer));
  const response = await sendAsking(createMeter({ recorder }), 32000);
  assert.deepEqual(await response.json(), answer);
  assert.deepEqual(recorder.calls[0].outcome, { state: "done", cacheHit: 0, cacheMiss: 9, output: 40 });
});

test("a call its own limit cut, not shortened by its recorder, keeps its answer as ever", async (context) => {
  const cut = { choices: [{ message: { content: "Here is the first half of the a" }, finish_reason: "length" }], usage: USED };
  standIn(context, async () => json(cut));
  for (const recorder of [cappingCalls(32000), cappingCalls(undefined), keptCalls()]) {
    const response = await sendAsking(createMeter({ recorder }), 256);
    assert.deepEqual(await response.json(), cut);
    assert.deepEqual(recorder.calls[0].outcome, { state: "done", cacheHit: 0, cacheMiss: 9, output: 256 });
  }
});

test("a computer's time and a command's computation are recorded for whom they name, else the work in progress", async () => {
  const recorded = [];
  const meter = createMeter({
    recorder: {
      ...keptCalls(),
      startComputation: async (work) => (recorded.push(["start", work]), { id: "7" }),
      renewComputation: async (ticket) => (recorded.push(["renew", ticket.id]), true),
      finishComputation: async (ticket, seconds) => recorded.push(["finish", ticket.id, seconds]),
      startComputerTime: async (computer) => (recorded.push(["start time", computer]), { id: "8" }),
      renewComputerTime: async (ticket, seconds) => (recorded.push(["renew time", ticket.id, seconds]), false),
      finishComputerTime: async (ticket, seconds) => recorded.push(["finish time", ticket.id, seconds]),
      release: async (ticket) => recorded.push(["release", ticket.id])
    }
  });
  const block = await meter.track({ userId: "1", botId: "2" }, () => meter.startComputation({ workspaceId: "9" }));
  assert.equal(block.blockSeconds, 600, "opened ten minutes at a time");
  assert.equal(await block.renew(), true);
  await block.settle(42);
  const awake = await meter.startComputerTime({ computerId: "4", botId: "5", userId: null });
  assert.equal(awake.blockSeconds, 600, "a computer's time too");
  assert.equal(await awake.renew(600), false, "the recorder's answer: false puts it to sleep");
  await awake.settle(90);
  await (await meter.startComputerTime({ computerId: "6", botId: "5" })).release();
  assert.deepEqual(recorded, [
    ["start", { userId: "1", botId: "2", workspaceId: "9" }],
    ["renew", "7"],
    ["finish", "7", 42],
    ["start time", { computerId: "4", botId: "5", userId: null }],
    ["renew time", "8", 600],
    ["finish time", "8", 90],
    ["start time", { computerId: "6", botId: "5" }],
    ["release", "8"]
  ], "a computer that couldn't start is let go, never finished (D-206)");
});

// AI calls outside tracked work (D-73, amended 6 Dec 2026): no home's usage records them, so each one says so in the server's
// log, naming who made it, for a host to see whether any are legitimate before refusing them.
const UNTRACKED_MESSAGE = "An AI call was made outside tracked work, so no home's usage records it.";
const PROMPT = "Write to alice@example.com about her overdraft";

/** The log the untracked calls go to while `work` runs: each warning as [fields, message]. */
async function untrackedWarnings(work) {
  const warnings = [];
  const before = logUntrackedCalls({ warn: (fields, message) => warnings.push([fields, message]) });
  try {
    await work();
  } finally {
    logUntrackedCalls(before);
  }
  return warnings;
}

test("an AI call outside tracked work logs one warning naming its caller, its kind and provider, and nothing it sent", async (context) => {
  standIn(context, async () => json({ usage: { prompt_tokens: 10, completion_tokens: 2 } }));
  const call = () => createMeteredFetch({}, "gemini", { kind: "images", purpose: "photos" })("https://provider", {
    method: "POST", headers: { authorization: "Bearer secret-key-1234" }, body: JSON.stringify({ prompt: PROMPT })
  });
  const warnings = await untrackedWarnings(() => untracked("tests.meter", call));
  assert.deepEqual(warnings, [[{ event: "ai_call_untracked", caller: "tests.meter", kind: "images", provider: "gemini", work: "photos" }, UNTRACKED_MESSAGE]]);
});

test("an AI call outside tracked work that no call site named logs its caller as unnamed", async (context) => {
  standIn(context, async () => json({}));
  const warnings = await untrackedWarnings(() => send({}, "together"));
  assert.deepEqual(warnings, [[{ event: "ai_call_untracked", caller: "unnamed", kind: null, provider: "together", work: null }, UNTRACKED_MESSAGE]]);
});

test("a tracked call logs no warning, named by an untracked caller or not, and is recorded", async (context) => {
  const recorder = keptCalls();
  const meter = createMeter({ recorder });
  standIn(context, async () => json({ usage: { prompt_tokens: 10, completion_tokens: 2 } }));
  const warnings = await untrackedWarnings(async () => {
    await meter.track({ userId: "1", workspaceId: "3" }, () => send());
    await meter.track({ userId: "1", workspaceId: "3" }, () => untracked("tests.meter", () => send()));
  });
  assert.deepEqual(warnings, []);
  assert.equal(recorder.calls.length, 2);
});

test("work can't be named untracked without its caller's name", () => {
  for (const caller of [undefined, "", "  ", 7]) {
    assert.throws(() => untracked(caller, () => {}), { name: "TypeError", message: "untracked(caller, work) needs the caller's name." });
  }
});

// Every place that runs AI work outside tracked work names itself (untracked(caller, …)) with a literal name, and the
// names are these: the ones a host reads in the log (genesis/program/account/account-menu.md lists them).
const UNTRACKED_CALLERS = ["bots.answer-once", "tests.template-check-players", "tests.template-check-ready"];
const SCANNED = ["packages", "server", "src/server", "tools", "scripts", "tests/support"];

test("every untracked call site passes its caller's name, and these are all of them", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const files = SCANNED.flatMap((folder) => {
    const at = path.join(root, folder);
    return existsSync(at) ? readdirSync(at, { recursive: true }).map((file) => path.join(folder, String(file))) : [];
  }).filter((file) => /\.(?:js|mjs|cjs)$/u.test(file) && !file.split(path.sep).includes("node_modules") && !file.endsWith(path.join("account", "src", "server", "meter.js")));
  const named = [];
  const unnamed = [];
  for (const file of files) {
    const code = readFileSync(path.join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
    for (const [, args] of code.matchAll(/\buntracked\(\s*([^,)]*)/gu)) {
      const literal = /^"([a-z]+(?:\.[a-z-]+)+)"$/u.exec(args.trim());
      if (literal) named.push(literal[1]);
      else unnamed.push(`${file}: untracked(${args.trim()}`);
    }
  }
  assert.deepEqual(unnamed, [], "each untracked() names its caller with a literal name, such as \"bots.answer-once\"");
  assert.deepEqual(named.toSorted(), UNTRACKED_CALLERS);
});

// Work its recorder refuses, before the call goes out or when its limit cuts the reply, is the home's state, never a
// failure of the AI provider: nothing is kept where the providers' failures go.
test("a call its recorder refuses is no provider failure", async () => {
  const failures = [];
  const sent = [];
  const refused = refuseWork("This home's work is paused.", { code: "work_paused" });
  const meter = createMeter({ recorder: keptCalls({ refuse: refused }), recordError: (failure) => failures.push(failure) });
  const sending = keepingErrors(createMeteredFetch({}, "together", { kind: "premium" }, async (input) => {
    sent.push(input);
    return json({});
  }), { kind: "premium", provider: "together", secret: "k" });
  await assert.rejects(
    meter.track({ workspaceId: "5" }, () => sending("https://provider", { method: "POST", body: JSON.stringify({ model: "m", messages: [] }) })),
    (error) => refusalOf(error)?.message === "This home's work is paused."
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([sent, failures], [[], []]);
});

test("a capped call its limit cut is no provider failure", async () => {
  const failures = [];
  const meter = createMeter({ recorder: cappingCalls(256), recordError: (failure) => failures.push(failure) });
  const answer = async () => json({ choices: [{ message: { content: "Half" }, finish_reason: "length" }], usage: USED });
  const sending = keepingErrors(createMeteredFetch({}, "together", { kind: "premium" }, answer), { kind: "premium", provider: "together", secret: "k" });
  await assert.rejects(
    meter.track({ workspaceId: "5" }, () => sending("https://provider", { method: "POST", body: JSON.stringify({ model: "m", max_tokens: 32000, messages: [] }) })),
    refusedAtCap
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(failures, []);
});
