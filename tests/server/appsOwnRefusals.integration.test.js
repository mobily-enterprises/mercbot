import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_THEME } from "../../packages/apps/src/shared/theme/index.js";
import { appsHome, botDirectoryOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The home's apps (apps.js): what each of its changes refuses, in the words people read, and what a restore and a new
// app's address are called. The rest of its rules are proved in appsVersions, appsVisitorAccessChanges, appsRename and
// appsRemoval (integration).

const refusal = (error) => [error.statusCode, error.message, error.code];

test("the home's apps refuse what isn't there, and name what they make", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = botDirectoryOf(knex);
  const { userId, workspaceId, options, apps: capability } = await appsHome(cleanup, { slug: "apps-refuse", knex, records });
  const { apps, registry } = capability;
  const person = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(person, { key: "notes", fields: [{ key: "text", type: "text" }] }, options);
  const listOf = (screen) => ({ home: "list", screens: { list: { data: { all: { from: "notes" } }, content: screen } } });
  const shown = [{ type: "table", rows: "=data.all", columns: [{ label: "Text", value: "=row.text" }], empty: "Nothing here yet." }];
  // Each subtest makes the app it works on, so it runs alone (--test-name-pattern) and fails only for its own rule.
  /** A new app named `name`, its version 1 published (summary "First"); answers that version. */
  const publishedOnce = async (name, slug) => {
    await apps.createApp(person, { name }, options);
    await apps.saveDraft(person, slug, listOf(shown), "First", options);
    return apps.publish(person, slug, {}, options);
  };

  await context.test("an app named like one of the apps' own addresses takes that name with -app", async () => {
    assert.deepEqual([(await apps.createApp(person, { name: "Builder" }, options)).slug, (await apps.createApp(person, { name: "Pins" }, options)).slug], ["builder-app", "pins-app"]);
  });

  await context.test("restoring a version names the version it restored", async () => {
    const first = await publishedOnce("Diary", "diary");
    await apps.saveDraft(person, "diary", listOf([{ type: "text", value: "Empty" }]), "Second", options);
    await apps.publish(person, "diary", {}, options);
    await apps.restore(person, "diary", first.versionId, {}, options);
    const { versions } = await apps.versions("diary", {}, options);
    assert.deepEqual(versions.map(({ number, summary }) => [number, summary]), [[3, "Restored version 1"], [2, "Second"], [1, "First"]]);
  });

  await context.test("restoring a version the app never published is refused, and nothing is added", async () => {
    await publishedOnce("Journal", "journal");
    const draft = await apps.saveDraft(person, "journal", listOf(shown), "Second", options);
    for (const versionId of ["999999999", draft.draftVersionId, "latest", undefined]) {
      assert.deepEqual(await apps.restore(person, "journal", versionId, {}, options).catch(refusal), [404, "No such published version.", "apps_version_not_found"]);
    }
    assert.deepEqual((await apps.versions("journal", {}, options)).versions.filter((version) => !version.draft).map(({ number }) => number), [1]);
  });

  await context.test("an app with no published public screen can't be made public", async () => {
    const words = [409, "Publish a version with a public screen first: ask the Builder to add one.", "apps_public_screen_missing"];
    await apps.createApp(person, { name: "Unpublished" }, options);
    assert.deepEqual(await apps.setPublic(person, "unpublished", true, options).catch(refusal), words);
    await publishedOnce("Ledger", "ledger");
    assert.deepEqual(await apps.setPublic(person, "ledger", true, options).catch(refusal), words);
    assert.deepEqual((await apps.find("ledger", options)).publicAt, null);
  });

  await context.test("the Builder can only be a bot of the home", async () => {
    for (const botId of ["999999999", null]) {
      assert.deepEqual(await apps.setBuilder(person, botId, options).catch(refusal), [404, "That bot isn't in this home.", "apps_bot_not_in_home"]);
    }
  });

  await context.test("a field no table has has no removal to show", async () => {
    assert.deepEqual(await apps.fieldImpact("f_0000000000000000", options).catch(refusal), [404, "No such field.", "apps_field_not_found"]);
  });

  await context.test("the home's look is refused with what's wrong with it, and isn't saved", async () => {
    assert.deepEqual(await apps.setHomeTheme(person, { ...DEFAULT_THEME, color: "red" }, options).catch(refusal), [400, "The colour must look like #1E86FC.", "apps_theme_invalid"]);
    assert.equal(await apps.homeTheme(options), null);
  });

  await context.test("an app's own look is refused with what's wrong with it, and isn't saved", async () => {
    await apps.createApp(person, { name: "Planner" }, options);
    assert.deepEqual(await apps.setAppTheme(person, "planner", { density: "huge" }, options).catch(refusal), [400, "density must be one of: comfortable, compact.", "apps_theme_invalid"]);
    assert.equal((await apps.find("planner", options)).theme ?? null, null);
  });

  await context.test("a button's bot that has left the home shows as (removed bot)", async () => {
    const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Otto", color: "#1E86FC" }).returning("id");
    const asking = [{ type: "button", label: "Ask", do: [{ askBot: { bot: "Otto", task: '="Look"' } }] }];
    await apps.createApp(person, { name: "Asks" }, options);
    assert.deepEqual((await apps.saveDraft(person, "asks", listOf(asking), "Asks Otto", options)).errors, []);
    const botOf = async () => (await apps.get("asks", { version: "draft" }, options)).definition.screens.list.content[0].do[0].askBot.bot;
    assert.equal(await botOf(), "Otto");
    await knex("bots").where({ id: bot.id }).del();
    assert.equal(await botOf(), "(removed bot)");
  });
});
