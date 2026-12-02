import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The port to one computer per chat (D-197, migration 20261215120000): each chat's saved browser comes from its bot whose
// computer was used last (its profile or snapshot saved last), with its files' names, its page and its sign-ins; every
// routine of a bot that doesn't lead its chat moves to the leader (the first bot there that isn't archived); a queued
// screenshot check names its computer's chat; and the per-bot tables go. The migration has run on the test database, so
// this puts the tables back as they were before it, seeds them, runs it, and rolls all of it back.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const require = createRequire(import.meta.url);
const migration = require("../../migrations/20261215120000_chat_computers.cjs");
const knex = await connectTestDatabase();
after(() => knex.destroy());

// The tables as they were before the migration.
const BEFORE = `
  DROP TABLE chat_computer_tickets;
  DROP TABLE chat_browser_state;
  DROP TABLE chat_computers;
  DROP INDEX ix_conversations_lead;
  ALTER TABLE conversations DROP COLUMN lead_chat_bot_id;
  ALTER TABLE chat_bots DROP CONSTRAINT chat_bots_seat_chat_unique;
  DROP INDEX ix_bot_routines_waiting;
  ALTER TABLE bot_routines DROP CONSTRAINT bot_routines_one_place, DROP COLUMN conversation_id,
    ALTER COLUMN chat_bot_id SET NOT NULL;
  CREATE TABLE bot_computers (
    chat_bot_id bigint PRIMARY KEY REFERENCES chat_bots (id) ON DELETE CASCADE,
    workspace_id bigint NOT NULL, server_id character varying(200) NOT NULL,
    state character varying(20) DEFAULT 'asleep' NOT NULL, url text DEFAULT '' NOT NULL, error text DEFAULT '' NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL, controlled_by bigint, controlled_at timestamp with time zone
  );
  CREATE TABLE bot_browser_state (
    chat_bot_id bigint PRIMARY KEY REFERENCES chat_bots (id) ON DELETE CASCADE,
    workspace_id bigint NOT NULL, profile_saved_at timestamp with time zone, cookies_saved_at timestamp with time zone,
    url text DEFAULT '' NOT NULL, profile_file character varying(80), profile_sha256 character varying(64), profile_bytes bigint,
    cookies_sha256 character varying(64), sign_ins jsonb DEFAULT '[]'::jsonb NOT NULL
  );
  CREATE TABLE computer_tickets (
    ticket character varying(64) PRIMARY KEY, expires_at timestamp with time zone NOT NULL,
    chat_bot_id bigint NOT NULL REFERENCES chat_bots (id) ON DELETE CASCADE, workspace_id bigint NOT NULL
  );
`;

test("each chat keeps its bots' browser used last, routines go to its leader, and the per-bot tables go", async () => {
  const trx = await knex.transaction();
  try {
    await trx.raw(BEFORE);
    const [anna] = (await trx("users").orderBy("id").limit(1).pluck("id")).map(String);
    const [home] = await trx("workspaces").insert({ slug: `port-${randomBytes(5).toString("hex")}`, name: "Port", owner_user_id: anna, is_personal: false }).returning("id");
    const homeId = String(home.id);
    const bot = async (name, archived = false) => String((await trx("bots").insert({
      workspace_id: homeId, made_by: anna, name, color: "#1E86FC", ...(archived ? { archived_at: new Date() } : {})
    }).returning("id"))[0].id);
    const [chorus, channels, mercbot, old] = [await bot("Chorus"), await bot("Channels"), await bot("Mercbot"), await bot("Old", true)];
    const chat = async (title, bots) => {
      const [row] = await trx("conversations").insert({ workspace_id: homeId, kind: "public", title, made_by: anna }).returning("id");
      const seats = await trx("chat_bots").insert(bots.map((botId, position) => ({ conversation_id: row.id, workspace_id: homeId, bot_id: botId, position })))
        .returning(["id", "bot_id"]);
      return { id: String(row.id), seat: Object.fromEntries(seats.map((seat) => [String(seat.bot_id), String(seat.id)])) };
    };
    const social = await chat("Social Posts", [chorus]);
    const table = await chat("Table", [channels, mercbot]);
    const archivedFirst = await chat("Archived first", [old, mercbot]);
    const empty = await chat("No browser", [chorus]);
    const saved = (seat, fields) => trx("bot_browser_state").insert({ chat_bot_id: seat, workspace_id: homeId, ...fields });
    // Chorus's browser, the one that matters most: its profile and its newer cookies come over whole.
    await saved(social.seat[chorus], {
      profile_saved_at: "2026-12-01T23:51:11Z", cookies_saved_at: "2026-12-01T23:45:09Z", url: "https://social.example/compose",
      profile_file: "profile-1-chorus.sealed", profile_sha256: "a".repeat(64), profile_bytes: 1234, cookies_sha256: "b".repeat(64),
      sign_ins: JSON.stringify([{ label: "Social", kind: "site", since: "2026-12-01T10:00:00Z" }])
    });
    // In Table, Channels saved its profile first, Mercbot its snapshot later: Mercbot's computer was used last.
    await saved(table.seat[channels], { profile_saved_at: "2026-11-20T10:00:00Z", profile_file: "profile-2-channels.sealed", profile_sha256: "c".repeat(64) });
    await saved(table.seat[mercbot], { cookies_saved_at: "2026-11-25T10:00:00Z", cookies_sha256: "d".repeat(64), url: "https://table.example" });
    const routine = (seat, name) => trx("bot_routines").insert({ workspace_id: homeId, chat_bot_id: seat, made_by: anna, name, schedule: "every day", instructions: "x" });
    await routine(social.seat[chorus], "Post daily");
    await routine(table.seat[mercbot], "Check the table");
    await routine(archivedFirst.seat[old], "Old one's");
    await trx("media_checks").insert({ workspace_id: homeId, origin: "screenshot", path: `${social.seat[chorus]}-${"e".repeat(16)}.jpg`, chat_bot_id: social.seat[chorus] });

    await migration.up(trx);

    const browsers = Object.fromEntries((await trx("chat_browser_state").where({ workspace_id: homeId })).map((row) => [String(row.conversation_id), row]));
    assert.deepEqual(Object.keys(browsers).sort(), [social.id, table.id].sort(), "a chat whose bots saved no browser has none");
    const chorusPorted = browsers[social.id];
    assert.deepEqual(
      [chorusPorted.profile_file, chorusPorted.profile_sha256, Number(chorusPorted.profile_bytes), chorusPorted.cookies_sha256, chorusPorted.url, chorusPorted.sign_ins],
      ["profile-1-chorus.sealed", "a".repeat(64), 1234, "b".repeat(64), "https://social.example/compose", [{ label: "Social", kind: "site", since: "2026-12-01T10:00:00Z" }]]
    );
    assert.deepEqual([chorusPorted.profile_saved_at.toISOString(), chorusPorted.cookies_saved_at.toISOString()], ["2026-12-01T23:51:11.000Z", "2026-12-01T23:45:09.000Z"]);
    assert.deepEqual([browsers[table.id].cookies_sha256, browsers[table.id].profile_file, browsers[table.id].url], ["d".repeat(64), null, "https://table.example"],
      "Table keeps Mercbot's, used last");
    assert.equal(empty.id in browsers, false);

    const routines = Object.fromEntries((await trx("bot_routines").where({ workspace_id: homeId })).map((row) => [row.name, String(row.chat_bot_id)]));
    assert.deepEqual(routines, {
      "Post daily": social.seat[chorus],
      "Check the table": table.seat[channels],
      "Old one's": archivedFirst.seat[mercbot]
    }, "each to its chat's first bot that isn't archived");
    const check = await trx("media_checks").where({ workspace_id: homeId }).first("chat_bot_id", "conversation_id");
    assert.deepEqual([check.chat_bot_id, String(check.conversation_id)], [null, social.id]);
    for (const gone of ["bot_computers", "bot_browser_state", "computer_tickets"]) assert.equal(await trx.schema.hasTable(gone), false, `${gone} is gone`);
  } finally {
    await trx.rollback();
  }
});
