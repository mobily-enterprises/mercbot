import assert from "node:assert/strict";
import test from "node:test";
import { buildBuilderTools } from "../../packages/bots/src/server/builderTools.js";
import { field } from "../support/appFields.mjs";

// Chips are for 6 choices at most (D-283): chips over a table's records offer as many as it holds, which the save check
// can't know, so the Builder's save counts them on the draft's data as it loads each screen (D-48), and a screen whose
// chips offer more comes back to be fixed with the select to write instead. The owner (7 Dec 2026): a Builder's "Vet
// Nursing Practice" drew its 23 topics as chips above the question, a whole phone screen of them. The apps are stand-ins
// that answer what the draft's screens would load.
const tables = [
  { id: "t_topics", key: "topics", label: "Topics", obsolete: false, fields: [field("f_tname", "name", "text", { required: true })] },
  { id: "t_questions", key: "questions", label: "Questions", obsolete: false, fields: [field("f_question", "question", "text"), field("f_topic", "topic", "link", { target: "t_topics" })] }
];
const TOPICS = Array.from({ length: 23 }, (_unused, index) => ({ id: String(index + 1), name: `Topic ${index + 1}` }));

function builder() {
  const saved = [];
  const apps = {
    registry: { loadTables: async () => tables },
    gate: {}, scripts: {}, trial: {}, views: {},
    apps: {
      saveDraft: async (_actor, slug, definition) => (saved.push(definition), { errors: [], draftVersionId: "9" }),
      find: async () => ({ slug: "vet", name: "Vet Nursing Practice" }),
      get: async () => ({ definition: {} })
    },
    runtime: {
      prepared: async () => ({}),
      query: async (_ctx, { query }) => (query === "topics" ? { records: TOPICS, total: TOPICS.length } : { record: null })
    },
    appTests: { run: async () => ({ total: 0 }) }
  };
  const tools = buildBuilderTools({
    apps, call: {}, actor: async () => ({ type: "bot", id: "35", name: "Mercbot" }), ctx: async () => ({}),
    failed: (error) => ({ error: error.message }), after: [], scriptModel: async () => ({}), fileAt: async () => null,
    privateChat: false, skillsRead: new Set(["Building apps"])
  });
  return { tools, saved };
}
const practice = (picker) => ({
  home: "practice",
  navigation: { items: [{ screen: "practice", label: "Practice", icon: "idea" }] },
  screens: {
    practice: {
      state: { topic: { type: "string", default: "" } },
      data: { topics: { from: "topics", sort: "name" }, q: { record: "questions", id: "=state.topic" } },
      content: [picker, { type: "text", value: "=data.q.question", size: "title" }]
    }
  }
});

test("a draft whose chips offer more than 6 of its data's records comes back to be fixed with a select", async () => {
  const { tools } = builder();
  const chips = { type: "chips", rows: "=data.topics", label: "=row.name", selected: "=state.topic == row.id", do: [{ set: { state: "topic", value: "=row.id" } }] };
  assert.deepEqual(await tools.appSaveDraft.execute({ slug: "vet", definition: practice(chips), summary: "Practice" }), {
    status: "draft saved, but a screen breaks the guide",
    problems: [
      "Screen practice, content[0]: chips are for 6 choices at most; on the draft's data they offer 23, a wall that pushes the screen's main content below a phone's first screen. " +
        'Use a select, one line opening a menu of them: { "type": "select", "label": "<what it picks>", "bind": "state.<a text screen value>", "rows": "=data.topics", "option": "=row.name", "multiple": true } ' +
        '("multiple" ticks several; nothing ticked means all), above the screen\'s main content.'
    ],
    note: "Fix these and save the draft again before telling the person it's ready."
  });
});

test("a draft picking among its data's 23 records with a select is saved", async () => {
  const { tools } = builder();
  const select = { type: "select", label: "Topics", bind: "state.topic", rows: "=data.topics", option: "=row.name", multiple: true };
  const answer = await tools.appSaveDraft.execute({ slug: "vet", definition: practice(select), summary: "Practice" });
  assert.deepEqual([answer.status, answer.checked], ["draft saved", "Every screen's data loads."]);
});
