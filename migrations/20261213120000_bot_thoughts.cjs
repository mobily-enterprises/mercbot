/**
 * What a bot thought at each step of its reply (D-178), kept outside production only, for reading how it worked: one
 * row a model step, its reasoning as the provider gave it. Only adds (expand): a table the release before never reads.
 * - bot_thoughts: the home, the bot and the chat the reply was in, the step's number within the reply's passes, and its
 *   reasoning. A chat's or a bot's removal takes its thoughts with it.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    create table bot_thoughts (
      workspace_id bigint not null references workspaces (id) on delete cascade,
      id bigserial,
      bot_id bigint not null references bots (id) on delete cascade,
      chat_id bigint not null references conversations (id) on delete cascade,
      step integer not null constraint ck_bot_thoughts_step check (step >= 1),
      text text not null,
      created_at timestamptz not null default now(),
      primary key (workspace_id, id)
    )`);
  await knex.raw("create index ix_bot_thoughts_chat on bot_thoughts (chat_id, created_at)");
  await knex.raw("create index ix_bot_thoughts_id on bot_thoughts (id)");
};

exports.down = async function down(knex) {
  await knex.raw("drop table if exists bot_thoughts");
};
