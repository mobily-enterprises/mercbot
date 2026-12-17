import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { ownerMember } from "../support/homeMembers.mjs";

// A screen's query that narrows its records to those a multi-select ticked (D-283's Vet Nursing Practice; amended
// 2026-12-16): the select keeps what's ticked in a list screen value, and the query's
// `size(state.topics) == 0 || topic in state.topics` reads every question while nothing is ticked, and once some are,
// only those linking to one of them, in the database. A value with a comma in it ("Smith, Jo", an author's name) is one
// choice. The home has three topics, a question on Pharmacology by "Smith, Jo" and one on Triage by "Smith".

const PICKED = "=size(state.topics) == 0 || topic in state.topics";
const BY = "=size(state.authors) == 0 || author in state.authors";
const QUESTION = "Which drug reverses an opioid overdose?";
const TRIAGE = "Who is seen first?";

/** The Vet app published with its Practice screen's questions queries, its topics' ids by name, and a query of it. */
async function vetHome(context) {
  const home = await appsHome(context, { slug: "link-in-picked" });
  await ownerMember(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const { registry, gate, apps } = home.apps;
  const ctx = home.ctx(person);
  await registry.createTable(person, { key: "vet_topics", label: "Topics", fields: [{ key: "name", type: "text", required: true }] }, home.options);
  await registry.createTable(person, {
    key: "vet_questions",
    label: "Questions",
    fields: [{ key: "question", type: "text", required: true }, { key: "topic", type: "link", target: "vet_topics" }, { key: "author", type: "text" }]
  }, home.options);
  const topics = {};
  for (const name of ["Pharmacology", "Surgical nursing", "Triage"]) topics[name] = String((await gate.create(ctx, "vet_topics", { name })).id);
  await gate.create(ctx, "vet_questions", { question: QUESTION, topic: topics.Pharmacology, author: "Smith, Jo" });
  await gate.create(ctx, "vet_questions", { question: TRIAGE, topic: topics.Triage, author: "Smith" });
  const app = await apps.createApp(person, { name: "Vet Nursing Practice" }, home.options);
  const definition = {
    home: "practice",
    navigation: { items: [{ screen: "practice", label: "Practice", icon: "idea" }] },
    screens: {
      practice: {
        state: { topics: { type: "list", default: [] }, authors: { type: "list", default: [] } },
        data: {
          topicList: { from: "vet_topics", sort: "name" },
          authorList: { from: "vet_questions", groupBy: "author" },
          questions: { from: "vet_questions", where: PICKED, sort: "question" },
          byAuthors: { from: "vet_questions", where: BY, sort: "question" }
        },
        content: [
          { type: "select", label: "Topics", bind: "state.topics", rows: "=data.topicList", option: "=row.name", multiple: true },
          { type: "select", label: "Authors", bind: "state.authors", rows: "=data.authorList", option: "=row.key", value: "=row.key", multiple: true },
          { type: "list", rows: "=data.questions", title: "=row.question", empty: "No question for these topics yet." },
          { type: "list", rows: "=data.byAuthors", title: "=row.question", empty: "No question by them yet." }
        ]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(person, app.slug, definition, "Practice", home.options)).errors, []);
  await apps.publish(person, app.slug, { canManage: true }, home.options);
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  /** The questions query `query` shows with `state` ticked: their words (a screen's rows by field name). */
  const read = async (query, state) => {
    const answer = await owner("POST", `/api/w/${home.workspace.slug}/apps/${app.slug}/query`, { version: "live", screen: "practice", query, state, params: {} });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body.records.map((record) => record.question);
  };
  return {
    shown: (picked) => read("questions", { topics: picked.map((name) => topics[name]), authors: [] }),
    byAuthors: (authors) => read("byAuthors", { topics: [], authors })
  };
}

test("with no topic picked, every question shows", async (context) => {
  const { shown } = await vetHome(context);
  assert.deepEqual(await shown([]), [QUESTION, TRIAGE]);
});

test("with one topic picked that no question links to, none shows", async (context) => {
  const { shown } = await vetHome(context);
  assert.deepEqual(await shown(["Surgical nursing"]), []);
});

test("with two topics picked, the question linking to one of them shows", async (context) => {
  const { shown } = await vetHome(context);
  assert.deepEqual(await shown(["Surgical nursing", "Pharmacology"]), [QUESTION]);
});

test("an author whose name has a comma in it, ticked, finds their question and only theirs", async (context) => {
  const { byAuthors } = await vetHome(context);
  assert.deepEqual(await byAuthors(["Smith, Jo"]), [QUESTION]);
  assert.deepEqual(await byAuthors(["Smith"]), [TRIAGE]);
});
