/**
 * The home's main bot looks like Mercbot's logo (the owner, 21 Dec 2026): Mercbot's own cloud, the "mercbot" shape, in
 * its orange (D-44), where it was made in black (#1C1C1C) on the plain cloud. A new home's main bot is made that way
 * (mainBot.js MAIN_BOT); this gives the same look to each main bot still in the old one, matched by its colour
 * whatever its case, whichever shape it has. A main bot whose colour someone changed keeps the look they chose.
 *
 * Only adds (expand): one statement over the main bots, one a home, with values the release before already draws, and
 * running it again changes nothing more; on an empty database it changes nothing.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("UPDATE bots SET color = '#FD690F', shape = 'mercbot' WHERE is_main AND lower(color) = '#1c1c1c'");
};

// The main bots keep Mercbot's look: the release before draws it, and a main bot in orange on Mercbot's cloud can't be
// told apart from one someone gave that look.
exports.down = async function down() {};
