import assert from "node:assert/strict";
import test, { after } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A row deleted makes PostgreSQL find every row that names it (ON DELETE CASCADE, SET NULL or RESTRICT), and it has an
// index for that only when a migration made one: without it each delete reads the whole referencing table, every home's
// rows (20261216120000_foreign_key_indexes.cjs; foreignKeyIndexes.integration.test.js shows the plans of some). People
// delete chats, bots, a bot's seat in a chat, connected accounts and more in ordinary requests, and a home deleted takes
// all of its rows, so every foreign key has an index that leads with one of its columns (partial at most on that column
// not being null), but these:
// - a person's (users): an account is deleted whole, rarely, and a column for each person who made, added or changed
//   something would be indexed on every write for it;
// - app_pins, each person's pins before the home's (D-35 amended 2026-12-07), read and written by nothing, kept until a
//   later release drops it;
// - JSKIT's invitations (workspace_invites, workspace_memberships.accepted_invite_id): its tables, and off in Mercbot.
// On the migrated test database; it reads the catalog alone, so it runs beside any other file.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const NOT_INDEXED = Object.freeze(["app_pins", "workspace_invites", "workspace_memberships"]);

test("every foreign key but a person's has an index leading with it, so no delete reads a whole table", async () => {
  const { rows } = await knex.raw(`
    select c.conrelid::regclass::text || '.' || a.attname || ' -> ' || c.confrelid::regclass::text as key
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and t.relnamespace = 'public'::regnamespace and not t.relispartition
      and c.confrelid <> 'users'::regclass and not (c.conrelid::regclass::text = any(?))
      and not exists (
        select 1 from pg_index i
        -- led by one of the key's columns: a key that names its home too reads the home's rows at most
        where i.indrelid = c.conrelid and i.indkey[0] = any(c.conkey)
          -- partial only as far as the look-up implies: an equal value is never null
          and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) = '(' || quote_ident(
            (select l.attname from pg_attribute l where l.attrelid = i.indrelid and l.attnum = i.indkey[0])) || ' IS NOT NULL)')
      )
    order by 1`, [NOT_INDEXED]);
  assert.deepEqual(rows.map((row) => row.key), []);
});
