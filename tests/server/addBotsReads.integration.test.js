import assert from "node:assert/strict";
import test, { after } from "node:test";
import { teamById } from "../../packages/bots/src/server/teams.js";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "./surfaceKit.mjs";

// What Add bots reads as its screens open (D-98, D-105, D-109): One bot's list of the home's own templates, each with
// how many of its bots use it (MercbotNewBotDialog.vue, TemplateBrowser.vue), and a ready-made set's screen, which says
// of each of its bots whether the home has one on that template already, or an archived one (MercbotTeamScreen.vue).
// Each is a few statements however many templates or bots the home has, and reads nothing of another home's.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

const FAMILY = teamById("family-home");

test("One bot lists the home's own templates, with how many bots use each, in the same statements for 4 templates as for 60", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, as, bot } = await seedHome(knex, context);
  // Another home's templates, used by its bots: never listed or counted here.
  const other = await seedHome(knex, context, { name: "Bianchi" });
  const [elsewhere] = await knex("home_templates")
    .insert({ workspace_id: other.homeId, tag: "n001", description: "Theirs.", instructions: "Theirs.", created_by: anna })
    .returning("id");
  await other.bot("Theirs", { library_template: null, home_template_id: elsewhere.id });

  let made = 0;
  // Template n<i> is used by i % 3 of the home's bots.
  const grow = async (size) => {
    const tags = Array.from({ length: size - made }, (_, at) => `n${String(made + at).padStart(3, "0")}`);
    const templates = await knex("home_templates")
      .insert(tags.map((tag) => ({ workspace_id: homeId, tag, description: `Does ${tag}.`, instructions: "Count.", created_by: anna })))
      .returning(["id", "tag"]);
    for (const template of templates) {
      for (let user = 0; user < Number(template.tag.slice(1)) % 3; user += 1) {
        await bot(`Uses ${template.tag} ${user}`, { library_template: null, home_template_id: template.id });
      }
    }
    made = size;
  };
  const measured = async (size) => {
    await grow(size);
    const { answer, queries } = await queriesAndAnswer(knex, () => kit.templates.homeTemplates(as("ben")));
    const tags = Array.from({ length: size }, (_, at) => `n${String(at).padStart(3, "0")}`);
    assert.deepEqual(answer.templates.map((template) => [template.tag, template.usedBy]), tags.map((tag, at) => [tag, at % 3]),
      "every one of the home's own, by tag, each with how many of its bots use it, and none of another home's");
    assert.equal(answer.canManage, false, "Ben is a member: he may not edit or delete them");
    return queries;
  };
  await measured(3);
  const few = await measured(4);
  const many = await measured(60);
  assert.equal(many, few, `60 templates took ${many} statements, 4 took ${few}`);
});

test("a ready-made set's screen says which of its bots the home has, in the same statements in a home of 4 bots as of 60", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { as, bot } = await seedHome(knex, context);
  // Another home has every one of the set's bots: none of them counts here.
  const other = await seedHome(knex, context, { name: "Bianchi" });
  for (const slug of FAMILY.templates) await other.bot(`Their ${slug}`, { library_template: slug });

  const [chores, meals] = FAMILY.templates;
  let made = 0;
  // The home's bots: one on the set's chores template, one archived on its meals template, the rest on others.
  const grow = async (size) => {
    for (; made < size; made += 1) {
      if (made === 0) await bot("Chores", { library_template: chores });
      else if (made === 1) await bot("Meals", { library_template: meals, archived_at: new Date("2026-11-30T10:00:00Z") });
      else await bot(`Other ${made}`, { library_template: made % 2 ? "general" : "quote-writer" });
    }
  };
  const measured = async (size) => {
    await grow(size);
    const { answer, queries } = await queriesAndAnswer(knex, () => kit.teams.teamFor("family-home", as("ben")));
    assert.deepEqual(answer.bots.map((entry) => [entry.slug, entry.inHome, entry.archivedInHome ?? false]),
      FAMILY.templates.map((slug) => [slug, slug === chores || slug === meals, slug === meals]),
      "the home's own chores bot, its archived meals bot, and none of another home's");
    return queries;
  };
  await measured(3);
  const few = await measured(4);
  const many = await measured(60);
  assert.equal(many, few, `a home of 60 bots took ${many} statements, of 4 took ${few}`);
});
