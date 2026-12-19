import { computed, nextTick, ref, toValue, watch } from "vue";
import { working } from "./appsCatalogue.js";
import { botsApi } from "./botsApi.js";
import { botFace } from "./chatView.js";
import { pluginsApi } from "./pluginsApi.js";

/**
 * The bots a chat's @ offers: its bots, as the avatars draw them, but never an archived one (D-108).
 * @param {import("../../types.js").Chat | null} chat
 */
export const mentionBotsOf = (chat) => (chat?.bots || []).filter((bot) => !bot.archived).map(botFace);

/**
 * The people a chat's @ offers (D-114): its people but the person writing, as { id, name }.
 * @param {import("../../types.js").Chat | null} chat
 * @param {string} me
 */
export const mentionPeopleOf = (chat, me) => (chat?.people || [])
  .filter((person) => String(person.userId) !== String(me))
  .map((person) => ({ id: String(person.userId), name: person.name }));

/**
 * The chat's one bot that answers, if it has exactly one: an archived bot doesn't answer, so neither "/" nor @ offers it.
 * @param {import("../../types.js").Chat | null} chat
 */
export function soleBotOf(chat) {
  const answering = (chat?.bots || []).filter((bot) => !bot.archived);
  return answering.length === 1 ? answering[0] : null;
}

// The kinds of token sent as a marker naming them (<@bot:ID>, mentions.js); any other is everyone.
const MARKED = new Set(["bot", "person", "app", "skill"]);
// How long typing in the "/" picker pauses before the server is asked for the skills it finds.
const SKILLS_PAUSE = 150;

/**
 * Mentions: @ opens a menu of the person's apps in every chat, and in a chat of several (more than one bot or more than
 * one person) of everyone, the chat's other people (D-114) and its bots too: a direct chat's one bot answers anyway, so
 * it isn't offered. A chosen one stays in the text as "@Name" and acts as one unit:
 * Backspace or Delete takes the whole token, and the caret can't stop inside it. A layer behind the masked text draws
 * tokens in the bot's colour with its avatar over the "@", a person's with a person's glyph on a light tint, each glyph
 * as wide as the field's (MercbotChatPanel.css). Sending turns them into markers.
 * `draft` is the composer's text, `several` whether the chat has several (messageAuthors.js hasSeveral), `mentionBots`
 * the bots @ offers (mentionBotsOf), `mentionPeople` the people (mentionPeopleOf), `chatId` the open chat, whose change
 * clears the tokens and the skills "/" offers there (the server's, by chat).
 * @param {object} options
 * @param {import("vue").Ref<HTMLTextAreaElement | null>} options.input The composer's field.
 */
export function useComposerTokens({ draft, input, several, mentionBots, mentionPeople = ref([]), chatId }) {
  const tokens = ref([]);
  const apps = ref(null);
  const mention = ref(null);
  const skillList = ref(null);
  const slash = ref(null);
  // The "/" picker's pause after typing, and the chat and text its skills were last asked for (askSkills).
  let skillTimer = null;
  let skillsAskedFor = null;

  watch(chatId, () => {
    tokens.value = [];
    mention.value = null;
    skillList.value = null;
    skillsAskedFor = null;
    clearTimeout(skillTimer);
  });
  const tokenText = (token) => `${token.prefix || "@"}${token.label}`;
  watch(draft, (text) => {
    tokens.value = tokens.value.filter((token) => text.includes(tokenText(token)));
  });

  // Skills: "/" at the start of the composer of a chat with exactly one bot opens a picker of up to five skills (short
  // queries match anywhere, longer ones the start of the name), for that bot. The chosen one becomes a token in the
  // bot's colour, sent as <@skill:ID>. They're the open chat's: the person's own come only in a Private chat whose one
  // person they are. The server finds them by what's typed: asked at once as "/" opens, then a moment after typing
  // stops; until it answers, its last answer narrowed by the same rule shows. An answer for a chat or text no longer
  // there is dropped.
  async function askSkills(query) {
    const forChat = toValue(chatId) || null;
    skillsAskedFor = `${forChat}\n${query}`;
    const asked = skillsAskedFor;
    const skills = await botsApi.skills(forChat, query).then((answer) => answer.skills, () => []);
    if (skillsAskedFor === asked) skillList.value = skills;
  }
  function loadSkills() {
    const query = slash.value.query.trim();
    if (skillsAskedFor === `${toValue(chatId) || null}\n${query}`) return;
    clearTimeout(skillTimer);
    if (!skillList.value) {
      skillList.value = [];
      askSkills(query);
    } else {
      skillTimer = setTimeout(() => askSkills(query), SKILLS_PAUSE);
    }
  }
  const skillRows = computed(() => {
    if (!slash.value) return [];
    const query = slash.value.query.trim().toLowerCase();
    const matches = (skill) => !query || (query.length <= 2
      ? `${skill.name} ${skill.description}`.toLowerCase().includes(query)
      : skill.name.toLowerCase().startsWith(query));
    return (skillList.value || []).filter(matches).slice(0, 5);
  });

  function updateSlash() {
    const field = input.value;
    const before = field ? draft.value.slice(0, field.selectionStart) : "";
    const found = /^\/([^\n/]{0,40})$/u.exec(before);
    if (mentionBots.value.length !== 1 || !found || tokens.value.some((token) => token.kind === "skill")) {
      slash.value = null;
      return;
    }
    slash.value = { query: found[1], active: slash.value?.query === found[1] ? slash.value.active : 0 };
    loadSkills();
  }

  function insertSkill(row) {
    const field = input.value;
    const text = `/${row.name} `;
    draft.value = `${text}${draft.value.slice(field.selectionStart)}`;
    tokens.value = [...tokens.value, { key: `skill-${row.id}`, kind: "skill", id: row.id, label: row.name, prefix: "/" }];
    slash.value = null;
    nextTick(() => {
      field.focus();
      field.setSelectionRange(text.length, text.length);
    });
  }

  const mentionRows = computed(() => {
    if (!mention.value) return [];
    const query = mention.value.query.toLowerCase();
    const rows = [
      ...(several.value ? [{ key: "everyone", kind: "everyone", label: "everyone", type: "everyone" }] : []),
      ...mentionPeople.value.map((person) => ({ key: `person-${person.id}`, kind: "person", id: person.id, label: person.name, type: "person" })),
      ...(several.value ? mentionBots.value : []).map((bot) => ({ key: `bot-${bot.id}`, kind: "bot", id: bot.id, label: bot.name, bot, type: "bot" })),
      ...(apps.value || []).map((app) => ({
        key: `app-${app.id}`,
        kind: "app",
        id: app.id,
        label: app.name,
        status: app.status,
        type: "app"
      }))
    ];
    return rows.filter((row) => row.label.toLowerCase().startsWith(query));
  });

  async function loadApps() {
    if (apps.value) return;
    apps.value = [];
    try {
      const { plugins } = await pluginsApi.installed();
      apps.value = plugins.filter((plugin) => plugin.installed && !plugin.soon).map((plugin) => ({
        id: plugin.id,
        name: plugin.name,
        status: plugin.accounts?.some(working) ? "connected" : "needs sign-in"
      }));
    } catch {
      apps.value = [];
    }
  }

  function updateMention() {
    updateSlash();
    const field = input.value;
    if (!field) {
      mention.value = null;
      return;
    }
    const before = draft.value.slice(0, field.selectionStart);
    const found = /(?:^|\s)@([\p{L}\p{N}_-]{0,24})$/u.exec(before);
    if (!found) {
      mention.value = null;
      return;
    }
    const query = found[1];
    mention.value = {
      query,
      start: field.selectionStart - query.length - 1,
      active: mention.value?.query === query ? mention.value.active : 0
    };
    loadApps();
  }

  function insertMention(row) {
    const field = input.value;
    const { start } = mention.value;
    const end = field.selectionStart;
    const text = `${tokenText(row)} `;
    draft.value = `${draft.value.slice(0, start)}${text}${draft.value.slice(end)}`;
    if (!tokens.value.some((token) => token.key === row.key)) tokens.value = [...tokens.value, row];
    mention.value = null;
    nextTick(() => {
      field.focus();
      field.setSelectionRange(start + text.length, start + text.length);
    });
  }

  // Where each token sits in the text, for deleting and drawing it as one unit.
  function tokenSpans(text = draft.value) {
    const spans = [];
    for (const token of tokens.value) {
      const needle = tokenText(token);
      for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
        spans.push({ start: at, end: at + needle.length, token });
      }
    }
    return spans.sort((a, b) => a.start - b.start);
  }

  function snapCaret() {
    const field = input.value;
    if (!field || !tokens.value.length || field.selectionStart !== field.selectionEnd) return;
    const inside = tokenSpans().find((span) => field.selectionStart > span.start && field.selectionStart < span.end);
    if (inside) field.setSelectionRange(inside.end, inside.end);
  }

  const mirrorParts = computed(() => {
    const parts = [];
    let at = 0;
    for (const span of tokenSpans()) {
      if (span.start < at) continue;
      if (span.start > at) parts.push({ text: draft.value.slice(at, span.start) });
      parts.push({ token: span.token });
      at = span.end;
    }
    parts.push({ text: `${draft.value.slice(at)}\u200b` });
    return parts;
  });

  function withMarkers(text) {
    let result = text;
    for (const token of [...tokens.value].sort((a, b) => b.label.length - a.label.length)) {
      const marker = MARKED.has(token.kind) ? `<@${token.kind}:${token.id}>` : "<@everyone>";
      result = result.split(tokenText(token)).join(marker);
    }
    return result;
  }

  return {
    tokens,
    mention,
    slash,
    skillRows,
    mentionRows,
    updateMention,
    insertSkill,
    insertMention,
    tokenSpans,
    snapCaret,
    mirrorParts,
    withMarkers
  };
}
