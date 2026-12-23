import { computed, ref } from "vue";
import { botsApi } from "./botsApi.js";
import { peopleApi, roleLabel } from "./homesApi.js";
import { movesLanded } from "./morph.js";

/** A person of the home as People, Invite and Chat details show them. */
const toPerson = (member) => ({
  id: String(member.userId),
  name: member.displayName || String(member.email || "").split("@")[0] || "Someone",
  role: member.roleSid || "member",
  roleLabel: roleLabel(member.roleSid)
});

/**
 * A read that news may ask for many times at once (D-15): asked while it's on its way, it runs once more after it, for
 * every ask meanwhile, so a burst of news (a team of bots added, say) costs two reads however long it is. Each ask's
 * promise settles once a read begun after it has.
 * @template T
 * @param {() => Promise<T>} read
 */
export function sharedRead(read) {
  let running = null;
  let again = null;
  return function asked() {
    if (!running) {
      running = Promise.resolve().then(read).finally(() => { running = null; });
      return running;
    }
    again ||= running.catch(() => {}).then(() => {
      again = null;
      return asked();
    });
    return again;
  };
}

/**
 * The home's members (D3: people and bots alike): its people, from JSKIT's members list, and its bots, from the bots'
 * list, read when the shell opens and again when news says they changed. Every screen that lists members (People,
 * Bots, Invite, Chat details, the composer's @) reads these.
 * @param {{ homeSlug: () => string, reportFailure: import("../../types.js").ReportFailure }} options
 */
export function useTeam({ homeSlug, reportFailure }) {
  // null until the first read answers; a failed read leaves the last answer (or null, which the screens show as failed).
  const bots = ref(null);
  const people = ref(null);
  const failed = ref(false);

  // The bots' list is read one at a time, news of many bots at once sharing one more read (sharedRead). People's reads
  // can answer out of order: only the one begun last is applied, so an older answer never drops a newer person. A list
  // that answers while a move plays (Mercbot's flight into a room) goes in once it has landed (morph.js movesLanded):
  // every face and name drawn from it is drawn again, a long frame mid-flight on a slow phone (plan item 14).
  let peopleRead = 0;
  // A failure is told once for each ask: both lists failing together (opening offline, say) is one notice, not two.
  let asked = 0;
  let toldFor = -1;
  function tell(error) {
    failed.value = true;
    if (toldFor === asked) return;
    toldFor = asked;
    reportFailure("Your home's people and bots didn't load. Try again in a moment.", error);
  }

  const readBots = sharedRead(async () => {
    try {
      const read = (await botsApi.list()).bots;
      await movesLanded();
      bots.value = read;
    } catch (error) {
      tell(error);
    }
  });

  async function readPeople() {
    const read = ++peopleRead;
    try {
      const answer = (await peopleApi.members(homeSlug())).map(toPerson);
      await movesLanded();
      if (read === peopleRead) people.value = answer;
    } catch (error) {
      tell(error);
    }
  }

  const loadBots = () => { asked += 1; return readBots(); };
  const loadPeople = () => { asked += 1; return readPeople(); };

  function load() {
    failed.value = false;
    asked += 1;
    return Promise.all([readBots(), readPeople()]);
  }

  /** One bot's new fields, as the bots' list answers it. */
  function updateBot(bot) {
    if (!bot?.id) return;
    const known = (bots.value || []).some((entry) => entry.id === bot.id);
    bots.value = known ? bots.value.map((entry) => (entry.id === bot.id ? { ...entry, ...bot } : entry)) : [...(bots.value || []), bot];
  }

  /** A bot that's gone (deleted). */
  function dropBot(botId) {
    bots.value = (bots.value || []).filter((bot) => bot.id !== botId);
  }

  const botById = (botId) => (bots.value || []).find((bot) => bot.id === String(botId)) || null;
  const personById = (userId) => (people.value || []).find((person) => person.id === String(userId)) || null;
  // What's offered to add to a chat or @-mention: never an archived bot (D-108).
  const activeBots = computed(() => (bots.value || []).filter((bot) => !bot.archivedAt));

  return { bots, people, failed, load, loadBots, loadPeople, updateBot, dropBot, botById, personById, activeBots };
}
