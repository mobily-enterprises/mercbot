import { computed, ref } from "vue";
import { setupSkillOf } from "@local/bots/shared/templateBody";
import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";

/** A template the model's answer couldn't make (422), or that failed on the server's side twice: not the person's to fix. */
const UNFINISHED = "This bot's template couldn't be finished.";

/** A template write that may answer the second time: the model's answer couldn't be used (422), or the server failed. */
const worthAgain = (error) => error?.status === 422 || error?.status >= 500;

/** A copy of `set` with `key` taken out if it was in, else put in. */
export function toggled(set, key) {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

/**
 * What a new bot needs to know, as the review shows it (D-203): its Getting started skill's first three facts ("- Who's
 * eating: …", "- Allergies. Must know before acting: …"), each up to its first colon or full stop; a template written
 * before then, its setup interview's first three numbered steps, each its first clause, without "Ask".
 * @param {{ skills?: Array<{ name: string, instructions: string }> } | null} draft
 */
export function firstNeeds(draft) {
  const lines = (draft?.skills?.length ? setupSkillOf(draft)?.instructions || "" : "").split("\n");
  const facts = lines.map((line) => /^\s*-\s+([^:.]+?)\s*[:.]/u.exec(line)?.[1]).filter(Boolean);
  if (facts.length) return facts.slice(0, 3);
  const steps = lines.map((line) => /^\s*\d+\.\s+(.+)$/u.exec(line)?.[1]).filter(Boolean);
  return steps.slice(0, 3).map((step) => {
    const asked = step.replace(/^Ask\s+(?:them\s+|the person\s+)?(?:about\s+)?/iu, "").split(/[.;:?(]/u)[0].trim();
    return asked.charAt(0).toUpperCase() + asked.slice(1);
  });
}

/**
 * Add bots' suggestions (D-109) on the page: what the person described, the plan the server answered (library bots,
 * the home's templates and new ones, each with why, or a question to answer first), and each new bot's template, written
 * one call each, all at once, as soon as the plan shows, so the plan never waits on them, and written again once by
 * itself when it failed. Every bot is ticked but those already in the home; a new bot whose template still couldn't be
 * written says so, to try again or leave out. "Change" plans again from the plan before and what to change, keeping the
 * templates already written for the new bots it keeps with the same name and job; one renamed or given another job is
 * written again. Add N bots waits while a ticked bot's template is being written, and counts and adds only the ticked
 * bots that are ready (`addable`). Nothing is kept on the server until Add.
 */
export function useBotPlan() {
  const describe = ref("");
  const plan = ref(null);
  const asking = ref(false);
  const failure = ref("");
  // Each new bot's template, by its key: { state: "writing" | "ready" | "failed", draft?, message? }, a written one with the
  // name and job it was written for ({ name, description }).
  const drafts = ref({});
  const unticked = ref(new Set());

  const question = computed(() => plan.value?.question || "");
  const bots = computed(() => plan.value?.bots || []);
  const adding = computed(() => bots.value.filter((bot) => !bot.inHome && !unticked.value.has(bot.key)));
  // The ticked bots Add adds: a new one once its template is written.
  const addable = computed(() => adding.value.filter((bot) => !bot.new || drafts.value[bot.key]?.state === "ready"));
  const writing = computed(() => adding.value.some((bot) => bot.new && !["ready", "failed"].includes(drafts.value[bot.key]?.state)));
  const ready = computed(() => addable.value.length > 0 && !writing.value);

  /** The others suggested with a bot, whose jobs its template leaves out. */
  const othersOf = (bot) => bots.value.filter((other) => other.key !== bot.key).map((other) => ({ name: other.name, description: other.description }));

  /**
   * One new bot's template, written for it, and written again once by itself when that failed (worthAgain); dropped
   * when the plan changed meanwhile. One that still failed says so: an answer the model couldn't make a template of in
   * Mercbot's words, as different words from the person wouldn't help it, and any other failure by the shared rule
   * (the server's refusal as it said it, or what didn't happen and why).
   */
  async function write(key) {
    const shown = plan.value;
    const bot = bots.value.find((entry) => entry.key === key);
    if (!bot?.new) return;
    drafts.value = { ...drafts.value, [key]: { state: "writing" } };
    const body = {
      purpose: "plan-bot",
      describe: describe.value,
      bot: { name: bot.name, tag: bot.tag, description: bot.description },
      team: othersOf(bot)
    };
    try {
      const { draft } = await botsApi.draftTemplate(body).catch((error) => {
        if (!worthAgain(error) || plan.value !== shown) throw error;
        return botsApi.draftTemplate(body);
      });
      if (plan.value === shown) drafts.value = { ...drafts.value, [key]: { state: "ready", draft, name: bot.name, description: bot.description } };
    } catch (error) {
      const message = error?.status === 422 ? UNFINISHED : saidByServer(error, worthAgain(error) ? UNFINISHED : "It couldn't be written just now.");
      if (plan.value === shown) drafts.value = { ...drafts.value, [key]: { state: "failed", message } };
    }
  }

  /**
   * A plan for `words`, or with `change`, the plan before changed as asked. Answers the plan, or null when it failed
   * (`failure` says why).
   * @param {string} words
   * @param {string} [change]
   */
  async function suggest(words, change = "") {
    asking.value = true;
    failure.value = "";
    try {
      const { plan: next } = await botsApi.suggestBots(change ? { describe: describe.value, plan: plan.value, change } : { describe: words });
      if (!change) describe.value = words;
      // A template is kept for the same bot only: one renamed or given another job, on the same tag, is written again.
      const same = (key, entry) => (bot) => bot.key === key && bot.name === entry.name && bot.description === entry.description;
      const kept = Object.fromEntries(Object.entries(drafts.value).filter(([key, entry]) => entry.state === "ready" && next.bots.some(same(key, entry))));
      plan.value = next;
      drafts.value = kept;
      unticked.value = new Set(next.bots.filter((bot) => bot.inHome).map((bot) => bot.key));
      for (const bot of next.bots) if (bot.new && !kept[bot.key]) write(bot.key);
      return next;
    } catch (error) {
      failure.value = saidByServer(error, "Mercbot couldn't suggest bots just now. Try again.");
      return null;
    } finally {
      asking.value = false;
    }
  }

  /** Ticks a bot, or unticks it: Remove, for a new bot that couldn't be written. */
  function tick(key) {
    unticked.value = toggled(unticked.value, key);
  }

  /** A new bot's template as the person edited it, used in place of the one written. */
  function useDraft(key, draft) {
    drafts.value = { ...drafts.value, [key]: { ...drafts.value[key], state: "ready", draft } };
  }

  /** What Add N bots sends: each bot ticked and ready, a new one with its template. */
  const batch = computed(() => ({
    bots: addable.value.map((bot) => {
      if (bot.library) return { library: bot.library };
      const look = { name: bot.name, shape: bot.shape, color: bot.color };
      return bot.home ? { home: bot.home, ...look } : { draft: drafts.value[bot.key].draft, ...look };
    })
  }));

  /** Everything forgotten, for a new start. */
  function reset() {
    describe.value = "";
    plan.value = null;
    failure.value = "";
    drafts.value = {};
    unticked.value = new Set();
  }

  return { describe, plan, question, bots, asking, failure, drafts, unticked, adding, addable, writing, ready, batch, suggest, write, tick, useDraft, reset };
}
