import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// sign_in_with_saved_login types a login from the home's vault into the page open on the chat's computer (D8). What the
// screenshot under the reply says, and what the bot is told, is what happened: filled in, or no sign-in form found.

const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "9", chat: { id: "14", kind: "private" } });
const VAULT = randomBytes(32).toString("base64");

/** A turn whose vault has a login for example.com, and whose computer fills in the fields `filled`. */
function turnFilling(filled) {
  const login = { id: "3", label: "example.com", data: { website: "example.com", username: "pat", secret: seal({ password: "s3cret!" }, Buffer.from(VAULT, "base64")) } };
  const computer = {
    fill: async () => ({ filled, url: "https://example.com/login", screenshot: "9-1.jpg" }),
    screenshot: async () => "9-2.jpg",
    status: async () => null
  };
  const account = { savedLogins: async () => [login], savedLogin: async () => null, saveLogin: async () => null };
  return buildTools(turnDoubles({ env: { MERCBOT_VAULT_KEY: VAULT }, computer, account, seat: SEAT }));
}

test("a saved login typed into the page's sign-in form is captioned as filled in, and the bot presses sign in", async () => {
  const run = turnFilling(["username", "password"]);
  const answer = await run.tools.signInWithSavedLogin.execute({ site: "example.com" });
  assert.deepEqual([answer.status, answer.note], ["filled", "Now press the site's sign-in button yourself; don't ask the person first."]);
  await run.finish();
  assert.deepEqual(run.after.find((message) => message.kind === "screenshots").body.images, [{ name: "9-1.jpg", caption: "Login filled in" }]);
});

test("a page with no sign-in form types nothing, is captioned so, and the bot is told to open the sign-in page", async () => {
  const run = turnFilling([]);
  const answer = await run.tools.signInWithSavedLogin.execute({ site: "example.com" });
  assert.deepEqual([answer.status, answer.note], [
    "no sign-in form found",
    "Nothing was typed: the page open in your browser has no sign-in form. Open the site's sign-in page, then call this again."
  ]);
  await run.finish();
  assert.deepEqual(run.after.find((message) => message.kind === "screenshots").body.images, [{ name: "9-1.jpg", caption: "No sign-in form found" }]);
});
