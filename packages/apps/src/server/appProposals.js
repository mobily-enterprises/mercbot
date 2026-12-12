import { readFileSync } from "node:fs";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { problemInWords, templateProblems } from "./appCatalogue.js";
import { GateError } from "./validate.js";

/** The Mercbot release a proposal comes from: the app's own package.json version, read once. */
const MERCBOT_VERSION = String(JSON.parse(readFileSync(new URL("../../../../package.json", import.meta.url), "utf8")).version);

/** What a proposal says the app does or what changed: at least a sentence, at most this many characters. */
const DESCRIPTION_LEAST = 20;
const DESCRIPTION_MOST = 4000;

/**
 * Proposing an app to BotApps (D-300): an owner or admin sends one of the home's apps, new or an improved ready-made
 * one, with what it does or what changed, to the copy's `mercbot.app-proposals`, which files it where Mercbot's
 * ready-made apps are kept. Only its design goes (appAsTemplate), checked first as the repository's commit checks it
 * (templateProblems); the home's Activity says it was proposed, with the link.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.auditEvents the home's Activity
 * @param {{ find: (slug: string, options: object) => Promise<{ id: string }> }} dependencies.apps the apps store
 * @param {(options: object, slug: string) => Promise<{ template: any, kind: "new" | "improvement", improves: string | null }>}
 *   dependencies.appAsTemplate the app's design as a ready-made app's file
 * @param {{ checkScript: Function, runTests: Function }} dependencies.scriptChecks scripts' checks and tests, as saving runs them
 * @param {(slug: string) => boolean} dependencies.knowsBot whether a bot is in the library (D-296)
 * @param {import("./types.js").AppProposals | null} dependencies.proposals the copy's, or none
 * @param {string} [dependencies.version] the Mercbot release
 */
export function createAppProposals({ auditEvents, apps, appAsTemplate, scriptChecks, knowsBot, proposals, version = MERCBOT_VERSION }) {
  /** Owners and admins only, decided before anything is read. */
  function mustManage(ctx) {
    if (!ctx.canManage) {
      throw new GateError(403, "Only the home's owners and admins can propose an app to BotApps.", { code: "apps_propose_forbidden" });
    }
  }

  /** The app at `slug`; a view (D-55), the home's live figures rather than an app, is refused (409). */
  async function proposable(ctx, slug) {
    const app = await apps.find(slug, ctx.options);
    if (app.kind === "view") throw new GateError(409, "A view can't be proposed.", { code: "apps_view_refused", params: { what: "be proposed" } });
    return app;
  }

  /** What's wrong with a ready-made app's file as the BotApps repository's commit checks it, by where each problem is. */
  const problemsOf = (template) => templateProblems(template, scriptChecks, { libraryBots: knowsBot });

  /**
   * What's wrong with any ready-made app's file, checked as a home's proposal is (a proposal from another copy at a
   * copy's own proposals address, D-300): each problem in words, none when it passes.
   */
  async function check(template) {
    return (await problemsOf(template)).map(problemInWords);
  }

  /** What proposing `slug` would send, sending nothing: `{ template, kind, improves }`; a view is refused (409). */
  async function preview(ctx, slug) {
    mustManage(ctx);
    await proposable(ctx, slug);
    return appAsTemplate(ctx.options, slug);
  }

  /**
   * Sends `slug` with `description`, as the owner or admin behind `ctx` (its `homeName` and `email` the request's), and
   * answers `{ url, number }`, or `{ logged: true }` when the copy only logged it: refused 403 for anyone else, 400 for a
   * description shorter than a sentence or too long,
   * 501 when this copy has no way to send, 409 for a view or an app not published, 422 with the problems the repository's check
   * finds (nothing sent), and 502 in the provider's words when it couldn't file it (nothing recorded).
   */
  async function propose(ctx, slug, description) {
    mustManage(ctx);
    const said = typeof description === "string" ? description.trim() : "";
    if (said.length < DESCRIPTION_LEAST || said.length > DESCRIPTION_MOST) {
      const message = said.length > DESCRIPTION_MOST
        ? `Say what the app does or what you changed in at most ${DESCRIPTION_MOST} characters.`
        : "Say what the app does or what you changed, in at least a sentence.";
      throw new GateError(400, message, { code: "apps_propose_description", params: { least: DESCRIPTION_LEAST, most: DESCRIPTION_MOST } });
    }
    if (!proposals) throw new GateError(501, "This copy of Mercbot can't send proposals.", { code: "apps_propose_unavailable" });
    const app = await proposable(ctx, slug);
    const { template, kind, improves } = await appAsTemplate(ctx.options, slug);
    const problems = await problemsOf(template);
    if (problems.length) {
      throw new GateError(422, `This app can't be proposed yet: ${problemInWords(problems[0]).replace(/\.$/u, "")}.`, { code: "apps_propose_problems", params: { problems } });
    }
    const proposal = { kind, key: template.key, improves, name: template.name, description: said, template };
    const context = {
      homeId: String(ctx.workspaceId),
      homeName: String(ctx.homeName || ""),
      by: { id: String(ctx.actor.id), name: ctx.actor.name, email: String(ctx.email || "") },
      mercbotVersion: version
    };
    let filed;
    try {
      filed = await proposals.propose(proposal, context);
    } catch (error) {
      const words = String(error?.message || "").trim() || "BotApps couldn't take the proposal just now. Try again later.";
      throw new GateError(502, words, { code: "apps_propose_failed" });
    }
    // Outside production Mercbot's own sender only logs it (proposalSender.js): no link exists, so nothing is recorded.
    if (filed?.logged === true) return { logged: true };
    const url = String(filed?.url || "");
    const number = Number(filed?.number);
    if (!/^https:\/\//u.test(url) || !Number.isInteger(number)) {
      throw new GateError(502, "BotApps didn't say where the proposal is. Try again later.", { code: "apps_propose_failed" });
    }
    const entry = { actor: ctx.actor, via: { kind: "app", appId: String(app.id) }, action: "app", changes: { proposed: { url, number, kind } } };
    await auditEvents.create(entry, { ...passedOn(ctx.options), returning: "none" });
    return { url, number };
  }

  /**
   * What an app's details show of proposing it: whether this person may (`canPropose`: the copy sends proposals and they
   * are an owner or admin), and its latest proposal, `{ url, at }` or null, one read on the index of the proposals
   * (ix_audit_events_proposed), made only for one who may.
   */
  async function stateOf(app, ctx) {
    if (!proposals || !ctx.canManage || app.kind === "view") return { canPropose: false, proposal: null };
    const query = { filters: { viaApp: String(app.id), proposed: true }, sort: ["-id"], page: { size: 1 } };
    const [latest] = (await auditEvents.query(query, passedOn(ctx.options))).records;
    return { canPropose: true, proposal: latest ? { url: latest.changes.proposed.url, at: latest.at } : null };
  }

  return Object.freeze({
    check,
    preview,
    propose,
    stateOf
  });
}
