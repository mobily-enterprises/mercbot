import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import migration from "../../migrations/20270131120000_notes_documents_to_notes.cjs";
import { notesFileProblems } from "../../packages/bots/src/server/templates.js";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The rewording of a home's own templates and its bots' routines for the bot's notes (D-305), in a schema of its own
// inside a transaction rolled back after: the tables it reads and changes, as small as it needs them, with words a home
// template written before D-305 has (as its drafting prompt wrote them). Each comes out with no notes document, passing
// the check a template is saved with; a template without one is left as it was; running it twice changes nothing more.

const PORTS = {
  instructions: "You answer questions about the ports. Keep these facts in the \"Port notes\" document in /files/chat. " +
    "Read the notes before every piece of work, routine runs included.",
  skills: [
    { name: "Getting started", description: "What to know.", instructions: "There is no interview. Write each answer in the \"Port notes\" " +
      "document in /files/chat, one line per fact, worded so it stands on its own (\"Answers name the port\")." },
    { name: "Port review", description: "Its routine.", instructions: "Its instructions: use the \"Port notes\" document, review the ports. " +
      "Read the \"Port notes\" document first." }
  ]
};
const SCHEDULE = {
  instructions: "Keep every fact you learn in the \"Schedule notes\" document in /files/chat.",
  skills: [{ name: "Getting started", description: "What to know.", instructions: "Save each fact in the \"Schedule notes\" document in " +
    "/files/chat as soon as you learn it, one line per fact, worded so it stands on its own (\"The calendar is Family\")." }]
};
const PLAIN = { instructions: "You water the plants. Check your notes first.", skills: [{ name: "Getting started", description: "x", instructions: "There is no interview." }] };
const ROUTINE = "Read the \"Channels notes\" document in /files/chat first. Then look for a few new channels.";

/** Runs `work` on a schema of the test's own holding the tables the migration reads and changes, rolled back after. */
async function beforeTheRewording(context, work) {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  const schema = `notes_wording_${randomBytes(4).toString("hex")}`;
  const trx = await knex.transaction();
  try {
    await trx.raw(`CREATE SCHEMA ${schema}`);
    await trx.raw(`SET LOCAL search_path TO ${schema}`);
    await trx.raw("CREATE TABLE home_templates (id bigint PRIMARY KEY, workspace_id bigint NOT NULL, instructions text NOT NULL, skills jsonb)");
    await trx.raw(`CREATE TABLE home_template_changes (id bigserial PRIMARY KEY, workspace_id bigint NOT NULL, home_template_id bigint NOT NULL,
      changed_at timestamptz DEFAULT now() NOT NULL, changed_by bigint, summary varchar(200) NOT NULL)`);
    await trx.raw("CREATE TABLE bot_routines (id bigint PRIMARY KEY, instructions text NOT NULL)");
    await trx("home_templates").insert([
      { id: 1, workspace_id: 7, instructions: PORTS.instructions, skills: JSON.stringify(PORTS.skills) },
      { id: 2, workspace_id: 7, instructions: SCHEDULE.instructions, skills: JSON.stringify(SCHEDULE.skills) },
      { id: 3, workspace_id: 7, instructions: PLAIN.instructions, skills: JSON.stringify(PLAIN.skills) }
    ]);
    await trx("bot_routines").insert([{ id: 1, instructions: ROUTINE }, { id: 2, instructions: "Check the calendar." }]);
    await work(trx);
  } finally {
    await trx.rollback();
  }
}

const rows = async (trx) => ({
  templates: await trx("home_templates").select("id", "instructions", "skills").orderBy("id"),
  routines: await trx("bot_routines").select("id", "instructions").orderBy("id"),
  changes: await trx("home_template_changes").select("home_template_id", "changed_by", "summary").orderBy("home_template_id")
});

test("a home's templates and routines lose every notes document, and each changed template says so in its changes", async (t) => {
  await beforeTheRewording(t, async (trx) => {
    await migration.up(trx);
    const { templates, routines, changes } = await rows(trx);
    assert.equal(templates[0].instructions, "You answer questions about the ports. Remember every fact you learn. Check your notes before every piece of work.");
    assert.equal(templates[0].skills[0].instructions, "There is no interview. Remember each answer as soon as you learn it (remember), one fact a note, " +
      "worded so it stands on its own (\"Answers name the port\").");
    assert.equal(templates[0].skills[1].instructions, "Its instructions: use your notes, review the ports. Check your notes first.");
    assert.equal(templates[1].instructions, "Remember every fact you learn.");
    assert.equal(templates[1].skills[0].instructions, "Remember each fact as soon as you learn it (remember), one fact a note, " +
      "worded so it stands on its own (\"The calendar is Family\").");
    for (const template of templates) assert.deepEqual(notesFileProblems(template), [], `template ${template.id} passes the check it's saved with`);
    assert.equal(routines[0].instructions, "Check your notes first. Then look for a few new channels.");
    assert.deepEqual(changes, [1, 2].map((id) => ({
      home_template_id: String(id), changed_by: null, summary: "Keeps what it learns in its own notes, instead of a notes file in the chat; changed by Mercbot"
    })));
  });
});

test("a template or routine with no notes document is left as it was, and running it twice changes nothing more", async (t) => {
  await beforeTheRewording(t, async (trx) => {
    await migration.up(trx);
    const once = await rows(trx);
    await migration.up(trx);
    assert.deepEqual(await rows(trx), once, "the second run changes nothing");
    assert.deepEqual({ instructions: once.templates[2].instructions, skills: once.templates[2].skills }, PLAIN, "Plain is as it was");
    assert.equal(once.routines[1].instructions, "Check the calendar.");
  });
});
