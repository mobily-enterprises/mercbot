// Counting a piece of work's SQL, for the cases that check a cost doesn't grow with the rows.

// AnyAPI checks its schema versions every few seconds whatever the work; those reads aren't the work's.
export const SCHEMA_CHECK = /any_(resource|field|relationship)_configs/u;
// JSKIT realtime's catch-up reads and clean-up deletes of its events between servers (@jskit-ai/realtime), which land in
// any window by chance; an event the work publishes (its insert) is the work's and counts.
const REALTIME_UPKEEP = /^\s*(select\b[\s\S]*\bfrom "realtime_deliveries"|delete from "realtime_deliveries")/iu;
/** Whether a statement is a server's own upkeep, sent whatever the work, rather than the work's. */
const upkeep = (sql) => SCHEMA_CHECK.test(sql) || REALTIME_UPKEEP.test(sql);

/**
 * How many SQL statements `work` sends through `knex`, transactions included, apart from a server's upkeep
 * (AnyAPI's schema checks, realtime's catch-up); with `matching`, only the statements whose SQL it matches.
 * @param {import("knex").Knex} knex
 * @param {() => Promise<unknown>} work
 * @param {{ matching?: RegExp }} [options]
 */
export async function queriesDuring(knex, work, { matching = null } = {}) {
  let count = 0;
  const counted = (query) => {
    const sql = String(query?.sql || "");
    if (!upkeep(sql) && (!matching || matching.test(sql))) count += 1;
  };
  knex.on("query", counted);
  try {
    await work();
  } finally {
    knex.removeListener("query", counted);
  }
  return count;
}

/**
 * What `work` answers, as `answer`, and how many SQL statements it sent, as `queries` (counted as queriesDuring counts
 * them, with the same `matching`).
 * @template T
 * @param {import("knex").Knex} knex
 * @param {() => Promise<T>} work
 * @param {{ matching?: RegExp }} [options]
 * @returns {Promise<{ answer: T, queries: number }>}
 */
export async function queriesAndAnswer(knex, work, options) {
  let answer;
  const queries = await queriesDuring(knex, async () => {
    answer = await work();
  }, options);
  return { answer, queries };
}

/**
 * Every row each statement `work` sends answers, as JSON, with what `work` returns: `{ answer, rows }`.
 * @template T
 * @param {import("knex").Knex} knex
 * @param {() => Promise<T>} work
 * @returns {Promise<{ answer: T, rows: string[] }>}
 */
export async function rowsDuring(knex, work) {
  const rows = [];
  const answered = (response) => rows.push(...(Array.isArray(response) ? response : response?.rows || []).map((row) => JSON.stringify(row)));
  knex.on("query-response", answered);
  try {
    return { answer: await work(), rows };
  } finally {
    knex.removeListener("query-response", answered);
  }
}

/**
 * How many rows the database sends back, while `work` runs, for the statements that read `table`.
 * @param {import("knex").Knex} knex
 * @param {string} table
 * @param {() => Promise<unknown>} work
 */
export async function rowsFrom(knex, table, work) {
  const reads = new RegExp(`from "${table}"`, "u");
  let rows = 0;
  const counted = (response, query) => {
    if (reads.test(String(query?.sql || ""))) rows += Array.isArray(response) ? response.length : response?.rows?.length ?? 0;
  };
  knex.on("query-response", counted);
  try {
    await work();
  } finally {
    knex.removeListener("query-response", counted);
  }
  return rows;
}

/**
 * The SQL statements `work` sends whose SQL `matching` matches, apart from AnyAPI's schema checks, as
 * { sql, bindings }, to look at their plans (planOf) when one statement's cost, not the number of
 * statements, is the question.
 * @param {import("knex").Knex} knex
 * @param {() => Promise<unknown>} work
 * @param {RegExp} matching
 */
export async function statementsDuring(knex, work, matching) {
  const statements = [];
  const seen = (query) => {
    const sql = String(query?.sql || "");
    if (!upkeep(sql) && matching.test(sql)) statements.push({ sql, bindings: query.bindings || [] });
  };
  knex.on("query", seen);
  try {
    await work();
  } finally {
    knex.removeListener("query", seen);
  }
  return statements;
}

/**
 * For work that is one query whose cost hides in how much it reads: the plans (planOf) of the reads
 * (select or with) that `work` sends.
 * @param {import("knex").Knex} knex
 * @param {() => Promise<unknown>} work
 */
export async function plansDuring(knex, work) {
  const plans = [];
  for (const statement of await statementsDuring(knex, work, /^\s*(select|with)\b/iu)) plans.push(await planOf(knex, statement));
  return plans;
}

/**
 * How PostgreSQL runs one statement: it runs again under EXPLAIN (ANALYZE, FORMAT JSON) in a
 * transaction that is then rolled back, so a write leaves nothing behind, with sequential scans off,
 * so a small test table is read through an index whenever one fits, as a large one would be. The
 * answer is { sql, plan, rowsRead, indexes }: `rowsRead` sums, over the nodes that read a table or an
 * index, the rows they returned and the rows their filters removed, times their loops (index and heap
 * of a bitmap scan both count); `indexes` names the indexes used.
 * @param {import("knex").Knex} knex
 * @param {{ sql: string, bindings: unknown[] }} statement
 */
export async function planOf(knex, { sql, bindings }) {
  // Knex reports PostgreSQL's numbered placeholders ($1); its raw() takes "?", and a backslash before a literal one.
  const values = [];
  const text = sql.replace(/\?/gu, "\\?").replace(/\$(\d+)/gu, (_, number) => (values.push(bindings[Number(number) - 1]), "?"));
  const transaction = await knex.transaction();
  let plan = null;
  try {
    await transaction.raw("set local enable_seqscan = off");
    plan = (await transaction.raw(`explain (analyze, format json) ${text}`, values)).rows[0]["QUERY PLAN"][0].Plan;
  } finally {
    await transaction.rollback();
  }
  const indexes = new Set();
  const read = (node) => {
    if (node["Index Name"]) indexes.add(node["Index Name"]);
    const own = node["Relation Name"] || node["Index Name"]
      ? ((node["Actual Rows"] || 0) + (node["Rows Removed by Filter"] || 0) + (node["Rows Removed by Index Recheck"] || 0)) * (node["Actual Loops"] || 1)
      : 0;
    return own + (node.Plans || []).reduce((sum, child) => sum + read(child), 0);
  };
  return { sql, plan, rowsRead: read(plan), indexes };
}
