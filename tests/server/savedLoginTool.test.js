import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// sign_in_with_saved_login types a login from the home's vault into the page open on the chat's computer (D8). What the
// screenshot under the reply says, and what the bot is told, is what happened: filled in, or no sign-in form found.

const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "9", chat: { id: "14", kind: "private" } });

/**
 * A turn whose vault has a login for example.com, and whose computer fills in the fields `filled`; what it's asked to
 * type is kept in `typed`.
 */
function turnFilling(filled) {
  // The account opens the home's logins (D-264); the bot's tool only picks the site's.
  const login = { id: "3", label: "example.com", website: "example.com", username: "pat", password: "s3cret!" };
  const typed = [];
  const computer = {
    fill: async (computerId, values) => {
      typed.push([computerId, values]);
      return { filled, url: "https://example.com/login", screenshot: "9-1.jpg" };
    },
    screenshot: async () => "9-2.jpg",
    status: async () => null
  };
  const account = { openLogins: async () => [login], giveLogin: async () => login, openSecrets: async () => [], saveLogin: async () => null };
  return { run: buildTools(turnDoubles({ computer, account, seat: SEAT })), typed };
}

test("a saved login typed into the page's sign-in form is captioned as filled in, and the bot presses sign in", async () => {
  const { run, typed } = turnFilling(["username", "password"]);
  const answer = await run.tools.signInWithSavedLogin.execute({ site: "login.example.com" });
  // The chat's computer types the saved login for the site; the bot is told whose, never the password.
  assert.deepEqual(typed, [["14", { site: "login.example.com", username: "pat", password: "s3cret!" }]]);
  assert.deepEqual(answer, {
    status: "filled",
    filled: ["username", "password"],
    username: "pat",
    vaultItem: "example.com",
    note: "Now press the site's sign-in button yourself; don't ask the person first."
  });
  await run.finish();
  assert.deepEqual(run.after.find((message) => message.kind === "screenshots").body.images, [{ name: "9-1.jpg", caption: "Login filled in" }]);
});

test("a site with no saved login types nothing, and the bot is told to ask for the login", async () => {
  const { run, typed } = turnFilling(["username", "password"]);
  assert.deepEqual(await run.tools.signInWithSavedLogin.execute({ site: "other.example" }), {
    status: "none saved",
    note: "There's no saved login for this site. Use ask_for_login next."
  });
  assert.deepEqual(typed, []);
});

test("a page with no sign-in form types nothing, is captioned so, and the bot is told to open the sign-in page", async () => {
  const { run } = turnFilling([]);
  const answer = await run.tools.signInWithSavedLogin.execute({ site: "example.com" });
  assert.deepEqual([answer.status, answer.note], [
    "no sign-in form found",
    "Nothing was typed: the page open in your browser has no sign-in form. Open the site's sign-in page, then call this again."
  ]);
  await run.finish();
  assert.deepEqual(run.after.find((message) => message.kind === "screenshots").body.images, [{ name: "9-1.jpg", caption: "No sign-in form found" }]);
});

// The Vault couldn't open its logins: the bot is told why in words it passes on (the account's own refusal, or that the
// Vault couldn't be read now), as an answer, and nothing is typed.
test("a saved login the Vault can't open now is refused in words the bot passes on, and nothing is typed", async (context) => {
  const typed = [];
  const computer = { fill: async (...args) => typed.push(args), screenshot: async () => null, status: async () => null };
  const answerFor = async (thrown) => {
    const account = { openLogins: async () => { throw thrown; }, openSecrets: async () => [], saveLogin: async () => null };
    return buildTools(turnDoubles({ computer, account, seat: SEAT })).tools.signInWithSavedLogin.execute({ site: "example.com" });
  };
  context.mock.method(console, "error", () => {});
  const keeper = Object.assign(new Error("The vault's key keeper isn't reachable right now. Try again in a moment."), { code: "account_vault_keeper_missing" });
  assert.deepEqual(await answerFor(keeper), { error: "The vault's key keeper isn't reachable right now. Try again in a moment." });
  assert.deepEqual(await answerFor(new Error("connect ECONNREFUSED 10.0.0.5:5432")), {
    error: "The home's Vault couldn't be read just now. Say so, and try again in a moment."
  });
  assert.deepEqual(typed, []);
});
