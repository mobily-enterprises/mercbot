/**
 * The apps platform's reports its handles cannot express (Layer 5): each a scoped query on the
 * owner's own tables, under the call's options, with other tables joined only as their scoped
 * subqueries. audit_events.xid (xid8) is no resource field and no filter reads it, so the
 * reads by transaction id say which columns they compare in SQL.
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} resources the apps
 *   feature's handles
 */
export function createAppsRepository({ apps: appRows, appWatches, appScripts, appScriptRuns, appScriptRounds, auditEvents, appJobs }) {
  const audit = (field) => auditEvents.column(field, "e");
  const app = (field) => appRows.column(field, "a");
  const job = (field) => appJobs.column(field, "j");

  // Knex: report - the enabled watches with audit entries on their table between their cursor and the horizon, in id
  // order (the watch loop's candidates, claimed next with SKIP LOCKED)
  async function watchesWithNews(horizon, options) {
    const { query: news } = await auditEvents.scopedQuery({ alias: "e" }, options);
    news
      .select(audit("id"))
      .whereColumn(audit("workspaceId"), appWatches.column("workspaceId", "w"))
      .whereColumn(audit("tableId"), appWatches.column("tableId", "w"))
      .whereRaw("e.xid >= w.cursor and e.xid < ?::xid8", [horizon]);
    const { query } = await appWatches.scopedQuery({ alias: "w", filters: { enabled: true } }, options);
    const rows = await query.select({ id: appWatches.column("id", "w") }).whereExists(news).orderBy(appWatches.column("id", "w"));
    return rows.map((row) => String(row.id));
  }

  // Knex: report - the enabled jobs that watch a table with audit entries on it between their cursor and the horizon,
  // in id order (the due scripts' candidates, claimed next with SKIP LOCKED)
  async function watchingScriptsWithNews(horizon, options) {
    const { query: news } = await auditEvents.scopedQuery({ alias: "e" }, options);
    news
      .select(audit("id"))
      .whereColumn(audit("workspaceId"), appScripts.column("workspaceId", "s"))
      .whereRaw("e.table_id = s.settings->'watch'->>'table' and e.xid >= s.cursor and e.xid < ?::xid8", [horizon]);
    const { query } = await appScripts.scopedQuery({ alias: "s", filters: { kind: "job", enabled: true } }, options);
    const rows = await query
      .select({ id: appScripts.column("id", "s") })
      .whereNotNull(appScripts.column("cursor", "s"))
      .whereExists(news)
      .orderBy(appScripts.column("id", "s"));
    return rows.map((row) => String(row.id));
  }

  /**
   * A table's audit entries of the given actions between a cursor and the horizon, after an entry id: a page in id
   * order (what a watch or a watching job reads).
   */
  async function changesBetween({ tableId, actions, cursor, horizon, after, limit }, options) {
    const filters = { tableId, actions, changedSince: cursor, changedBefore: horizon, ...(after ? { afterId: after } : {}) };
    return (await auditEvents.query({ filters, sort: ["id"], page: { size: limit } }, options)).records;
  }

  // Knex: newest-per-group - each script's latest `runs` runs, however many scripts: the scripts' scoped runs numbered
  // newest first per script, so each script reads only its own runs, at most RUNS_KEPT of them (scripts.js prunes the
  // rest). A scoped builder can't join laterally, which would read only the newest `runs` of each.
  async function latestRuns(scriptIds, runs, options) {
    if (!scriptIds.length || runs < 1) return [];
    const { query: numbered } = await appScriptRuns.scopedQuery({ alias: "r" }, options);
    numbered
      .select("r.*")
      .select(appScriptRuns.raw("row_number() over (partition by ?? order by ?? desc) as n", [
        appScriptRuns.column("scriptId", "r"),
        appScriptRuns.column("id", "r")
      ]))
      .whereIn(appScriptRuns.column("scriptId", "r"), scriptIds);
    const { query } = await appScripts.scopedQuery({ alias: "s", filters: { id: scriptIds } }, options);
    const rows = await query
      .join(numbered.as("runs"), "runs.script_id", appScripts.column("id", "s"))
      .where("runs.n", "<=", runs)
      .select({
        scriptId: "runs.script_id",
        id: "runs.id",
        startedAt: "runs.started_at",
        ok: "runs.ok",
        ms: "runs.ms",
        calls: "runs.calls",
        error: "runs.error",
        log: "runs.log",
        via: "runs.via"
      })
      .orderBy([{ column: "runs.script_id" }, { column: "runs.id", order: "desc" }]);
    return rows.map((row) => ({ ...row, scriptId: String(row.scriptId) }));
  }

  // Knex: newest-per-group - an app's newest `rounds` coding-loop rounds of each of its scripts' `keys`, in one statement:
  // a newest-first read of each key's own index range (ix_app_script_rounds_script: app_id, script_key, id), so the Logic
  // tab reads a few rounds a script however many the app had. A scoped builder can't join laterally, which would say it
  // in one select; each key's ids are its own scoped select, the selects joined by UNION ALL in the outer read's filter
  async function latestRounds(appId, keys, rounds, options) {
    if (!keys.length || rounds < 1) return [];
    const reads = [];
    for (const key of keys) {
      const { query } = await appScriptRounds.scopedQuery({ alias: "r" }, options);
      reads.push(query
        .where(appScriptRounds.column("appId", "r"), String(appId))
        .where(appScriptRounds.column("scriptKey", "r"), String(key))
        .select({ id: appScriptRounds.column("id", "r") })
        .orderBy(appScriptRounds.column("id", "r"), "desc")
        .limit(rounds));
    }
    // The scoped builders are read-only (no union of their own): each key's read is a subquery of the outer one's ids.
    const { query } = await appScriptRounds.scopedQuery({ alias: "o" }, options);
    return query
      .whereIn(appScriptRounds.column("id", "o"), function newest() {
        const [first, ...rest] = reads;
        this.select("k.id").from(first.as("k"));
        for (const read of rest) {
          this.unionAll(function more() {
            this.select("k.id").from(read.as("k"));
          });
        }
      })
      .select({
        scriptKey: appScriptRounds.column("scriptKey", "o"),
        round: appScriptRounds.column("round", "o"),
        passed: appScriptRounds.column("passed", "o"),
        failed: appScriptRounds.column("failed", "o"),
        failures: appScriptRounds.column("failures", "o"),
        createdAt: appScriptRounds.column("createdAt", "o")
      })
      .orderBy([{ column: appScriptRounds.column("scriptKey", "o") }, { column: appScriptRounds.column("id", "o"), order: "desc" }]);
  }

  // Knex: newest-per-group - the ids of each script's runs past its newest `kept`, which the prune deletes, at most
  // `limit` a sweep
  async function runsPastNewest(kept, limit, options) {
    const { query: ranked } = await appScriptRuns.scopedQuery({ alias: "k" }, options);
    ranked
      .select({ id: appScriptRuns.column("id", "k") })
      .select(appScriptRuns.raw("row_number() over (partition by ?? order by ?? desc) as n", [
        appScriptRuns.column("scriptId", "k"),
        appScriptRuns.column("id", "k")
      ]));
    const { query } = await appScriptRuns.scopedQuery({ alias: "r" }, options);
    const rows = await query
      .join(ranked.as("ranked"), "ranked.id", appScriptRuns.column("id", "r"))
      .where("ranked.n", ">", kept)
      .select({ id: appScriptRuns.column("id", "r") })
      .limit(limit);
    return rows.map((row) => String(row.id));
  }

  // Knex: newest-per-group - the ids of each script's coding-loop rounds past its newest `kept` (ix_app_script_rounds_script:
  // app_id, script_key, id), which the prune deletes, at most `limit` a sweep
  async function roundsPastNewest(kept, limit, options) {
    const { query: ranked } = await appScriptRounds.scopedQuery({ alias: "k" }, options);
    ranked
      .select({ id: appScriptRounds.column("id", "k") })
      .select(appScriptRounds.raw("row_number() over (partition by ??, ?? order by ?? desc) as n", [
        appScriptRounds.column("appId", "k"),
        appScriptRounds.column("scriptKey", "k"),
        appScriptRounds.column("id", "k")
      ]));
    const { query } = await appScriptRounds.scopedQuery({ alias: "r" }, options);
    const rows = await query
      .join(ranked.as("ranked"), "ranked.id", appScriptRounds.column("id", "r"))
      .where("ranked.n", ">", kept)
      .select({ id: appScriptRounds.column("id", "r") })
      .limit(limit);
    return rows.map((row) => String(row.id));
  }

  // Knex: newest-per-group - the latest entry's actor of each actor id given (the Activity filter's, which the handle's
  // distinctValues lists), for their type and name: one statement whatever their number. Each actor's latest is the id
  // of its own scoped subquery, the first entry at or past the actor in ix_audit_events_actor's own order (workspace_id,
  // actor id, id desc), one step down that index. Asked as "the newest entry of actor X" instead, the planner may walk
  // the home's entries newest first until it meets X, which for one who changed something long ago is the whole
  // history. A scoped builder can't join laterally, which would say it once for every id.
  async function latestActors(actorIds, options) {
    if (!actorIds.length) return [];
    const newest = await Promise.all(actorIds.map(async (actorId) => {
      const { query: latest } = await auditEvents.scopedQuery({ alias: "l" }, options);
      const latestActorId = auditEvents.raw("??->>'id'", [auditEvents.column("actor", "l")]);
      latest
        .select(auditEvents.column("id", "l"))
        .where(latestActorId, ">=", String(actorId))
        .orderBy(latestActorId)
        .orderBy(auditEvents.column("id", "l"), "desc")
        .limit(1);
      return { latest };
    }));
    const { query } = await auditEvents.scopedQuery({ alias: "e" }, options);
    const rows = await query.select({ actor: audit("actor") }).whereIn(audit("id"), newest.map(({ latest }) => latest));
    return rows.map((row) => row.actor);
  }

  // Knex: report - the apps a person made, in every home the call's options reach, newest first, with their homes and
  // whether they are public (ix_apps_made_by_user). An app's home is its ownership field, which the handle's own reads
  // keep hidden
  async function appsMadeBy(userId, limit, options) {
    const { query } = await appRows.scopedQuery({ alias: "a" }, options);
    const rows = await query
      .where(app("madeByUserId"), String(userId))
      .whereNull(app("retiredAt"))
      .orderBy([{ column: app("createdAt"), order: "desc" }, { column: app("id"), order: "desc" }])
      .select({ id: app("id"), name: app("name"), kind: app("kind"), workspaceId: app("workspaceId"), publicAt: app("publicAt"), createdAt: app("createdAt") })
      .limit(limit);
    return rows.map((row) => ({ ...row, id: String(row.id), workspaceId: String(row.workspaceId) }));
  }

  // Knex: totals - how many public apps each of these homes has (ux_apps_slug leads with the home)
  async function publicAppsByHome(workspaceIds, options) {
    if (workspaceIds.length === 0) return new Map();
    const { query } = await appRows.scopedQuery({ alias: "a" }, options);
    const rows = await query
      .whereIn(app("workspaceId"), workspaceIds.map(String))
      .whereNotNull(app("publicAt"))
      .whereNull(app("retiredAt"))
      .groupBy(app("workspaceId"))
      .select({ workspaceId: app("workspaceId") })
      .count({ apps: "*" });
    return new Map(rows.map((row) => [String(row.workspaceId), Number(row.apps)]));
  }

  // Knex: totals - what a watch's limit counts at a firing (D-134): its runs in the hour, which is the database's clock's
  // as the hour's start was stamped by it (watches.js ran), never a server's, and its tasks queued and not yet run
  // (ix_app_jobs_waiting_watch)
  async function countedInHour(watchId, options) {
    const [start, runs] = [appWatches.column("runsHourStart", "w"), appWatches.column("runsInHour", "w")];
    const { query: inHour } = await appWatches.scopedQuery({ alias: "w" }, options);
    inHour
      .select(appWatches.raw("case when ?? > now() - interval '1 hour' then ?? else 0 end", [start, runs]))
      .where(appWatches.column("id", "w"), String(watchId));
    const { query } = await appJobs.scopedQuery({ alias: "j" }, options);
    const [row] = await query
      .where(job("watchId"), String(watchId))
      .where(job("status"), "queued")
      .count({ waiting: "*" })
      .select({ runs: inHour });
    return Number(row.runs || 0) + Number(row.waiting);
  }

  // Knex: report - who made the record the column `id` names (a runtime table's, in the query that embeds this): the
  // person of its first create in the home's trail that names one (ix_audit_events_record), the actor when a person made
  // it, else the person a bot or script made it for (its via's `person`), as their id, for an upgrade's own step that
  // gives each record of a table everyone shared to its maker (dataUpgrades.js own, D-145, amended 2 Dec)
  // Answered as `{ query }`, never the builder itself, which awaiting would run.
  async function recordMaker(tableId, id, options) {
    const { query } = await auditEvents.scopedQuery({ alias: "e" }, options);
    const columns = [audit("actor"), audit("actor"), audit("via")];
    query
      .select(auditEvents.raw("(case when ?? ->> 'type' = 'person' then ?? ->> 'id' else ?? ->> 'person' end) as maker", columns))
      .where(audit("tableId"), String(tableId))
      .where(audit("action"), "create")
      .whereRaw("(case when ?? ->> 'type' = 'person' then ?? ->> 'id' else ?? ->> 'person' end) is not null", columns)
      .whereRaw("?? = ??::text", [audit("recordId"), id])
      .orderBy(audit("id"))
      .limit(1);
    return { query };
  }

  // Knex: newest-per-group - who made each record of a table given (`ids`), as recordMaker reads one: the person of its
  // first create in the home's trail that names one, in one statement however many there are (ix_audit_events_record),
  // as a Map of record id → person id, without those no person made (D-311)
  async function recordMakers(tableId, ids, options) {
    if (!ids.length) return new Map();
    const { query } = await auditEvents.scopedQuery({ alias: "e" }, options);
    const columns = [audit("actor"), audit("actor"), audit("via")];
    const rows = await query
      .distinctOn(audit("recordId"))
      .select(
        { recordId: audit("recordId") },
        auditEvents.raw("(case when ?? ->> 'type' = 'person' then ?? ->> 'id' else ?? ->> 'person' end) as maker", columns)
      )
      .where(audit("tableId"), String(tableId))
      .where(audit("action"), "create")
      .whereIn(audit("recordId"), ids.map(String))
      .whereRaw("(case when ?? ->> 'type' = 'person' then ?? ->> 'id' else ?? ->> 'person' end) is not null", columns)
      .orderBy([audit("recordId"), audit("id")]);
    return new Map(rows.map((row) => [String(row.recordId), String(row.maker)]));
  }

  return Object.freeze({
    recordMaker,
    recordMakers,
    countedInHour,
    watchesWithNews,
    watchingScriptsWithNews,
    changesBetween,
    latestRuns,
    latestRounds,
    runsPastNewest,
    roundsPastNewest,
    latestActors,
    appsMadeBy,
    publicAppsByHome
  });
}
