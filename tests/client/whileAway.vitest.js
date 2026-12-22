import { createSSRApp, h, nextTick, ref, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { nextWaiting, waitingRooms } from "../../src/components/mercbot/waitingMarks.js";
import {
  AWAY_HOURS, accountsToSignInAgain, appUpdates, cameBack, failedRoutines, roomRows, showsWhileAway, whileAwaySummary
} from "../../src/components/mercbot/whileAway.js";
import { useWhileAway } from "../../src/components/mercbot/useWhileAway.js";
import { useWaitingMarks } from "../../src/components/mercbot/useWaitingMarks.js";

// While you were away (amazing mode, P21, J15): after 8 hours or more away from this device, Mercbot's own chat opens
// with a card summing up what waits: the rooms by need (each flying there), accounts to sign in again, app updates and
// failed routines, Mercbot's welcome-back line, and Mark all seen.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => render("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const { default: MercbotWhileAway } = await import("../../src/components/mercbot/MercbotWhileAway.vue");

const HOUR = 60 * 60 * 1000;
const ME = "7";
const people = [{ userId: ME, name: "Pat Lee" }, { userId: "8", name: "Anna Rossi" }];
const said = (id, text, mentionsMe = false) => ({
  id, kind: "text", role: "user", authorUserId: "8", authorBotId: null, preview: text,
  body: { text, ...(mentionsMe ? { mentionedPeople: [{ id: ME, name: "Pat Lee" }] } : {}) }
});
const asked = (id, question) => ({ id, kind: "choice", role: "bot", authorUserId: null, authorBotId: "3", body: { purpose: "approval", question, for: { id: ME } } });
/** A room's row as the store holds it. */
const room = (id, { unread = false, mentioned = false, latest = null, title = `Room ${id}`, directPerson = null } = {}) => toChatRow({
  id, kind: "public", title, everyone: false, directBotId: null, directPerson, botAppId: null, archivedAt: null,
  people, bots: [{ botId: "3", name: "Penny" }], latest,
  place: { readUpTo: null, unread, mentioned, pinPosition: null, sectionId: null, hidden: false, muted: false }
});
/** What waits in `chats`, as item 15's model says it, each arrived at its own time (`at` = its index). */
function waitingIn(chats) {
  let marks = {};
  chats.forEach((chat, at) => { marks = nextWaiting(marks, chats.slice(0, at + 1), { me: ME, now: at }); });
  return waitingRooms(marks);
}

describe("when the card shows", () => {
  it("counts as back after 8 hours or more away, never on a device's first visit", () => {
    const now = 100 * HOUR;
    expect(AWAY_HOURS).toBe(8);
    expect([
      cameBack(now - 8 * HOUR, now), cameBack(now - 7.9 * HOUR, now), cameBack(now - 72 * HOUR, now), cameBack(0, now)
    ]).toEqual([true, false, true, false]);
  });

  it("shows in amazing mode alone, in Mercbot's own chat, once the person is back", () => {
    expect([
      showsWhileAway({ back: true, amazing: true, place: "own" }),
      showsWhileAway({ back: true, amazing: false, place: "own" }),
      showsWhileAway({ back: true, amazing: true, place: "room" }),
      showsWhileAway({ back: false, amazing: true, place: "own" })
    ]).toEqual([true, false, false, false]);
  });
});

describe("what the card holds", () => {
  it("lists rooms by need: cards waiting first, then mentions, then the rest newest first, each with its marks and one line", () => {
    const chats = [
      room("1", { unread: true, latest: said("10", "lunch?") }),
      room("2", { unread: true, mentioned: true, latest: said("20", "@Pat can you check the dates?", true), title: "Rome trip" }),
      room("3", { unread: true, latest: asked("30", "send the email?"), title: "Accounts" }),
      room("4", { unread: true, latest: said("40", "hello") })
    ];
    expect(roomRows(waitingIn(chats), { chats, me: ME }).map((row) => [row.chatId, row.title, row.mark, row.line])).toEqual([
      ["3", "Accounts", "card", "Penny needs your OK: send the email?"],
      ["2", "Rome trip", "mention", "1 mention · Anna Rossi, in Rome trip: @Pat can you check the dates?"],
      ["4", "Room 4", "unread", "Anna Rossi, in Room 4: hello"],
      ["1", "Room 1", "unread", "Anna Rossi, in Room 1: lunch?"]
    ]);
  });

  it("draws a quiet corner as its own scene, and every room as the scene its name suggests", () => {
    const chats = [room("1", { unread: true, latest: said("10", "hi"), title: "", directPerson: { userId: "8", name: "Anna Rossi" } }), room("2", { unread: true, latest: said("20", "yo"), title: "Garden" })];
    expect(roomRows(waitingIn(chats), { chats, me: ME }).map((row) => [row.title, row.scene])).toEqual([["Garden", ""], ["Anna Rossi", "quiet"]]);
  });

  it("shows five rooms and counts the quieter ones, with Mercbot's welcome-back line naming the first", () => {
    const chats = Array.from({ length: 40 }, (_, index) => room(String(index + 1), { unread: true, latest: said(String(100 + index), "news") }));
    const summary = whileAwaySummary({ rooms: waitingIn(chats), chats, me: ME });
    expect([summary.rooms.length, summary.quieter, summary.empty, summary.line]).toEqual([
      5, 35, false, "Welcome back! Tap a row to go there, or ask me \"what happened in Room 40?\""
    ]);
  });

  it("lists the accounts the person signs in to again: lost their sign-in, or asking for more access, never someone else's own", () => {
    const plugins = [
      { id: "gmail", name: "Gmail", accounts: [
        { id: "a1", status: "needs-auth", label: "pat@example.com", name: "", addedByYou: true },
        { id: "a2", status: "connected", label: "work@example.com", name: "" },
        { id: "a3", status: "needs-auth", label: null, name: "" }
      ] },
      { id: "calendar", name: "Google Calendar", accounts: [{ id: "b1", status: "more-access", label: "pat@example.com", name: "Mine", addedByYou: true }] },
      { id: "notes", name: "Notes", personal: true, accounts: [{ id: "c1", status: "needs-auth", label: "anna@example.com", addedByYou: false, addedBy: "Anna" }] }
    ];
    expect(accountsToSignInAgain(plugins)).toEqual([
      { id: "a1", pluginId: "gmail", line: "Gmail · pat@example.com: sign in again" },
      { id: "b1", pluginId: "calendar", line: "Google Calendar · Mine · pat@example.com: sign in again" }
    ]);
  });

  it("lists app updates for whoever may take them", () => {
    const apps = [{ slug: "orders", name: "Orders", templateUpdate: { version: 3 } }, { slug: "crm", name: "CRM", templateUpdate: null }];
    expect([appUpdates({ apps, canManage: true }), appUpdates({ apps, canManage: false }), appUpdates(null)]).toEqual([
      [{ slug: "orders", line: "Orders has an update" }], [], []
    ]);
  });

  it("lists the routines that failed while the person was away, with their chat to fly to", () => {
    const since = Date.parse("2026-12-20T00:00:00Z");
    const tasks = [
      { kind: "routine", id: "1", name: "Morning news", state: "failing", why: "Paused after 3 failed runs", lastRunAt: "2026-12-20T07:00:00Z", where: { chatId: "9" } },
      { kind: "routine", id: "2", name: "Old one", state: "failing", why: null, lastRunAt: "2026-12-01T07:00:00Z", where: { chatId: "9" } },
      { kind: "job", id: "3", name: "Nightly import", state: "failing", why: "Its last run failed", lastRunAt: "2026-12-20T02:00:00Z", where: { appSlug: "orders" } },
      { kind: "routine", id: "4", name: "Fine", state: "running", lastRunAt: "2026-12-20T07:00:00Z", where: { chatId: "9" } }
    ];
    expect(failedRoutines({ tasks }, since)).toEqual([
      { id: "routine:1", chatId: "9", line: "Morning news: Paused after 3 failed runs" },
      { id: "job:3", chatId: "", line: "Nightly import: Its last run failed" }
    ]);
  });

  it("is empty with nothing waiting anywhere, so no card shows", () => {
    const summary = whileAwaySummary({ rooms: [], chats: [], me: ME, plugins: [], apps: { apps: [], canManage: true }, tasks: { tasks: [] } });
    expect([summary.empty, summary.rooms, summary.accounts, summary.updates, summary.failed]).toEqual([true, [], [], [], []]);
  });
});

describe("the card in Mercbot's chat", () => {
  async function rendered(props) {
    const app = createSSRApp({ render: () => h(MercbotWhileAway, props) });
    app.provide(CHAT_CARD_HOST_KEY, { element: shallowRef("#cards") });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const context = {};
    await renderToString(app, context);
    return String(context.teleports?.["#cards"] ?? "").replace(/ data-v-[0-9a-f]+/gu, "").replaceAll("&quot;", "\"").replaceAll("&#39;", "'");
  }
  const words = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

  it("is a card on the chat's frame: Mercbot's line, a row per room with its picture, the quieter rooms, accounts, updates, routines and Mark all seen", async () => {
    const chats = [
      room("2", { unread: true, mentioned: true, latest: said("20", "@Pat dates?", true), title: "Rome trip" }),
      ...Array.from({ length: 6 }, (_, index) => room(String(10 + index), { unread: true, latest: said(String(100 + index), "news") }))
    ];
    const summary = whileAwaySummary({
      rooms: waitingIn(chats), chats, me: ME,
      plugins: [{ id: "gmail", name: "Gmail", accounts: [{ id: "a1", status: "needs-auth", label: "pat@example.com", addedByYou: true }] }],
      apps: { apps: [{ slug: "orders", name: "Orders", templateUpdate: { version: 2 } }], canManage: true },
      tasks: { tasks: [{ kind: "routine", id: "1", name: "Morning news", state: "failing", why: "Paused after 3 failed runs", lastRunAt: "2026-12-20T07:00:00Z", where: { chatId: "9" } }] },
      since: 0
    });
    const card = await rendered({ open: true, summary });
    const rows = [...card.matchAll(/<button[^>]*mb-away__row[^>]*>(.*?)<\/button>/gsu)].map((match) => words(match[1]));
    expect(rows).toEqual([
      "Rome trip 1 mention · Anna Rossi, in Rome trip: @Pat dates?",
      "Room 15 Anna Rossi, in Room 15: news",
      "Room 14 Anna Rossi, in Room 14: news",
      "Room 13 Anna Rossi, in Room 13: news",
      "Room 12 Anna Rossi, in Room 12: news",
      "and 2 quieter rooms",
      "Gmail · pat@example.com: sign in again",
      "Orders has an update",
      "Morning news: Paused after 3 failed runs"
    ]);
    expect([
      card.includes("mb-dialog-card"),
      words(card).startsWith("Welcome back! Tap a row to go there, or ask me \"what happened in Rome trip?\" While you were away"),
      (card.match(/class="mb-scene-thumb"/gu) || []).length,
      words(card).endsWith("Mark all seen")
    ]).toEqual([true, true, 5, true]);
  });

  it("shows nothing while it's closed", async () => {
    const summary = whileAwaySummary({ rooms: [], chats: [], me: ME });
    expect(words(await rendered({ open: false, summary }))).toBe("");
  });
});

describe("keeping it live", () => {
  /** The shell's side: a device last here `awayFor` ago, in amazing mode, in Mercbot's chat (`place`). */
  function setUp({ awayFor, place = "own", amazing = true, preferences = { lastSeen: 0 } }) {
    let now = 1000 * HOUR;
    preferences.lastSeen = awayFor == null ? 0 : now - awayFor;
    const placeRef = ref(place);
    const chats = ref([room("2", { unread: true, mentioned: true, latest: said("20", "@Pat dates?", true), title: "Rome trip" })]);
    const rooms = ref(waitingIn(chats.value));
    const seen = [];
    const away = useWhileAway({
      amazing: () => amazing, place: placeRef, rooms, chats, me: () => ME, preferences,
      allSeen: () => { seen.push("all"); rooms.value = []; },
      load: { plugins: async () => ({ plugins: [] }), apps: async () => ({ apps: [], canManage: false }), tasks: async () => { throw new Error("offline"); } },
      now: () => now
    });
    return { away, placeRef, rooms, seen, preferences, later: (ms) => { now += ms; } };
  }
  const settled = async () => { for (let turn = 0; turn < 5; turn += 1) await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0)); };

  it("opens in Mercbot's chat after 8 hours away, a part that didn't load left out, and notes the device seen now", async () => {
    const { away, preferences } = setUp({ awayFor: 9 * HOUR });
    away.check();
    await settled();
    expect([away.open.value, away.summary.value.rooms.map((row) => row.title), away.summary.value.failed, preferences.lastSeen]).toEqual([true, ["Rome trip"], [], 1000 * HOUR]);
  });

  it("stays shut after a short absence, on a first visit, and in Classic", async () => {
    const short = setUp({ awayFor: 2 * HOUR });
    const first = setUp({ awayFor: null });
    const classic = setUp({ awayFor: 9 * HOUR, amazing: false });
    for (const each of [short, first, classic]) each.away.check();
    await settled();
    expect([short.away.open.value, first.away.open.value, classic.away.open.value]).toEqual([false, false, false]);
  });

  it("waits for Mercbot's chat when the person comes back elsewhere, shows only there, and goes on Mark all seen", async () => {
    const { away, placeRef, seen } = setUp({ awayFor: 9 * HOUR, place: "room" });
    away.check();
    await settled();
    const inRoom = away.open.value;
    placeRef.value = "own";
    await settled();
    const inOwn = away.open.value;
    placeRef.value = "room";
    await nextTick();
    const leftAgain = away.open.value;
    placeRef.value = "own";
    await nextTick();
    away.markAllSeen();
    expect([inRoom, inOwn, leftAgain, away.open.value, seen]).toEqual([false, true, false, false, ["all"]]);
  });

  it("Mark all seen reads every waiting room in one request, however many wait", async () => {
    const chats = ref(Array.from({ length: 30 }, (_, at) => room(String(at + 1), { unread: true, latest: said(String(100 + at), "hi") })));
    const one = [];
    const all = [];
    const waiting = useWaitingMarks({
      chats, me: ME, openId: "", messagesByChat: {}, markRead: (chatId) => one.push(chatId), markAllRead: (chatIds) => all.push(chatIds)
    });
    waiting.allSeen();
    expect([waiting.count.value, one, all.length, [...all[0]].sort((a, b) => a - b)])
      .toEqual([0, [], 1, Array.from({ length: 30 }, (_, at) => String(at + 1))]);
    waiting.allSeen();
    expect(all.length).toBe(1);
  });

  it("closes for good once closed, until the next time the person is away 8 hours", async () => {
    const { away, later } = setUp({ awayFor: 9 * HOUR });
    away.check();
    await settled();
    away.close();
    later(HOUR);
    away.check();
    await settled();
    const afterAnHour = away.open.value;
    later(9 * HOUR);
    away.check();
    await settled();
    expect([afterAnHour, away.open.value]).toEqual([false, true]);
  });
});
