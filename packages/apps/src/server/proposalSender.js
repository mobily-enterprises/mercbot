import { logSideEffect } from "@jskit-ai/kernel/server/runtime/appEnvironment";
import { appEnvironment } from "@jskit-ai/kernel/shared/support/appEnvironment";

/** Where every copy sends its proposals unless its configuration says otherwise (D-300): the BotApps proposals service at mercbot.ai. */
export const PROPOSALS_ADDRESS = "https://mercbot.ai/api/app-proposals";

/** How long the address has to take a proposal, the whole call. */
const TIMEOUT_MS = 20000;

/**
 * Mercbot's own way of proposing an app to BotApps (D-300), every copy's out of the box, its command-line one included:
 * the proposal posted to one proposals address, mercbot.ai's by default, which files it with its own key. Only
 * production sends (APP_ENV, through JSKIT's appEnvironment, asked at each proposal): development, staging and test log
 * it and answer `{ url: null, number: null, logged: true }`. The proposer's email never leaves a copy this way.
 * A refusal throws an Error in words the person reads; appProposals.js answers it 502 `apps_propose_failed`.
 * @param {object} dependencies
 * @param {string} dependencies.address the proposals address
 * @param {Record<string, unknown>} dependencies.env the runtime's: APP_ENV
 * @param {typeof globalThis.fetch} dependencies.fetch
 * @param {{ info: Function }} dependencies.log the server's log
 * @returns {import("./types.js").AppProposals}
 */
export function createProposalSender({ address, env, fetch, log }) {
  async function propose(proposal, context) {
    const environment = appEnvironment(env);
    if (environment !== "production") {
      const { key, kind, name, description } = proposal;
      logSideEffect(log, environment, { kind: "app-proposal", summary: `the proposal of the app ${key} to BotApps`, details: { key, proposalKind: kind, name, description } });
      return { url: null, number: null, logged: true };
    }
    const { email, ...by } = context.by;
    let response;
    try {
      response = await fetch(address, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ proposal, context: { ...context, by } }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
    } catch {
      throw new Error("BotApps couldn't be reached. Try again later.");
    }
    const answer = await response.json().catch(() => null);
    if (!response.ok) {
      const said = typeof answer?.error === "string" ? answer.error.trim() : "";
      throw new Error(said || `BotApps couldn't take the proposal (HTTP ${response.status}).`);
    }
    const url = typeof answer?.url === "string" ? answer.url : "";
    if (!/^https:\/\//u.test(url) || !Number.isInteger(answer?.number)) throw new Error("BotApps didn't answer as expected.");
    return { url, number: answer.number };
  }

  return Object.freeze({ propose });
}

/**
 * The copy's way of proposing (D-300): its own `mercbot.app-proposals` when it provides one (which files with its own
 * key), else Mercbot's sender to the configured address (`appProposals.address`, the BotApps proposals service at
 * mercbot.ai when unset); an address of null turns proposing off.
 * @param {object} options
 * @param {import("./types.js").AppProposals | null} options.provided the copy's own, or none
 * @param {Record<string, any>} options.config the app's configuration
 * @param {Record<string, unknown>} options.env the runtime's: APP_ENV
 * @param {typeof globalThis.fetch} options.fetch
 * @param {{ info: Function }} options.log
 * @returns {import("./types.js").AppProposals | null}
 */
export function proposalProvider({ provided, config, env, fetch, log }) {
  if (provided) return provided;
  const configured = config?.appProposals?.address;
  if (configured === null) return null;
  return createProposalSender({ address: configured === undefined ? PROPOSALS_ADDRESS : String(configured), env, fetch, log });
}
