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
