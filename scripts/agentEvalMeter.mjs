// The meter's recorder for our side of the agent cases (D-48, scripts/agent-evals-ours.mjs), kept in memory: each AI
// call's figures and what its provider reported it cost, 0 when it reported none (D-272: Mercbot keeps no price list),
// handed to the run's figures as each call ends, and what the account's recorder answers a goal's rounds
// (usage.js spentSince) from the same calls.
import { reportedCostNano } from "../packages/account/src/server/cost.js";

/** An id as the usage rows keep it, or null (usage.js idOf). */
const idOf = (value) => (/^[1-9]\d{0,18}$/u.test(String(value ?? "")) ? String(value) : null);

/**
 * @param {{ onCall?: (event: object) => void, now?: () => Date }} [settings] `onCall` hears each call's figures once it
 *   has ended, as `{ ...outcome, kind: "model", costNano }`
 */
export function createEvalRecorder({ onCall = () => {}, now = () => new Date() } = {}) {
  /** Every call the run made: whom it was for, in which chat, when it ended and what it cost. */
  const calls = [];

  /** Opens a call for whom the work in progress is for, and the chat it is in (usage.js open, whoFor and pathOf). */
  async function open(call) {
    return { provider: call.provider, workspaceId: idOf(call.workspaceId), userId: idOf(call.userId), botId: idOf(call.botId), chatId: idOf(call.chatId) };
  }

  /** Counts a call, from how it ended. */
  async function finish(ticket, outcome) {
    const costNano = reportedCostNano(outcome) ?? 0;
    calls.push({ ...ticket, at: now().getTime(), costNano });
    onCall({ ...outcome, kind: "model", costNano });
  }

  /**
   * What a person's work on one bot in a home has cost since a moment, in dollars (a goal's spending), as the account's
   * recorder answers it: with `chatId`, only its work in that chat.
   * @param {{ workspaceId: string, userId: string, botId: string, chatId?: string | null, since: string | Date }} spend
   */
  async function spentSince({ workspaceId, userId, botId, chatId = null, since }) {
    const from = new Date(since).getTime();
    const who = { workspaceId: idOf(workspaceId), userId: idOf(userId), botId: idOf(botId) };
    const chat = idOf(chatId);
    const mine = calls.filter((call) => call.at >= from && call.workspaceId === who.workspaceId && call.userId === who.userId &&
      call.botId === who.botId && (!chat || call.chatId === chat));
    return mine.reduce((sum, call) => sum + call.costNano, 0) / 1e9;
  }

  return Object.freeze({ open, finish, spentSince });
}

/** Model markup that leaked into a reply's words: DeepSeek's DSML, tool-call tags, a budget tag. */
const LEAKED = /｜DSML｜|<parameter|<｜|<invoke|<budget:/u;

/**
 * A case's counts once it has run: its tool calls (in the messages' transcripts), the meter's tokens, dollars and model
 * steps from `usage` (each call's figures as the recorder handed them), the percentage of input read from the cache, and
 * whether `reply` leaked the model's own markup.
 * @param {Array<{ body?: { transcript?: Array<{ content?: unknown }> } }>} messages
 * @param {Array<{ kind?: string, cacheHit?: number, cacheMiss?: number, output?: number, costNano: number }>} usage
 * @param {string} reply
 */
export function runCounts(messages, usage, reply) {
  const toolCalls = messages.flatMap((message) => message.body?.transcript || [])
    .flatMap((message) => (Array.isArray(message.content) ? message.content.filter((part) => part.type === "tool-call") : [])).length;
  const sum = (of) => usage.reduce((total, event) => total + of(event), 0);
  const input = sum((event) => (event.cacheHit || 0) + (event.cacheMiss || 0));
  return {
    toolCalls,
    tokens: sum((event) => (event.cacheHit || 0) + (event.cacheMiss || 0) + (event.output || 0)),
    cost: Number((sum((event) => event.costNano) / 1e9).toFixed(4)),
    leaked: LEAKED.test(reply),
    steps: usage.filter((event) => event.kind === "model").length,
    cached: Math.round(100 * sum((event) => event.cacheHit || 0) / Math.max(1, input))
  };
}
