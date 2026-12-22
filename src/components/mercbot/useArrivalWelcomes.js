import { watch } from "vue";
import { arrivedIds } from "./arrivals.js";
import extensions from "./extensions.js";
import { currentHome } from "./homeApi.js";
import { firstSwitch, inviterOf, noteWelcome, readWelcomes, welcomeWords } from "./amazingWelcome.js";
import { rememberRect } from "./morph.js";
import { offersSetup, stillMeeting } from "./setupCards.js";

/** Mercbot's face above his chat, where a new room's door comes from; null outside a browser or in a room. */
function mercbotOnPage() {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  if (typeof document === "undefined") return null;
  return document.querySelector(".mb-amazing [data-mercbot-face]");
}

/**
 * First visits and arrivals in amazing mode (plan item 13), as cards in Mercbot's chat (MercbotAmazingCards.vue, the
 * shell's `cards`): the welcome when this device first switches to Amazing! from Classic (G-13), offering the
 * getting-to-know chat; the welcome of someone arriving by invitation, as their chat with Mercbot is made for them
 * (useAmazingShell.js, G-3), naming who invited them when only one person could have; and the setup cards (Pick apps,
 * Pick your crew, MercbotSetupCards.vue) for whoever runs a home with no bot but Mercbot, once he's done getting to know
 * them and his chat is the one open, where a copy turns them on (extensions.js `amazingSetup`). Each once per device
 * (amazingWelcome.js). And a room new while the page is open (made by Mercbot, or someone putting the person in one)
 * has its door come out of Mercbot into the door row (arrivals.js): where he is is noted under the door's key, and the
 * row, moving its doors as its order changes (MercbotDoorRow.vue), moves the new one from there.
 * @param {{
 *   chats: import("vue").Ref<Array<{ id: string }>>,
 *   amazing: import("vue").Ref<boolean>,
 *   mode: () => string,
 *   ownChatOpen: () => boolean,
 *   ownChat: () => import("../../types.js").Chat | null,
 *   madeOwnChat: import("vue").Ref<boolean>,
 *   team: { bots: import("vue").Ref<object[] | null>, people: import("vue").Ref<object[] | null> },
 *   me: import("vue").Ref<string>,
 *   manages: import("vue").Ref<boolean>,
 *   guideName: () => string,
 *   homeName: () => string,
 *   cards: { welcome: object | null, setup: boolean }
 * }} shell
 */
export function useArrivalWelcomes({ chats, amazing, mode, ownChatOpen, ownChat, madeOwnChat, team, me, manages, guideName, homeName, cards }) {
  const myName = () => (team.people.value || []).find((person) => person.id === String(me.value))?.name || "";
  const welcome = (kind, extra = {}) => {
    cards.welcome = welcomeWords({ kind, guideName: guideName(), homeName: homeName(), myName: myName(), ...extra });
  };

  // New rooms: what the chat list first holds is simply there.
  let knownChats = null;
  watch(() => chats.value.map((chat) => String(chat.id)), (ids) => {
    if (!ids.length) return;
    const arrived = arrivedIds(knownChats, ids);
    knownChats = ids;
    if (!amazing.value) return;
    const from = mercbotOnPage();
    for (const id of arrived) rememberRect(`door:${id}`, from);
  }, { immediate: true });

  // This device's first switch from Classic to Amazing!.
  watch(mode, (now, before) => {
    if (!firstSwitch(before, now, readWelcomes())) return;
    noteWelcome({ switched: true });
    welcome("switched");
  });

  // Someone arriving by invitation: their chat with Mercbot was just made for them, and they don't own the home.
  watch(() => [amazing.value, madeOwnChat.value, team.people.value], ([on, made, people]) => {
    const slug = currentHome();
    if (!on || !made || !people || readWelcomes().arrived[slug]) return;
    const mine = people.find((person) => person.id === String(me.value));
    if (!mine || mine.role === "owner") return;
    noteWelcome({ arrived: slug });
    welcome("arrived", { inviter: inviterOf(people, me.value) });
  }, { immediate: true });

  // The setup cards, in Mercbot's chat.
  watch(() => [amazing.value, manages.value, team.bots.value, ownChatOpen(), ownChat()?.onboardingStep], ([on, runs, bots, open, step]) => {
    const slug = currentHome();
    if (extensions.amazingSetup !== true || !open) return;
    const offered = Boolean(readWelcomes().setup[slug]);
    if (!offersSetup({ amazing: on, manages: Boolean(runs), bots, offered, gettingToKnow: stillMeeting(step) })) return;
    noteWelcome({ setup: slug });
    cards.setup = true;
  }, { immediate: true });
}
