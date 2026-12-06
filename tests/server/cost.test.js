import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import * as cost from "../../packages/account/src/server/cost.js";
import { deepinfra } from "../../packages/account/src/server/providers/deepinfra.js";
import { pictureLimitFetch } from "../../packages/account/src/server/providers/pictureLimit.js";
import { AI_KINDS, modelSettings } from "../../packages/account/src/server/providers/index.js";
import { seal, unseal, vaultKey } from "../../packages/account/src/server/vaultCrypto.js";

const { estimateAtProvider, kindOf, reportedCostNano } = cost;

// What work cost at its provider (D-73, D-272), the providers' settings, and vault secrets (D-17).
test("Mercbot keeps no price list: no provider lists prices, and nothing works a cost out from tokens", () => {
  for (const kind of Object.values(AI_KINDS)) {
    for (const layer of Object.values(kind.types)) {
      assert.deepEqual(["prices", "readingPrices"].filter((key) => Object.hasOwn(layer, key)), [], `${layer.id} lists no prices`);
    }
  }
  assert.deepEqual(["listPrices", "providerCostNano"].filter((name) => Object.hasOwn(cost, name)), [], "no list maths is exported");
});

test("a call's cost is what its provider reported, else unknown (null), never $0", async () => {
  assert.equal(reportedCostNano({ reportedCost: 0.00042, cacheMiss: 1e6 }), 420000, "DeepInfra's own figure");
  assert.equal(reportedCostNano({ reportedCost: 0 }), 0, "a reported $0 is $0");
  assert.equal(reportedCostNano({ cacheHit: 1e6, cacheMiss: 1e6, output: 1e6 }), null, "tokens alone say nothing of the cost");
  assert.equal(await estimateAtProvider({ provider: "together", cacheMiss: 1e6 }), null, "an estimate before any call is unknown");
  assert.equal(await estimateAtProvider({ provider: "deepinfra", output: 10, reportedCost: 0.001 }), 1e6, "a call's figures with a report count at it");
});

// Google's image token counts per size, gemini-3.1-flash-image, read 6 Dec 2026 from "Aspect ratios and image size" at
// https://ai.google.dev/gemini-api/docs/image-generation (now aistudio.google.com/docs/image-generation).
test("a picture request asks for no more output than its picture at its size and room for its thinking, whatever it names", async () => {
  const sent = [];
  const send = pictureLimitFetch(async (_url, init) => sent.push(JSON.parse(init.body)));
  const picture = (generationConfig) => send("u", { method: "POST", body: JSON.stringify({ contents: [], generationConfig }) });
  await picture({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:4" } });
  await picture({ responseModalities: ["IMAGE"], imageConfig: { imageSize: "2K" } });
  await picture({ responseModalities: ["IMAGE"], imageConfig: { imageSize: "4K" }, maxOutputTokens: 60000 });
  await picture({ responseModalities: ["IMAGE"], imageConfig: { imageSize: "1K" }, maxOutputTokens: 500 });
  await send("u", { method: "POST", body: JSON.stringify({ generationConfig: { responseMimeType: "application/json" } }) });
  assert.deepEqual(sent.map((body) => body.generationConfig.maxOutputTokens), [1120 + 1024, 1680 + 1024, 2520 + 1024, 500, undefined]);
  assert.deepEqual(sent[1].generationConfig.imageConfig, { imageSize: "2K" }, "the rest of the request is sent as it was");
});

test("each provider's calls count as its kind of AI", () => {
  assert.equal(kindOf("together"), "premium");
  assert.equal(kindOf("deepinfra"), "economy");
  assert.equal(kindOf("gemini"), "images");
  assert.equal(kindOf("gone"), "premium", "a provider no kind has counts as premium");
});

test("each kind's provider gives its address, model and key", () => {
  const env = { AI_PREMIUM_PROVIDER: "together", AI_PREMIUM_API_KEY: "t", AI_ECONOMY_PROVIDER: "deepinfra", AI_ECONOMY_API_KEY: "k" };
  const { fetch: _premium, ...premium } = modelSettings(env, "chat");
  assert.deepEqual(premium, { name: "Together AI", baseURL: "https://api.together.xyz/v1", model: "deepseek-ai/DeepSeek-V4.1-Flash", apiKey: "t" });
  const { fetch: _economy, ...economy } = modelSettings(env, "build");
  assert.deepEqual(economy, { name: "DeepInfra", baseURL: "https://api.deepinfra.com/v1/openai", model: "deepseek-ai/DeepSeek-V4.1-Flash", apiKey: "k" });
  assert.equal(modelSettings(env, "browser").apiKey, "t", "the bots' browser runs on the premium AI");
});

test("DeepInfra is always asked to think, unless a call turns thinking off", async () => {
  const sent = [];
  const send = deepinfra.wrapFetch(async (_url, init) => sent.push(JSON.parse(init.body)));
  await send("u", { method: "POST", body: JSON.stringify({ model: "m", messages: [] }) });
  assert.equal(sent[0].reasoning_effort, "high", "without this DeepInfra doesn't reason at all");
  assert.equal(sent[0].model, "m");
  await send("u", { body: JSON.stringify({ model: "m", thinking: { type: "disabled" } }) });
  assert.equal(sent[1].reasoning_effort, undefined, "a quick side call stays without thinking");
});

test("vault secrets are sealed, opened with the key, and refuse tampering", () => {
  const key = vaultKey({ MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") });
  const sealed = seal({ password: "hunter2" }, key);
  assert.ok(!JSON.stringify(sealed).includes("hunter2"));
  assert.deepEqual(unseal(sealed, key), { password: "hunter2" });
  assert.throws(() => unseal({ ...sealed, data: Buffer.from("x").toString("base64") }, key));
  assert.throws(() => unseal(sealed, randomBytes(32)));
  assert.throws(() => vaultKey({ MERCBOT_VAULT_KEY: "short" }), /32 bytes/u);
});
