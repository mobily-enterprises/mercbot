import assert from "node:assert/strict";
import { beforeEach } from "node:test";
import { statementsDuring } from "./queryCount.mjs";

/** What a plan node returned and removed, times its loops. */
const rowsOf = (node) => ((node["Actual Rows"] || 0) + (node["Rows Removed by Filter"] || 0) + (node["Rows Removed by Index Recheck"] || 0)) * (node["Actual Loops"] || 1);

/** A plan's nodes as lines: each one's type, its table or index, and the rows it read. */
const nodeLines = (node, depth = 0) => [
  `${"  ".repeat(depth)}${node["Node Type"]} ${node["Index Name"] || node["Relation Name"] || ""} ${rowsOf(node)}`,
  ...(node.Plans || []).flatMap((child) => nodeLines(child, depth + 1))
];

/**
 * The rows a plan's scans read from its tables (planOf's rowsRead without a bitmap's index entries, which its heap scan
 * reads again): the same whether PostgreSQL walks the index or makes a bitmap of it, which it picks by its statistics.
 */
const tableRows = (node) => (node["Relation Name"] && node["Node Type"] !== "ModifyTable" ? rowsOf(node) : 0)
  + (node.Plans || []).reduce((sum, child) => sum + tableRows(child), 0);

/**
 * What a file proving its reads by their plans (planOf) uses on `knex`: rows inserted a thousand at a time, the
 * statements some work sends, each plan's indexes and table rows, and the test's plans for its failure's message (kept
 * from each test's start: this registers the file's beforeEach that forgets the last test's).
 * @param {import("knex").Knex} knex
 */
export function planReads(knex) {
  const planned = [];
  beforeEach(() => {
    planned.length = 0;
  });
  return Object.freeze({
    /** Inserts rows a thousand at a time. */
    async insertAll(table, rows) {
      for (let from = 0; from < rows.length; from += 1000) await knex(table).insert(rows.slice(from, from + 1000));
    },
    /** The statements `work` sends that `matching` matches, `count` of them (else the test fails, naming them). */
    async sent(work, matching, count = 1) {
      const statements = await statementsDuring(knex, work, matching);
      assert.equal(statements.length, count, statements.map(({ sql }) => sql).join("\n"));
      return statements;
    },
    /** What a plan read: its indexes, and its tables' rows. */
    readOf(plan) {
      planned.push([plan.sql, ...nodeLines(plan.plan)].join("\n"));
      return [[...plan.indexes], tableRows(plan.plan)];
    },
    /** The test's plans, for its failure's message. */
    plans: () => planned.join("\n\n")
  });
}
