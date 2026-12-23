import assert from "node:assert/strict";
import test from "node:test";
import { KEYS, keysOf, missingKeyLines } from "../../packages/account/src/server/keys.js";
import { vaultKey } from "../../packages/account/src/server/vaultCrypto.js";
import { vaultEntry } from "../../packages/account/src/server/vaultEntry.js";
import { PROVIDERS, createOAuth } from "../../packages/integrations/src/server/oauth.js";
import { aiKeysOf, startPreviewAi, withoutCredentials } from "../../tools/previewAi.mjs";

// Every key a copy of Mercbot can be given is optional: without one, its feature is off and the server says so at
// start, one line a missing key, naming the setting and what's off (keys.js, startServer).
const needed = (entry) => entry.settings.filter((setting) => !setting.optional).map((setting) => setting.name);
const HUB = "Another Mercbot to link to";
const everything = Object.fromEntries(KEYS.flatMap((entry) => entry.settings).map((setting) => [setting.name, "set"]));
// A value each AI kind accepts, so the kinds are set up when every setting is.
Object.assign(everything, { AI_PREMIUM_PROVIDER: "together", AI_ECONOMY_PROVIDER: "deepinfra", AI_IMAGES_PROVIDER: "gemini" });

test("a copy given nothing has every feature off, one line for each setting it needs", () => {
  const lines = missingKeyLines({});
  assert.deepEqual(lines.map((line) => line.split(" ")[0]), KEYS.flatMap(needed));
  // Exactly these: a person's own copy sends no email of its own, so it checks for no mail service.
  assert.deepEqual(lines.map((line) => line.split(" ")[0]), [
    "AI_PREMIUM_PROVIDER", "AI_PREMIUM_API_KEY", "AI_ECONOMY_PROVIDER", "AI_ECONOMY_API_KEY", "AI_IMAGES_PROVIDER",
    "AI_IMAGES_API_KEY", "APP_PUBLIC_URL", "MERCBOT_VAULT_KEY", "MERCBOT_PUSH_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "MICROSOFT_CLIENT_ID",
    "MICROSOFT_CLIENT_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_PRIVATE_KEY",
    "MERCBOT_FILES_S3_BUCKET", "MERCBOT_FILES_S3_REGION",
    "MERCBOT_FILES_S3_ACCESS_KEY_ID", "MERCBOT_FILES_S3_SECRET_ACCESS_KEY", "MERCBOT_FILES_PASSPHRASE", "MERCBOT_HUB_URL"
  ]);
  assert.equal(
    lines[0],
    "AI_PREMIUM_PROVIDER isn't set, so this is off: Premium AI. Bots start no work: each says this copy's AI isn't set up, and which settings to add."
  );
  assert.deepEqual(keysOf({}).map((entry) => entry.status), KEYS.map(() => "missing"));
});

test("every key decides whether a computers server uses it: what's off there without it, or null for a web server's only", () => {
  // A key that says nothing would be left off a computers server's start (missingKeyLines) and its settings off its
  // machines without anyone deciding so (D-131).
  for (const entry of KEYS) {
    assert.ok(Object.hasOwn(entry, "computers"), `${entry.name} doesn't say whether a computers server uses it (computers: a text, or null)`);
    assert.ok(entry.computers === null || (typeof entry.computers === "string" && entry.computers.trim() !== ""), `${entry.name}'s computers is a text or null`);
  }
});

test("each key, missing alone, turns off its own feature and nothing else", () => {
  assert.deepEqual(missingKeyLines(everything), []);
  // Another Mercbot to link to is off only on a copy without its own apps (below): `everything` has them.
  for (const entry of KEYS.filter((found) => found.name !== HUB)) {
    for (const name of needed(entry)) {
      const lines = missingKeyLines({ ...everything, [name]: "" });
      assert.deepEqual(lines, [`${name} isn't set, so this is off: ${entry.name}. ${entry.missing}`], name);
      assert.equal(keysOf({ ...everything, [name]: "" }).find((found) => found.name === entry.name).status, needed(entry).length > 1 ? "partly" : "missing", name);
    }
    // An optional setting, such as MERCBOT_FILES_S3_ENDPOINT, never turns its feature off.
    for (const setting of entry.settings.filter((found) => found.optional)) assert.deepEqual(missingKeyLines({ ...everything, [setting.name]: "" }), [], setting.name);
  }
});

// A copy with its own app to connect accounts with is a hub itself (D-31): it lends its apps to the copies linked to it
// and links to no other Mercbot, so its start never says linking is off. One without any of them says so.
test("a copy with one of its own apps to connect accounts with names no other Mercbot to link to", () => {
  const apps = { Google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], Microsoft: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"],
    GitHub: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"] };
  const without = (names) => ({ ...everything, ...Object.fromEntries(names.map((name) => [name, ""])) });
  const appless = without(["MERCBOT_HUB_URL", ...Object.values(apps).flat()]);
  const hubLine = "MERCBOT_HUB_URL isn't set, so this is off: Another Mercbot to link to. Linking to another Mercbot is off.";
  assert.deepEqual(missingKeyLines(appless).filter((line) => line.startsWith("MERCBOT_HUB_URL")), [hubLine]);
  assert.deepEqual(missingKeyLines(without(["MERCBOT_HUB_URL"])), [], "with every app of its own");
  for (const [provider, settings] of Object.entries(apps)) {
    const one = { ...appless, ...Object.fromEntries(settings.map((name) => [name, "set"])) };
    assert.equal(missingKeyLines(one).some((line) => line.startsWith("MERCBOT_HUB_URL")), false, `with its own ${provider} app alone`);
  }
  // Half an app connects no one, so linking is still the way.
  assert.deepEqual(missingKeyLines({ ...appless, GOOGLE_CLIENT_ID: "set" }).filter((line) => line.startsWith("MERCBOT_HUB_URL")), [hubLine]);
  // The GitHub App lets bots push; it connects no one's account.
  const githubApp = { ...appless, GITHUB_APP_ID: "set", GITHUB_APP_SLUG: "set", GITHUB_APP_PRIVATE_KEY: "set" };
  assert.deepEqual(missingKeyLines(githubApp).filter((line) => line.startsWith("MERCBOT_HUB_URL")), [hubLine]);
  assert.deepEqual(missingKeyLines({ ...appless, MERCBOT_HUB_URL: "https://hub.example" }).filter((line) => line.startsWith("MERCBOT_HUB_URL")), []);
});

test("a test copy on the stand-in model has its AI, with no key", () => {
  const { AI_PREMIUM_API_KEY: _premium, AI_ECONOMY_API_KEY: _economy, AI_IMAGES_API_KEY: _images, ...keyless } = everything;
  assert.equal(missingKeyLines(keyless).length, 3, "without the stand-in, each kind's key is missing");
  assert.deepEqual(missingKeyLines({ ...keyless, MERCBOT_TEST_AI_URL: "http://127.0.0.1:4999", APP_ENV: "test" }), []);
  // Never in staging or production, where the keys are needed (D-83, D-87).
  for (const where of ["staging", "production"]) assert.equal(missingKeyLines({ ...keyless, MERCBOT_TEST_AI_URL: "http://127.0.0.1:4999", APP_ENV: where }).length, 3, where);
});

// Where a feature is used, it says it's off. Here: the Google, Microsoft and GitHub apps, and the Vault key. Elsewhere:
// the AI kinds (aiKinds.test.js), the public address (publicUrl.test.js), the hub (connections.integration.test.js), images
// (aiKinds.test.js, vault.test.js) and the files bucket (filesBucket.test.js).
test("without its app, connecting Google, Microsoft or GitHub says sign-in isn't set up; without the Vault key, the Vault takes no logins", async () => {
  const oauth = createOAuth({ env: {} });
  for (const [id, name] of [["google", "Google"], ["microsoft", "Microsoft"], ["github", "GitHub"]]) {
    await assert.rejects(oauth.authorizeUrl(PROVIDERS[id], [], "state", "verifier"), {
      statusCode: 409,
      code: "integrations_sign_in_unset",
      message: `${name} sign-in isn't set up on this copy of Mercbot.`
    });
  }
  const login = { kind: "login", data: { label: "Bank", website: "https://bank.example", password: "secret" } };
  assert.throws(() => vaultEntry(login, vaultKey({})), {
    statusCode: 503,
    code: "account_vault_unavailable",
    message: "The Vault isn't set up to keep passwords, cards and secrets on this server. Contact info can still be saved; whoever runs this copy sets MERCBOT_VAULT_KEY."
  });
  // A contact has nothing to seal, so the Vault still keeps those.
  assert.equal(vaultEntry({ kind: "contact", data: { fullName: "Pat" } }, vaultKey({})).label, "Pat");
  // Whoever runs the copy is told the same at start: every kind the Vault won't take.
  assert.ok(missingKeyLines({}).includes(
    "MERCBOT_VAULT_KEY isn't set, so this is off: Vault key. The Vault takes no logins, cards or secrets, apps can't be connected, and bots' browser sign-ins don't outlive their machine."
  ));
});

// A Preview (bin/develop.js) and a Test Preview reach no outside service with a key from .env or Development Env: each
// outside service's credential is emptied, so its feature is off or has its stand-in, a copy built on Mercbot's own
// too (here, sign-in providers' and a human check's). The copy's own secrets stay, as does a test-mode payment key
// (below, D-116).
test("a Preview empties every outside service's credential, and keeps the copy's own secrets", () => {
  const env = { ...everything, AUTH_GOOGLE_CLIENT_ID: "id", GOOGLE_TEST_CLIENT_SECRET: "secret", WEATHER_API_KEY: "w", GITHUB_TOKEN: "t" };
  for (const name of ["AUTH_GOOGLE_CLIENT_SECRET", "AUTH_MICROSOFT_CLIENT_ID", "AUTH_MICROSOFT_CLIENT_SECRET", "AUTH_GITHUB_CLIENT_ID", "AUTH_GITHUB_CLIENT_SECRET", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"]) {
    env[name] = "set";
  }
  Object.assign(env, { AUTH_LOCAL_SESSION_SECRET: "session", MERCBOT_VAULT_KEY: "vault", DB_PASSWORD: "db", MERCBOT_FILES_PASSPHRASE: "files" });
  withoutCredentials(env);
  const emptied = Object.keys(env).filter((name) => env[name] === "").sort();
  assert.deepEqual(emptied, [
    "AI_ECONOMY_API_KEY", "AI_IMAGES_API_KEY", "AI_PREMIUM_API_KEY", "AUTH_GITHUB_CLIENT_ID", "AUTH_GITHUB_CLIENT_SECRET",
    "AUTH_GOOGLE_CLIENT_ID", "AUTH_GOOGLE_CLIENT_SECRET", "AUTH_MICROSOFT_CLIENT_ID", "AUTH_MICROSOFT_CLIENT_SECRET", "GITHUB_APP_PRIVATE_KEY", "GITHUB_CLIENT_ID",
    "GITHUB_CLIENT_SECRET", "GITHUB_TOKEN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_TEST_CLIENT_SECRET",
    "MERCBOT_FILES_S3_ACCESS_KEY_ID", "MERCBOT_FILES_S3_SECRET_ACCESS_KEY", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET",
    "TURNSTILE_SECRET_KEY", "TURNSTILE_SITE_KEY", "WEATHER_API_KEY"
  ]);
  for (const name of ["AUTH_LOCAL_SESSION_SECRET", "MERCBOT_VAULT_KEY", "DB_PASSWORD", "MERCBOT_FILES_PASSPHRASE"]) assert.notEqual(env[name], "", name);
});

// A payment provider's test-mode key can't move money, so a Preview keeps it and a copy built on Mercbot that takes
// payments can try them there (D-116): its secret and restricted test keys (sk_test_, rk_test_), whatever the setting's name.
test("a Preview keeps a payment provider's test-mode key, sk_test_ and rk_test_", () => {
  const env = { PAYMENTS_SECRET_KEY: "sk_test_51Example", PAYMENTS_RESTRICTED_SECRET_KEY: "rk_test_51Example", SHOP_API_KEY: " sk_test_padded " };
  withoutCredentials(env);
  assert.deepEqual(env, { PAYMENTS_SECRET_KEY: "sk_test_51Example", PAYMENTS_RESTRICTED_SECRET_KEY: "rk_test_51Example", SHOP_API_KEY: " sk_test_padded " });
});

// Every other credential is emptied as before: a live payment key, which would take real money, and the AI keys, which
// a Preview reads first (aiKeysOf, D-118) and a Test Preview never keeps, so its AI is the stand-in model (D-83).
test("a Preview empties a live payment key (sk_live_, rk_live_) and an AI key", () => {
  const env = { PAYMENTS_SECRET_KEY: "sk_live_51Example", PAYMENTS_RESTRICTED_SECRET_KEY: "rk_live_51Example", AI_PREMIUM_API_KEY: "ai-key", AI_IMAGES_API_KEY: "sk-images" };
  withoutCredentials(env);
  assert.deepEqual(env, { PAYMENTS_SECRET_KEY: "", PAYMENTS_RESTRICTED_SECRET_KEY: "", AI_PREMIUM_API_KEY: "", AI_IMAGES_API_KEY: "" });
});

// A live payment key is emptied whatever its setting is called: a key kept under a name that doesn't look like a
// credential (a setting named anything) would otherwise sit in the Preview's server, able to take real money.
test("a Preview empties a live payment key under any name", () => {
  const env = { ADMIN_PAYMENT_KEY: "sk_live_51Example", BILLING: " rk_live_51Example ", NOTE: "sk_live is a prefix", APP_PUBLIC_URL: "http://localhost:3001" };
  withoutCredentials(env);
  assert.deepEqual(env, { ADMIN_PAYMENT_KEY: "", BILLING: "", NOTE: "sk_live is a prefix", APP_PUBLIC_URL: "http://localhost:3001" });
});

// Only a value that starts with a test-mode prefix is kept: an empty credential stays empty, one that merely contains
// a prefix or names test mode some other way is emptied, and a setting that isn't credential-shaped is left alone.
test("a Preview empties an empty or unrelated credential as before", () => {
  const env = {
    PAYMENTS_SECRET_KEY: "",
    WEATHER_API_KEY: "w",
    GITHUB_TOKEN: "ghp_test_token",
    SHOP_SECRET_KEY: "xsk_test_51Example",
    OTHER_SECRET_KEY: "pk_test_51Example",
    MISSING_API_KEY: undefined,
    PAYMENTS_WEBHOOK_SECRET: "whsec_kept",
    APP_PUBLIC_URL: "http://localhost:3001"
  };
  withoutCredentials(env);
  assert.deepEqual(env, {
    PAYMENTS_SECRET_KEY: "",
    WEATHER_API_KEY: "",
    GITHUB_TOKEN: "",
    SHOP_SECRET_KEY: "",
    OTHER_SECRET_KEY: "",
    MISSING_API_KEY: "",
    PAYMENTS_WEBHOOK_SECRET: "whsec_kept",
    APP_PUBLIC_URL: "http://localhost:3001"
  });
});

// What a Preview keeps of its AI (D-118): each kind with a key that isn't blank, with its provider setting beside it, a
// missing provider kept as "", so the server says that kind's provider is missing; a blank key keeps nothing, not even
// a provider set without one.
test("a Preview keeps each AI kind with a key, with its provider, and no kind whose key is blank", () => {
  const kept = aiKeysOf({ AI_PREMIUM_API_KEY: "k", AI_PREMIUM_PROVIDER: "p", AI_ECONOMY_API_KEY: "  ", AI_ECONOMY_PROVIDER: "deepinfra", AI_IMAGES_PROVIDER: "q" });
  assert.deepEqual(kept, { AI_PREMIUM_API_KEY: "k", AI_PREMIUM_PROVIDER: "p" });
  assert.deepEqual(aiKeysOf({ AI_IMAGES_API_KEY: "img" }), { AI_IMAGES_API_KEY: "img", AI_IMAGES_PROVIDER: "" });
});

// A kind the Preview kept uses its own key and provider; every other kind names its first provider with no key, so
// its requests go to the stand-in model (D-118, D-83).
test("a Preview's kept AI kind keeps its key and provider, and every other kind gets the stand-in", async (context) => {
  const ai = await startPreviewAi({ AI_PREMIUM_API_KEY: "k", AI_PREMIUM_PROVIDER: "p" });
  context.after(() => ai.stop());
  assert.deepEqual(ai.env, {
    MERCBOT_TEST_AI_URL: ai.standIn.url,
    AI_PREMIUM_API_KEY: "k",
    AI_PREMIUM_PROVIDER: "p",
    AI_ECONOMY_PROVIDER: "deepinfra",
    AI_ECONOMY_API_KEY: "",
    AI_IMAGES_PROVIDER: "gemini",
    AI_IMAGES_API_KEY: ""
  });
});
