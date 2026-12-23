import { startApps } from "./appsFeatures.mjs";
import { botDirectoryOf } from "./appsHome.mjs";
import { seedMessage } from "./chatFixtures.mjs";
import { homeAdditions } from "./homeAdditions.mjs";
import { testServerEnv } from "./testEnv.mjs";

// The views browser test's own data (views.spec.ts, D-55), made in the fixtures' home (fixtures.mjs) beside what is
// there, as the fixtures make the home's own, and removed when it ends, so it changes nothing another spec reads: a
// table of people of its own (Ana Ruiz, Ben Okafor and Carla Mendes, as the home's contacts), the views "Contacts by
// stage", with a card in Vera's direct chat, "Everyone's stages" in two versions and "One contact", each named with
// the run's tag and made by Vera, each the whole home's (D-66); a Reports app that shares the second and keeps a copy
// of it, and shares the third on a person's screen; and a Second report that shares the second too.

/** A view's definition: its people by stage, with a grand total, and the two newest by name. */
const byStage = (table, kind) => ({
  data: {
    stages: { from: table, groupBy: "stage", grandTotal: true },
    newest: { from: table, sort: "-name", limit: 2 }
  },
  content: [
    { type: "totals", label: "Contacts by stage", rows: "=data.stages" },
    { type: "chart", label: "As a chart", kind, rows: "=data.stages", measure: "count" },
    { type: "table", rows: "=data.newest", columns: [{ label: "Name", value: "=row.name" }], empty: "Nothing here yet." }
  ]
});

/**
 * Makes the views test's own data in the fixtures' home (slug `you`) on `knex`, named with `tag` (lower-case letters
 * and digits), and answers what it made, with `remove(db)`, which takes all of it away: the card, and the apps, views and
 * table new in the home since, with what the home's audit recorded meanwhile (homeAdditions), which only the test did.
 * @param {import("knex").Knex} knex the worker's test database
 * @param {string} tag
 * @param {string} [home] the fixtures' home's slug
 * @param {{ card?: boolean, changed?: boolean, drafted?: boolean }} [made] `card`: Vera's card for "Contacts by stage"
 *   (the default); `changed`: "Everyone's stages" has a third version since the Reports app copied it, so the app asks
 *   whether to update its copy; `drafted`: that copy already updated in the Reports app's draft, as its Update does.
 */
export async function makeOwnViews(knex, tag, home = "you", { card: withCard = true, changed = false, drafted = false } = {}) {
  const workspace = await knex("workspaces").where({ slug: home }).first("id", "slug", "owner_user_id");
  if (!workspace) throw new Error(`The fixtures' home "${home}" isn't on this database.`);
  const homeId = String(workspace.id);
  const user = await knex("users").where({ id: workspace.owner_user_id }).first("id", "display_name", "username");
  const [vera] = await knex("bots").where({ workspace_id: homeId, name: "Vera" }).pluck("id");
  if (!vera) throw new Error("The fixtures' home has no Vera.");
  const additions = await homeAdditions(knex, home);

  const started = await startApps({ knex, env: testServerEnv({ APP_ENV: "test" }), records: botDirectoryOf(knex) });
  let card = null;
  /** @param {import("knex").Knex} db */
  const remove = async (db) => {
    if (card) await db("messages").where({ id: card }).del();
    await additions.remove(db);
  };
  try {
    const { registry, gate, apps, views } = started.apps;
    const options = started.memberOptions(user.id, { id: homeId, slug: workspace.slug });
    const person = { type: "person", id: String(user.id), name: user.display_name || user.username };
    const ctx = { options, actor: person, via: { kind: "data" } };
    const check = (result) => {
      if (result.errors?.length) throw new Error(`The views test's own app was refused: ${JSON.stringify(result.errors)}`);
    };

    const table = `people_${tag}`;
    await registry.createTable(person, {
      key: table,
      label: `People ${tag}`,
      fields: [
        { key: "name", type: "text", required: true },
        { key: "stage", type: "choice", choices: ["New", "Active", "Won"] }
      ]
    }, options);
    for (const [name, stage] of [["Ana Ruiz", "Active"], ["Ben Okafor", "New"], ["Carla Mendes", "Won"]]) await gate.create(ctx, table, { name, stage });

    const saveView = async (input, isBuilder = false) => {
      const saved = await views.save(ctx, input, { botId: vera, userId: user.id, isBuilder });
      if (saved.errors.length) throw new Error(`The views test's own view was refused: ${JSON.stringify(saved.errors)}`);
      return saved.view;
    };
    const mine = await saveView({ title: `Contacts by stage ${tag}`, summary: "How many contacts at each stage", definition: byStage(table, "bar") });
    const everyones = await saveView({ title: `Everyone's stages ${tag}`, summary: "First version", definition: byStage(table, "bar") });
    await saveView({ view: everyones.key, title: everyones.title, summary: "As a pie", definition: byStage(table, "pie") });
    const oneContact = await saveView({
      title: `One contact ${tag}`,
      summary: "A contact's stage",
      definition: {
        params: { contact: {} },
        data: { person: { record: table, id: "=params.contact" } },
        content: [{ type: "field", label: "Their stage", value: "=data.person.stage" }]
      }
    });

    const reports = await apps.createApp(person, { name: `Reports ${tag}`, icon: "chart" }, options);
    check(await apps.saveDraft(person, reports.slug, {
      home: "home",
      screens: {
        home: {
          data: { people: { from: table, sort: "name" } },
          content: [
            { type: "text", value: "Shared", size: "body" },
            { type: "view", view: everyones.key },
            { type: "text", value: "Our copy", size: "title" },
            { type: "view", view: everyones.key, copy: true },
            { type: "list", rows: "=data.people", title: "=row.name", onOpen: [{ go: { screen: "person", params: { id: "=row.id" } } }], empty: "Nothing here yet." }
          ]
        },
        person: {
          params: { id: {} },
          parent: "home",
          content: [{ type: "view", view: oneContact.key, params: { contact: "=params.id" } }]
        }
      }
    }, "Reports with views", options));
    await apps.publish(person, reports.slug, {}, options);
    const second = await apps.createApp(person, { name: `Second report ${tag}`, icon: "chart" }, options);
    check(await apps.saveDraft(person, second.slug, { home: "home", screens: { home: { content: [{ type: "view", view: everyones.key }] } } }, "Also shows the view", options));
    await apps.publish(person, second.slug, {}, options);
    // As the home's Builder changes a view apps show (a person may only restore one).
    if (changed || drafted) await saveView({ view: everyones.key, title: everyones.title, summary: "As a line", definition: byStage(table, "line") }, true);
    if (drafted) {
      // The copy is a screen of its own in the app, named as copyUpdates finds it.
      const { definition } = await apps.get(reports.slug, { version: "draft" }, options);
      for (const { screen } of await views.copyUpdates(definition, options)) await views.updateCopy(person, reports.slug, screen, options);
    }

    // Its card in Vera's direct chat with the person (D-112), which the fixtures made.
    if (withCard) {
      const direct = await knex("conversations").where({ direct_user_id: user.id, direct_bot_id: vera }).first("id");
      if (!direct) throw new Error("The fixtures' home has no direct chat between its person and Vera.");
      card = await seedMessage(knex, { homeId, chatId: direct.id, kind: "view", botId: vera, body: { path: mine.key, title: mine.title, summary: mine.summary } });
    }

    return {
      table,
      mine: { slug: mine.key, title: mine.title },
      everyones: { slug: everyones.key, title: everyones.title },
      reports: { slug: reports.slug, name: reports.name },
      second: { slug: second.slug, name: second.name },
      remove
    };
  } catch (error) {
    await remove(knex);
    throw error;
  } finally {
    // Stopping the features closes the scripts' pool, as a server's shutdown does.
    await started.stop();
  }
}
