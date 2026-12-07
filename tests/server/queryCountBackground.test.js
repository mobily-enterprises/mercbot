import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { queriesDuring, statementsDuring } from "../support/queryCount.mjs";

// A count of a piece of work's statements leaves out what a server sends whatever the work: AnyAPI's schema checks, and
// JSKIT realtime's catch-up reads and clean-up deletes of realtime_deliveries, which land in any window by chance. An
// event the work itself publishes (its insert) still counts.
const BACKGROUND = [
  'select "id" from "any_resource_configs"',
  'select "id", "origin", "envelope" from "realtime_deliveries" where "id" > $1 order by "id"',
  'delete from "realtime_deliveries" where "created_at" < $1'
];
const WORK = ['select * from "chats" where "id" = $1', 'insert into "realtime_deliveries" ("origin", "envelope") values ($1, $2)'];

/** A knex stand-in that sends `sqls` as its queries while the counted work runs. */
function sending(sqls) {
  const knex = new EventEmitter();
  return { knex, work: async () => sqls.forEach((sql) => knex.emit("query", { sql, bindings: [] })) };
}

test("a count leaves out the schema checks and realtime's catch-up reads and deletes, and keeps the work's own statements", async () => {
  const { knex, work } = sending([...BACKGROUND, ...WORK]);
  assert.equal(await queriesDuring(knex, work), 2);
  const { knex: again, work: workAgain } = sending([...BACKGROUND, ...WORK]);
  assert.deepEqual((await statementsDuring(again, workAgain, /./u)).map((statement) => statement.sql), WORK);
});
