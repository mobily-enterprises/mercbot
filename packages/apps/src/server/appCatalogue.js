import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { checkApp } from "../shared/check.js";
import { scriptWrites } from "../shared/listParts.js";
import { CATALOG, needsOf } from "./tableCatalog.js";
import { upgradesProblems } from "./dataUpgrades.js";
import { sampleDayProblems } from "./sampleDays.js";
import { createScriptChecks } from "./scriptChecks.js";
import { createScriptPool } from "./scriptPool.js";
import { BUNDLED_TEMPLATES, useTemplates } from "./templates.js";

// BotApps from their own repository (D-216, the owner, 2 Dec 2026: "Move botapps to an external repository, where
// updating the botapps doesn't mean redeployment … A separate repository, checked"). A copy whose configuration names
// a repository (`appsCatalogue: { repository: "https://github.com/<owner>/<repo>", ref }`) reads its `templates/*.json`
// at the ref's newest commit, checks every app as the bundled ones are checked (the save check on its own tables, its
// upgrades, each script's shape and tests), and only when all pass makes that exact commit the live catalogue, which
// every server takes in place of the bundled apps without a redeploy. A failing or unreachable repository keeps the
// last good catalogue and records why. Homes take a new version of an app through Has updates, as before (D-162).

/** The most apps a catalogue holds, and the most one app's file may be. */
const MOST_APPS = 200;
const MOST_FILE_BYTES = 512 * 1024;
const REPOSITORY = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/u;
const KEY = /^[a-z][a-z0-9_]{1,39}$/u;

/** A problem of a commit's own (too many apps, one too large, one not JSON): refused, never taken for unreachable. */
class CommitProblem extends Error {}

/** The repository a configuration names, as its owner and name; null for none, and an error for one not on GitHub. */
export function repositoryOf(config) {
  const given = String(config?.appsCatalogue?.repository || "").trim().replace(/\.git$/u, "").replace(/\/+$/u, "");
  if (!given) return null;
  const [, owner, name] = REPOSITORY.exec(given) || [];
  if (!owner) throw new Error(`appsCatalogue.repository is a GitHub repository's address, such as https://github.com/<owner>/<repo>: "${given}" isn't.`);
  return { owner, name, address: `https://github.com/${owner}/${name}`, ref: String(config.appsCatalogue.ref || "main") };
}

/**
 * Lets only whoever runs this copy (`mercbot.copy-runners`, D-84) see or refresh its catalogue: anyone else, or every
 * caller on a copy that names no runners, is refused.
 * @param {{ runsThisCopy: (userId: string, options: object) => Promise<boolean> } | null} copyRunners
 * @param {{ actor: { id: string }, options: object }} ctx
 */
export async function asCopyRunner(copyRunners, ctx) {
  if (!copyRunners || !(await copyRunners.runsThisCopy(String(ctx.actor.id), ctx.options))) {
    throw new AppError(403, "Only whoever runs this copy can see or refresh its ready-made apps.", { code: "apps_catalogue_runners_only" });
  }
}

/** The tables an app is checked on: the shared ones it uses with those they need, its own, as installing makes them. */
export function templateTables(template) {
  const shared = new Set();
  const add = (key) => {
    if (shared.has(key) || !CATALOG.has(key)) return;
    shared.add(key);
    needsOf(CATALOG.get(key)).forEach(add);
  };
  (template.uses || []).forEach(add);
  const sharedTables = [...shared].map((key) => CATALOG.get(key)).map((entry) => {
    const extra = template.tables.find((table) => table.key === entry.key);
    if (!extra) return entry;
    const added = extra.fields.filter((field) => !entry.fields.some((known) => known.key === field.key));
    return { ...entry, fields: [...entry.fields, ...added] };
  });
  const whose = { key: "whose", type: "person", options: { owner: true } };
  const ownTables = template.tables.filter((table) => !shared.has(table.key));
  const own = [...sharedTables, ...ownTables.map((table) => (table.personal ? { ...table, fields: [...table.fields, whose] } : table))];
  return own.map((table) => ({
    id: `t_${table.key}`,
    key: table.key,
    label: table.label || table.key,
    obsolete: false,
    fields: table.fields.map((field) => ({
      id: `f_${table.key}_${field.key}`,
      key: field.key,
      label: field.label || field.key,
      type: field.type,
      options: {
        required: field.required,
        choices: field.choices,
        target: field.target && `t_${field.target}`,
        ...(field.unique ? { unique: true } : {}),
        ...(field.rollup ? { rollup: field.rollup } : {}),
        ...(field.options?.owner ? { owner: true } : {})
      },
      obsolete: false
    }))
  }));
}

/**
 * What's wrong with a set of apps, each problem naming its app: none when every one is whole, passes the save check on
 * its own tables, has sound upgrades, a sample with dates names its sampleDay, and every script is well formed and passes
 * its own tests.
 * @param {ReadonlyArray<any>} templates
 * @param {{ checkScript: Function, runTests: Function }} scriptChecks
 */
export async function catalogueProblems(templates, { checkScript, runTests }) {
  const problems = [];
  const keys = new Set();
  if (!templates.length) problems.push("the repository has no apps in templates/");
  for (const template of templates) {
    const named = KEY.test(String(template?.key || "")) ? template.key : "an app";
    if (!KEY.test(String(template?.key || "")) || !String(template.name || "").trim() || !template.definition || !Array.isArray(template.tables)) {
      problems.push(`${named}: an app has a key (a–z, 0–9 and _), a name, a definition and its tables`);
      continue;
    }
    if (keys.has(template.key)) problems.push(`${template.key}: two apps have this key`);
    keys.add(template.key);
    problems.push(...upgradesProblems(template).map((problem) => `${template.key}: ${problem}`));
    const tables = templateTables(template);
    // A sample with dates names the day it was written for, which installing moves them on from.
    problems.push(...sampleDayProblems(template, tables));
    const scripts = (template.scripts || []).map((script) => ({
      key: script.key,
      kind: script.kind,
      params: script.settings?.params || [],
      writes: scriptWrites(script.code)
    }));
    problems.push(...checkApp(template.definition, tables, { scripts }).map((problem) => `${template.key}: ${problem.path}: ${problem.message}`));
    for (const script of template.scripts || []) {
      const { errors } = checkScript(script, tables);
      if (errors.length) {
        problems.push(...errors.map((error) => `${template.key}: script ${script.key}: ${error.path}: ${error.message}`));
        continue;
      }
      const failed = (await runTests(script, tables)).filter((result) => !result.passed);
      problems.push(...failed.map((result) => `${template.key}: script ${script.key}'s test "${result.name}" failed`));
    }
  }
  return problems;
}

/** Scripts' checks and tests on a pool of their own, made only when a catalogue is first checked. */
function scriptChecksWhenNeeded() {
  let pool = null;
  let checks = null;
  let quickjs = null;
  const made = () => (checks ??= createScriptChecks({
    pool: (pool = createScriptPool({ warm: 0, size: 1 })),
    ready: async () => (quickjs ||= await newQuickJSWASMModuleFromVariant(variant))
  }));
  return {
    checkScript: (...args) => made().checkScript(...args),
    runTests: (...args) => made().runTests(...args),
    close: () => pool?.close()
  };
}

/**
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources appCatalogues
 * @param {(why: string) => any} dependencies.systemContext
 * @param {Record<string, any>} dependencies.config the app's configuration
 * @param {{ checkScript: Function, runTests: Function }} dependencies.scriptChecks
 * @param {typeof fetch} [dependencies.fetch] GitHub's reads; a test's stand-in
 */
export function createAppCatalogue({
  resources,
  systemContext,
  config,
  env = {},
  scriptChecks = scriptChecksWhenNeeded(),
  fetch = globalThis.fetch
}) {
  const { appCatalogues, appCatalogueClaims } = resources;
  // A test copy (APP_ENV test) never reads a repository: its tests never reach GitHub, and the bundled apps are its own.
  const named = () => (env.APP_ENV === "test" ? null : repositoryOf(config));
  const options = () => ({ context: systemContext("keep the ready-made apps' catalogue") });
  let followed = null;

  async function read(url, as = "json") {
    const headers = { accept: as === "json" ? "application/vnd.github+json" : "*/*", "user-agent": "mercbot" };
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}`);
    return as === "json" ? response.json() : response.text();
  }

  /** The apps of one commit, read from its templates/ folder. */
  async function appsAt(repository, commit) {
    const tree = await read(`https://api.github.com/repos/${repository.owner}/${repository.name}/git/trees/${commit}?recursive=1`);
    const files = (tree.tree || []).filter((entry) => entry.type === "blob" && /^templates\/[a-z0-9_]+\.json$/u.test(entry.path));
    if (files.length > MOST_APPS) throw new CommitProblem(`the repository holds ${files.length} apps, more than ${MOST_APPS}`);
    const large = files.find((entry) => Number(entry.size) > MOST_FILE_BYTES);
    if (large) throw new CommitProblem(`${large.path} is larger than ${MOST_FILE_BYTES / 1024} KB`);
    return Promise.all(files.map(async (entry) => {
      const text = await read(`https://raw.githubusercontent.com/${repository.owner}/${repository.name}/${commit}/${entry.path}`, "text");
      try {
        return JSON.parse(text);
      } catch {
        throw new CommitProblem(`${entry.path} isn't JSON`);
      }
    }));
  }

  const liveRow = async () => (await appCatalogues.queryAll({ filters: { state: "live" }, take: 1 }, options()))[0] ?? null;

  /**
   * Reads the repository's newest commit at its ref and, when it is new, checks its apps and makes it live when they all
   * pass. Answers what happened: `{ state: "bundled" | "same" | "live" | "refused" | "unreachable", commit?, problems? }`.
   */
  async function refresh() {
    const repository = named();
    if (!repository) return { state: "bundled" };
    const live = await liveRow();
    let commit = "";
    let templates = [];
    let problems = [];
    try {
      commit = String((await read(`https://api.github.com/repos/${repository.owner}/${repository.name}/commits/${encodeURIComponent(repository.ref)}`)).sha || "");
      if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error("GitHub gave no commit for the ref");
      if (live && live.repository === repository.address && live.commitSha === commit) return { state: "same", commit };
      const [tried] = await appCatalogues.queryAll({ filters: { repository: repository.address, commitSha: commit }, take: 1 }, options());
      if (tried?.state === "refused") return { state: "refused", commit, problems: tried.problems };
      templates = await appsAt(repository, commit);
    } catch (error) {
      if (!(error instanceof CommitProblem)) return { state: "unreachable", commit, problems: [String(error.message || error)] };
      problems = [error.message];
    }
    if (!problems.length) problems = await catalogueProblems(templates, scriptChecks);
    if (problems.length) {
      await appCatalogues.create({ repository: repository.address, commitSha: commit, templates: [], state: "refused", problems: problems.slice(0, 50) }, { ...options(), returning: "none" });
      return { state: "refused", commit, problems };
    }
    try {
      await appCatalogues.withTransaction(options(), async (txOptions) => {
        if (live) await appCatalogues.patch(live.id, { state: "old" }, { ...txOptions, returning: "none" });
        await appCatalogues.create({ repository: repository.address, commitSha: commit, templates, state: "live", problems: [] }, { ...txOptions, returning: "none" });
      });
    } catch (error) {
      // Every web server refreshes (D-15): another that checked the same commit at once made it live first.
      const now = await liveRow();
      if (!(now && now.repository === repository.address && now.commitSha === commit)) throw error;
    }
    await follow();
    return { state: "live", commit };
  }

  /** Takes in the live catalogue when it changed since this server last looked, else the bundled apps without one. */
  async function follow() {
    if (!named()) return;
    const live = await liveRow();
    const id = live ? String(live.id) : "";
    if (id === followed) return;
    useTemplates(live ? live.templates : null);
    followed = id;
  }

  /** Whether this server claimed the next refresh: the claim's row was due, taken without waiting, and moved on. */
  async function claimRefresh(at) {
    return appCatalogueClaims.withTransaction(options(), async (txOptions) => {
      const [row] = await appCatalogueClaims.claim({ filters: { due: true }, take: 1 }, txOptions);
      if (!row) return false;
      await appCatalogueClaims.patch(row.id, { dueAt: new Date(at + 10 * 60_000).toISOString() }, { ...txOptions, returning: "none" });
      return true;
    });
  }

  // The loop's turn: the live catalogue taken in at most once a minute, the repository read at most every 10 minutes.
  // A refresh checks every app, which takes a while: it runs beside the loop, never holding up the watches and jobs,
  // one at a time, and says what came of it to `onRefresh`.
  let lastFollow = 0;
  let lastRefresh = 0;
  let refreshing = null;
  async function tick(at = Date.now(), onRefresh = () => {}) {
    if (!named()) return;
    if (at - lastRefresh >= 60_000 && !refreshing) {
      lastRefresh = at;
      // One server reads the repository each 10 minutes (D-15): whichever claims the refresh once it is due.
      if (await claimRefresh(at)) {
        lastFollow = at;
        refreshing = refresh().then(onRefresh, onRefresh).finally(() => {
          refreshing = null;
        });
        return;
      }
    }
    if (at - lastFollow >= 60_000) {
      lastFollow = at;
      await follow();
    }
  }

  /** Stops the pool its checks ran on, as the server closes. */
  function close() {
    scriptChecks.close();
  }

  /** What the catalogue is now, for the copy's runners. */
  async function status() {
    const repository = named();
    const live = repository ? await liveRow() : null;
    return {
      repository: repository?.address ?? null,
      commit: live?.commitSha ?? null,
      apps: live ? live.templates.length : BUNDLED_TEMPLATES.length,
      bundled: !live
    };
  }

  return Object.freeze({
    refresh,
    follow,
    tick,
    status,
    close
  });
}
