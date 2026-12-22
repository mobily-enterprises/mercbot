import { describe, expect, it, vi } from "vitest";
import { inviteChoices } from "../../src/components/mercbot/chatMenus.js";
import { rendered, textOf } from "./ssrRendered.js";

// Invite (plan 4.6): a private room's Invite offers the home's people and bots not in it yet, as chips in one field; a
// public room's Invite a bot offers its bots only. Who's offered comes from the lists the shell already has, filtered
// here, with no request (inviteChoices); Add waits for a pick.
// The dialog renders its content in place, as it does once it's open in a browser (on the server Vuetify's overlays
// render nothing).
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));

const { default: MercbotInviteDialog } = await import("../../src/components/mercbot/MercbotInviteDialog.vue");

/** The dialog's HTML, open in a home of Anna (looking), Ben and Cara, with Chef, Shopper and the archived Pulse. */
/** The words of the element the dialog's aria-labelledby names, or null when it names none. */
const nameOf = (html) => {
  const id = /<div class="v-dialog"[^>]*\saria-labelledby="([^"]+)"/u.exec(html)?.[1];
  return id ? new RegExp(`<h2 id="${id}" class="mb-ctemp__title"[^>]*>([^<]*)</h2>`, "u").exec(html)?.[1] ?? null : null;
};
const shown = async (props) => (await rendered(MercbotInviteDialog, { modelValue: true, people: PEOPLE, bots: BOTS, me: "1", ...props })).html;

const PEOPLE = [{ id: "1", name: "Anna Rossi" }, { id: "2", name: "Ben Rossi" }, { id: "3", name: "Cara Bianchi" }];
const bot = (id, name, extra = {}) => ({ id, name, color: "#E65100", shape: "cloud", archivedAt: null, ...extra });
const BOTS = [bot("7", "Chef"), bot("8", "Shopper"), bot("9", "Pulse", { archivedAt: "2026-11-20T10:00:00Z" })];
const room = (extra) => ({
  id: "55", kind: "private", title: "Plans", people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }],
  bots: [{ chatBotId: "70", botId: "7", name: "Chef" }], directBotId: null, directPerson: null, ...extra
});

describe("Invite", () => {
  it("is Invite in a private room, offering its missing people first, then bots, never an archived one or the person", async () => {
    const html = await shown({ chat: room() });
    expect(nameOf(html)).toBe("Invite");
    expect(textOf(html)).toContain("Whoever you invite to “Plans” sees everything said here, from its start.");
    expect(textOf(html)).toContain("People and bots");
    expect(inviteChoices(room(), { people: PEOPLE, bots: BOTS, me: "1" }).map((choice) => [choice.kind, choice.title]))
      .toEqual([["person", "Cara Bianchi"], ["bot", "Shopper"]]);
  });

  it("is Invite in a public room the person is in: people join it and have it in their list, bots answer there", async () => {
    const html = await shown({ chat: room({ kind: "public", title: "Kitchen reno" }) });
    expect(nameOf(html)).toBe("Invite");
    expect(textOf(html)).toContain("Everyone in the home can open “Kitchen reno” already. Whoever you invite joins it, so it's in their list; a bot answers here.");
    expect(textOf(html)).toContain("People and bots");
  });

  it("is Invite a bot for someone reading a public room without being in it: bots only", async () => {
    const html = await shown({ chat: room({ kind: "public", title: "Kitchen reno", visiting: true }) });
    expect(nameOf(html)).toBe("Invite a bot");
    expect(textOf(html)).toContain("Everyone in the home can open “Kitchen reno” already. A bot you invite answers here, and can be taken out again.");
  });

  it("waits for a pick before Invite, its button named for what it does", async () => {
    const html = await shown({ chat: room() });
    expect(html.replaceAll(/<!--[\s\S]*?-->/gu, "")).toMatch(/<button type="submit"[^>]*disabled[^>]*>Invite<\/button>/u);
  });
});

describe("Invite as a card in the chat (amazing mode)", () => {
  it("goes away when the person leaves the room it was opened for, never inviting into the chat they went to", async () => {
    const { h, nextTick, provide, reactive, ref } = await import("vue");
    const { bareMount } = await import("./bareMount.js");
    const { CHAT_CARD_HOST_KEY } = await import("../../src/components/mercbot/chatCardHost.js");
    const shell = reactive({ chat: room(), open: true });
    const said = [];
    // The shell's places for cards, as amazing mode provides them (a Symbol key, so provided here by hand).
    const { unmount } = bareMount({
      setup() {
        provide(CHAT_CARD_HOST_KEY, { on: ref(true), element: ref(null), push: () => () => {} });
        return () => h(MercbotInviteDialog, {
          modelValue: shell.open, "onUpdate:modelValue": (value) => { said.push(value); shell.open = value; },
          chat: shell.chat, people: PEOPLE, bots: BOTS, me: "1"
        });
      }
    });
    shell.chat = room({ id: "56", title: "Mercbot" });
    await nextTick();
    await nextTick();
    expect([said, shell.open]).toEqual([[false], false]);
    unmount();
  });
});
