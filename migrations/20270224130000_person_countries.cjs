/**
 * Each person's own country: the one they gave (the start page, the question before the app, Your account), unset
 * until they say. Every bot leans local by it.
 * - person_countries: one row per person who has given a country (ux_person_countries_key). country is an ISO
 *   3166-1 alpha-2 code, two capital letters; which codes are countries is the app's list (countries.js), checked
 *   before a save. set_at is when they last set it. Goes with its person.
 *
 * Only adds (expand): a new table the release before never reads. No rows: nobody has said yet.
 * @param {import('knex').Knex} knex
 */

exports.up = async function up(knex) {
  await knex.raw(`create table if not exists person_countries (
    id bigserial primary key,
    user_id bigint not null references users (id) on delete cascade,
    country character(2) not null,
    set_at timestamptz not null default current_timestamp,
    constraint person_countries_country_check check (country ~ '^[A-Z]{2}$')
  )`);
  await knex.raw("create unique index if not exists ux_person_countries_key on person_countries (user_id)");
};

exports.down = async function down(knex) {
  await knex.raw("drop table if exists person_countries");
};
