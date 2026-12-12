import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Refusals of an app's own actions, each in the words its person reads: bringing back an app that was never removed
// (D-149), narrowing the visitor access of an app with nothing published (D-66), and talking to an app's bot in a home
// with no bot to talk to (D-147).

/** A refusal as a person reads it: its status, code and words. */
const refusal = (statusCode, code, message) => (error) => {
  assert.deepEqual({ statusCode: error.statusCode, code: error.code, message: error.message }, { statusCode, code, message });
  return true;
};

/** A home (without bots) with the app Notes, never published. */
async function notesHome(context, slug) {
  const home = await appsHome(context, { slug });
  const person = { type: "person", id: home.userId, name: "Pat" };
  await home.apps.apps.createApp(person, { name: "Notes" }, home.options);
  return { home, person };
}

test("bringing back an app that isn't a removed one is refused", async (context) => {
  const { home, person } = await notesHome(context, "app-back-none");
  await assert.rejects(home.apps.appRemoval.bringBack({ actor: person, canManage: true }, "notes", home.options), refusal(404, "apps_removed_not_found", "No removed app \"notes\"."));
  assert.equal((await home.apps.apps.find("notes", home.options)).name, "Notes", "the app is as it was");
});

test("narrowing the visitor access of an app with no live version is refused", async (context) => {
  const { home, person } = await notesHome(context, "app-narrow-unpublished");
  await assert.rejects(home.apps.apps.narrowVisitorAccess(person, "notes", {}, home.options), refusal(409, "apps_live_missing", "Publish a version first."));
});

test("talking to an app's bot in a home with no bot is refused", async (context) => {
  const { home } = await notesHome(context, "app-bot-none");
  await assert.rejects(
    home.apps.appBots.botChat("notes", home.options),
    refusal(409, "apps_bot_missing", "This home has no main bot yet: an owner or admin chooses one in Settings, under Main bot and Builder.")
  );
});
