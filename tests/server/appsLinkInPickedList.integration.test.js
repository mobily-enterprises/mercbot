import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { ownerMember } from "../support/homeMembers.mjs";

// A screen's query that narrows a link field to the records a multi-select picked (D-283's Vet Nursing Practice): the
// select keeps its picks in a screen value as their ids joined by commas, and the query's
// `state.topics == "" || topic in state.topics.split(",")` reads every question while nothing is picked, and once some
// are, only those linking to one of them, in the database. The home has three topics and a question on Pharmacology.

const PICKED = "=state.topics == \"\" || topic in state.topics.split(\",\")";
const QUESTION = "Which drug reverses an opioid overdose?";

/** The Vet app published with its Practice screen's questions query, its topics' ids by name, and a query of it. */
async function vetHome(context) {
  const home = await appsHome(context, { slug: "link-in-picked" });
  await ownerMember(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const { registry, gate, apps } = home.apps;
  const ctx = home.ctx(person);
  await registry.createTable(person, { key: "vet_topics", label: "Topics", fields: [{ key: "name", type: "text", required: true }] }, home.options);
  await registry.createTable(person, { key: "vet_questions", label: "Questions", fields: [{ key: "question", type: "text", required: true }, { key: "topic", type: "link", target: "vet_topics" }] }, home.options);
  const topics = {};
  for (const name of ["Pharmacology", "Surgical nursing", "Triage"]) topics[name] = String((await gate.create(ctx, "vet_topics", { name })).id);
  await gate.create(ctx, "vet_questions", { question: QUESTION, topic: topics.Pharmacology });
  const app = await apps.createApp(person, { name: "Vet Nursing Practice" }, home.options);
  const definition = {
    home: "practice",
    navigation: { items: [{ screen: "practice", label: "Practice", icon: "idea" }] },
    screens: {
      practice: {
        state: { topics: { type: "string", default: "" } },
        data: { questions: { from: "vet_questions", where: PICKED } },
        content: [{ type: "list", rows: "=data.questions", title: "=row.question", empty: "No question for these topics yet." }]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(person, app.slug, definition, "Practice", home.options)).errors, []);
  await apps.publish(person, app.slug, { canManage: true }, home.options);
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  /** The questions the screen shows with `picked` (topics' names) ticked: their words (a screen's rows by field name). */
  const shown = async (picked) => {
    const answer = await owner("POST", `/api/w/${home.workspace.slug}/apps/${app.slug}/query`, {
      version: "live", screen: "practice", query: "questions", state: { topics: picked.map((name) => topics[name]).join(",") }, params: {}
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body.records.map((record) => record.question);
  };
  return { shown };
}

test("with no topic picked, every question shows", async (context) => {
  const { shown } = await vetHome(context);
  assert.deepEqual(await shown([]), [QUESTION]);
});

test("with one topic picked that no question links to, none shows", async (context) => {
  const { shown } = await vetHome(context);
  assert.deepEqual(await shown(["Surgical nursing"]), []);
});

test("with two topics picked, the question linking to one of them shows", async (context) => {
  const { shown } = await vetHome(context);
  assert.deepEqual(await shown(["Surgical nursing", "Pharmacology"]), [QUESTION]);
});
