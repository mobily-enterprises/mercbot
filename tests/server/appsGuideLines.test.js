import assert from "node:assert/strict";
import test from "node:test";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { field } from "../support/appFields.mjs";

// The app guide (D-147): what it says of a public app's visitors, of a select, and of when a rule or a watching job runs,
// whose table a version's script keeps by id (scripts.js) and the guide names by its key, as the Builder writes it.
const tables = [
  { id: "t_topics", key: "topics", label: "Topics", obsolete: false, fields: [field("f_name", "name", "text")] },
  { id: "t_posts", key: "posts", label: "Posts", obsolete: false, fields: [field("f_title", "title", "text"), field("f_topic", "topic", "link", { target: "t_topics" })] }
];
const select = (extra) => ({ type: "select", label: "Topics", rows: "=data.topics", option: "=row.name", bind: "state.topics", ...extra });
const definition = {
  home: "board",
  public: { home: "board" },
  screens: {
    board: {
      public: true,
      state: { topics: { type: "string", default: "" } },
      data: { topics: { from: "topics", sort: "name" }, posts: { from: "posts" } },
      content: [select({ multiple: true }), select({ label: "Topic" }), { type: "table", rows: "=data.posts", columns: [{ label: "Title", value: "=row.title" }], empty: "No posts." }]
    }
  }
};
const scripts = [
  { key: "check_post", kind: "rule", summary: "Checks a post.", settings: { table: "t_posts", on: ["create"] } },
  { key: "tell_topic", kind: "job", summary: "Tells.", settings: { watch: { table: "t_topics", on: ["update"] } } }
];
const lines = appGuide({ name: "Board", definition, tables, scripts }).split("\n");

test("a public app's guide says where visitors start and that they reach only its public screens", () => {
  const at = lines.indexOf("## What visitors reach");
  assert.deepEqual(lines.slice(at, at + 2), ["## What visitors reach", "A public app: visitors start on the screen board and reach only its public screens."]);
});

test("a select that picks several says so, into its screen value, nothing picked being all", () => {
  assert.ok(lines.includes("- a select Topics of =data.topics, each =row.name, picking several (joined by commas) into state.topics (nothing picked: all)"), lines.join("\n"));
});

test("a select that picks one says so", () => {
  assert.ok(lines.includes("- a select Topic of =data.topics, each =row.name, picking one into state.topics (nothing picked: all)"), lines.join("\n"));
});

test("a rule kept by its table's id is said to run before that table's records, named by its key, are saved", () => {
  assert.ok(lines.includes("- check_post (rule, before create of posts records are saved): Checks a post."), lines.join("\n"));
});

test("a watching job kept by its table's id is said to run when that table's records, named by its key, change", () => {
  assert.ok(lines.includes("- tell_topic (job, when topics records change (update)): Tells."), lines.join("\n"));
});
