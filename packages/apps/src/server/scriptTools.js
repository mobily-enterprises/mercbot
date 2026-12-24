import { passedOn } from "@jskit-ai/resource-runtime/server";
import { checkQuery, titlesAsked, toolInputProblems, whereFor } from "./scriptChecks.js";
import { GateError } from "./validate.js";
import { refused } from "./hostRefusal.js";

// An app's functions as its bot's tools, and scripts' grouped query, how often included (D-164), for scripts.js.

// What a tool that only reads may call: reads of records, the person, a walking order, the connected apps' actions'
// list, and the web's GET; anything else could change something, and is refused.
const READ_ONLY_CALLS = {
  records: new Set(["list", "get", "totals", "query"]),
  people: new Set(["me"]),
  route: new Set(["order"]),
  connected: new Set(["actions"])
};

/** Why a host call is refused to a tool that only reads, or null when it only reads. */
export function readOnlyRefusal(group, name, args) {
  const reads = group === "web" ? String(args[1]?.method || "GET").toUpperCase() === "GET" : READ_ONLY_CALLS[group]?.has(name);
  return reads ? null : `${group}.${name} could change something, and this tool only reads: only an action marked writes may.`;
}

/**
 * Scripts' records.query: the grouped query a screen has, how often included, over a table the script's app uses,
 * through the data gate as the run's person or visitor, in one statement; it only reads. Answers, for one run (its
 * ctx, its script's row and its table finder), the host function: (options) => { groups, capped }.
 * @param {object} dependencies
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.appScripts
 * @param {import("./types.js").Registry} dependencies.registry
 * @param {import("./types.js").DataGate} dependencies.gate
 */
export function createGroupedQuery({ apps, appScripts, registry, gate }) {
  /**
   * The tables an app uses, which its records.query may read: those its live and draft screens name (as its Data tab
   * counts them, apps.tablesUsed), those its scripts' rules and watches are on, and the tables they link to.
   */
  async function tablesOfApp(appId, options) {
    const used = new Set((await apps.tablesUsed({ app: appId }, options)).keys());
    const own = await appScripts.queryAll({ filters: { appId: String(appId) }, fields: ["settings"] }, passedOn(options));
    for (const { settings } of own) for (const id of [settings?.table, settings?.watch?.table]) if (id) used.add(id);
    for (const table of await registry.loadTables(options)) {
      if (!used.has(table.id)) continue;
      for (const field of table.fields) if (field.type === "link" && field.options?.target) used.add(field.options.target);
    }
    return used;
  }

  return (ctx, row, tableFor) => {
    let used = null;
    return async (given) => {
      const options = given && typeof given === "object" && !Array.isArray(given) ? given : {};
      used ??= await tablesOfApp(row.appId, ctx.options);
      const table = await tableFor(options.from);
      if (!used.has(table.id)) throw refused(`records.query reads only the tables this app uses, and ${table.label} isn't one of them.`);
      checkQuery(table, options);
      const id = (key) => table.fields.find((field) => !field.obsolete && field.key === key)?.id ?? null;
      const answer = await gate.every(ctx, table.id, {
        where: whereFor(table, options.where, options.params),
        groupBy: id(options.groupBy),
        date: id(options.every.date),
        amount: options.every.amount ? id(options.every.amount) : null
      });
      if (!titlesAsked(table, options)) return answer;
      // Each group's linked record's title (D-166): one read of the linked table for every group. A private table the
      // person may not read (D-138) gives no titles, as a list's links have none there.
      const link = table.fields.find((field) => !field.obsolete && field.key === options.groupBy && field.type === "link");
      const keys = link ? answer.groups.map((group) => group.key).filter(Boolean).map(String) : [];
      const [linked, target] = keys.length
        ? await Promise.all([
          gate.getMany(ctx, link.options.target, keys),
          gate.tableFor(link.options.target, ctx.options).then((found) => found.table)
        ]).catch((error) => {
          if (error?.statusCode === 403) return [new Map(), null];
          throw error;
        })
        : [new Map(), null];
      const titleOf = (key) => {
        const record = key === null || key === undefined ? null : linked.get(String(key));
        return record && target ? (record[target.titleFieldId] ?? null) : null;
      };
      return { ...answer, groups: answer.groups.map((group) => ({ ...group, title: titleOf(group.key) })) };
    };
  };
}

/**
 * An app's function called by a bot: the app's live source or action script with a `tool`, with input of the tool's
 * declared types, run as a button's script runs (runRow), as the call's person in the call's home (another home's app
 * isn't found; a private table they may not read stays refused, D-138, and in a chat one not everyone who can open it
 * may read, D-112). A tool not marked `writes` only reads: what it calls that could change something is refused
 * (readOnlyRefusal). Answers { app, tool, writes, value }.
 * @param {object} dependencies
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.appScripts
 * @param {(row: object, input: unknown, via: object, reach: object | null, options: object) => Promise<unknown>}
 *   dependencies.runRow scripts.js's run of a script's row
 */
export function createRunTool({ apps, appScripts, runRow }) {
  /**
   * @param {string} appSlug the app's slug or id
   * @param {string} key the script's key
   * @param {unknown} input
   * @param {{ kind: "bot", botId: string }} via
   * @param {object} options the call's
   * @param {{ chatReaders?: Function | null, asks?: Function | null }} [made] the bot's chat's readers, when it calls from
   *   one (tableGuard.js), and its turn's asking, which a change in a connected app goes to (scriptConnected.js)
   */
  return async function runTool(appSlug, key, input, via, options, { chatReaders = null, asks = null } = {}) {
    const app = await apps.find(appSlug, options);
    apps.notAView(app, "have tools");
    const [row] = await appScripts.queryAll({ filters: { appId: app.id, key: String(key), draft: false } }, passedOn(options));
    const tool = row && ["source", "action"].includes(row.kind) ? row.settings?.tool : null;
    if (!tool) {
      throw new GateError(409, row
        ? `“${row.key}” of ${app.name} isn't a tool: only a script its makers marked as one can be called.`
        : `${app.name} has no tool "${key}".`, { code: "apps_tool_missing", params: { app: app.name, tool: String(key) } });
    }
    const problems = toolInputProblems(tool, input);
    if (problems.length) {
      const inputs = Object.entries(tool.input || {}).map(([name, type]) => `${name} (${type})`).join(", ") || "none";
      throw new GateError(400, `The input of “${row.key}” doesn't fit: ${problems.join("; ")}. Its inputs: ${inputs}.`, {
        code: "apps_tool_input",
        params: { tool: row.key }
      });
    }
    const reach = { ...(tool.writes ? {} : { readOnly: true }), ...(chatReaders ? { chatReaders } : {}) };
    const value = await runRow(row, input ?? {}, via, Object.keys(reach).length ? reach : null, options, asks ? { asks } : null);
    return { app: { slug: app.slug, name: app.name }, tool: row.key, writes: Boolean(tool.writes), value };
  };
}
