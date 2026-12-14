/**
 * Bots keep their notes (D-305), so a home's own templates and its bots' routines no longer tell a bot to keep facts in
 * an "X notes" document in /files/chat: their words are reworded by the one map the library's checks also read
 * (packages/bots/src/server/notesWording.js), and each home template it changes gets a line in its changes, as an edit
 * in Settings would. Text without a notes document is left as it is, so running it twice changes nothing more.
 *
 * Changes rows (a data backfill), never the schema: the release before reads the reworded words as it read the old
 * ones, and nothing is taken away. Its down leaves the words as they are now, as the old ones can't be told apart from
 * an edit made since.
 * @param {import('knex').Knex} knex
 */
const SUMMARY = "Keeps what it learns in its own notes, instead of a notes file in the chat; changed by Mercbot";
const MENTION = String.raw`notes\\?" document`;

exports.up = async function up(knex) {
  const { withoutNotesDocuments } = await import("@local/bots/server/notesWording");
  const reworded = (text) => withoutNotesDocuments(text ?? "");
  await knex.transaction(async (trx) => {
    const templates = await trx("home_templates")
      .select("id", "workspace_id", "instructions", "skills")
      .whereRaw("instructions ~ ? or skills::text ~ ?", [MENTION, MENTION]);
    for (const template of templates) {
      const skills = (Array.isArray(template.skills) ? template.skills : []).map((skill) => ({
        ...skill,
        ...(typeof skill?.instructions === "string" ? { instructions: reworded(skill.instructions) } : {}),
        ...(typeof skill?.description === "string" ? { description: reworded(skill.description) } : {})
      }));
      const instructions = reworded(template.instructions);
      if (instructions === template.instructions && JSON.stringify(skills) === JSON.stringify(template.skills)) continue;
      await trx("home_templates").where({ id: template.id }).update({ instructions, skills: JSON.stringify(skills) });
      await trx("home_template_changes").insert({ workspace_id: template.workspace_id, home_template_id: template.id, changed_by: null, summary: SUMMARY });
    }
    const routines = await trx("bot_routines").select("id", "instructions").whereRaw("instructions ~ ?", [MENTION]);
    for (const routine of routines) {
      const instructions = reworded(routine.instructions);
      if (instructions !== routine.instructions) await trx("bot_routines").where({ id: routine.id }).update({ instructions });
    }
  });
};

exports.down = async function down() {};
