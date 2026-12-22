import { describe, expect, it } from "vitest";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { cardWaitsFor, nextWaiting, waitingCount, waitingMark, waitingOf } from "../../src/components/mercbot/waitingMarks.js";

// What waits for the person in each room (Amazing! P11): mentions, cards only they answer and unread, from the chat
// list's rows as the server answers them and the messages this page has loaded, with the line a call or the pocket says.
const ME = "7";
const people = [{ userId: ME, name: "Pat Lee" }, { userId: "8", name: "Anna Rossi" }];
const bots = [{ botId: "3", name: "Penny", waitingTask: null }];
const said = (id, text, extra = {}) => ({ id, kind: "text", role: "user", authorUserId: "8", authorBotId: null, body: { text }, ...extra });
const card = (id, kind, body) => ({ id, kind, role: "bot", authorUserId: null, authorBotId: "3", body });

/** A chat row as the store holds it: the server's view (with the person's place) through toChatRow. */
function row({ id = "10", title = "Rome trip", unread = false, mentioned = false, muted = false, readUpTo = null, latest = null, ...rest } = {}) {
  return toChatRow({
    id, kind: "public", title, everyone: false, directBotId: null, directPerson: null, botAppId: null, archivedAt: null,
    people, bots, latest: latest && { ...latest, preview: latest.body?.text || "" },
    place: { readUpTo, unread, mentioned, pinPosition: null, sectionId: null, hidden: false, muted },
    ...rest
  });
}

describe("what waits for the person in a room", () => {
  it("is nothing in a room read up to its latest message", () => {
    expect(waitingOf(row({ latest: said("40", "see you") }), { me: ME })).toEqual({
      mentions: 0, waitingCards: 0, unread: false, line: "", callable: false, target: "40", news: "40|0|||0"
    });
  });

  it("is a mark, not a call, for plain unread in a room, saying who wrote what where", () => {
    const info = waitingOf(row({ unread: true, latest: said("41", "can you check the dates?") }), { me: ME });
    expect([info.unread, info.callable, info.line]).toEqual([true, false, "Anna Rossi, in Rome trip: can you check the dates?"]);
  });

  it("calls for a person writing in a quiet corner of two, without the room's name", () => {
    const info = waitingOf(row({ title: null, unread: true, directPerson: { userId: "8", name: "Anna Rossi" }, latest: said("42", "free tonight?") }), { me: ME });
    expect([info.callable, info.line]).toEqual([true, "Anna Rossi: free tonight?"]);
  });

  it("counts the loaded messages that mention the person since they read it, and calls", () => {
    const mention = (id) => said(id, "@Pat look", { body: { text: "@Pat look", mentionedPeople: [{ id: ME, name: "Pat Lee" }] } });
    const messages = [mention("30"), said("31", "hm"), mention("32"), mention("33")];
    const info = waitingOf(row({ unread: true, mentioned: true, readUpTo: "30", latest: messages[3] }), { me: ME, messages });
    expect([info.mentions, info.callable, info.target]).toEqual([2, true, "33"]);
  });

  it("counts a mention the server marks even when the chat isn't loaded here, and none once it's read", () => {
    expect(waitingOf(row({ unread: true, mentioned: true, latest: said("50", "@Pat?") }), { me: ME }).mentions).toBe(1);
    expect(waitingOf(row({ mentioned: false, latest: said("50", "@Pat?") }), { me: ME }).mentions).toBe(0);
  });

  it("is a card when the latest message is a card open for the person, saying what it asks", () => {
    const approval = card("60", "choice", { purpose: "approval", question: "Send the email to Tom?", chosen: null, for: { id: ME, name: "Pat Lee" } });
    const info = waitingOf(row({ unread: true, latest: approval }), { me: ME });
    expect([info.waitingCards, info.callable, info.target, info.line]).toEqual([1, true, "60", "Penny needs your OK: Send the email to Tom?"]);
  });

  it("counts every loaded card open for the person, and none answered, closed or someone else's", () => {
    const messages = [
      card("1", "choice", { question: "Which hotel?", chosen: null, for: { id: ME } }),
      card("2", "choice", { question: "Old one?", chosen: "Yes", for: { id: ME } }),
      card("3", "choice", { question: "Closed?", chosen: null, inactive: true, for: { id: ME } }),
      card("4", "draft", { status: "pending", for: { id: "8", name: "Anna Rossi" } }),
      card("5", "secure_form", { status: "pending", for: { id: ME } }),
      card("6", "draft", { status: "sent", for: { id: ME } }),
      card("7", "bot_request", { status: "waiting_approval", for: { id: ME } })
    ];
    const info = waitingOf(row({ unread: true, latest: messages[6] }), { me: ME, messages });
    expect([info.waitingCards, info.target, info.line]).toEqual([3, "7", "Penny needs your OK"]);
  });

  it("takes a card that names no one as the person's in their own chat with its bot, and no one's in a room", () => {
    const question = card("70", "choice", { question: "Name me?", chosen: null });
    expect(cardWaitsFor(question, row({ directBotId: "3" }), ME)).toBe(true);
    expect(cardWaitsFor(question, row(), ME)).toBe(false);
  });

  it("counts a bot's Your turn once, from its seat or its loaded hand-over card, with the sidebar's words", () => {
    const waiting = [{ ...bots[0], waitingTask: "sign in to the bank" }];
    expect(waitingOf(row({ bots: waiting, latest: said("80", "ok") }), { me: ME })).toMatchObject({ waitingCards: 1, line: "Waiting for you: sign in to the bank", callable: true });
    const handover = card("81", "handover", { status: "pending", task: "sign in to the bank", for: { id: ME } });
    expect(waitingOf(row({ bots: waiting, unread: true, latest: handover }), { me: ME, messages: [handover] })).toMatchObject({ waitingCards: 1, line: "Your turn: sign in to the bank" });
  });
});

describe("the rooms that wait", () => {
  const live = { me: ME, now: 1000 };

  it("leave out muted, archived and unjoined rooms, and the room open here is seen", () => {
    const chats = [
      row({ id: "1", unread: true, latest: said("11", "a") }),
      row({ id: "2", unread: true, muted: true, latest: said("12", "b") }),
      row({ id: "3", unread: true, archivedAt: "2026-12-01T00:00:00.000Z", latest: said("13", "c") }),
      { ...row({ id: "4", latest: said("14", "d") }), place: null, visiting: true },
      row({ id: "5", unread: true, mentioned: true, latest: said("15", "@Pat") })
    ];
    const marks = nextWaiting({}, chats, { ...live, openId: "5" });
    expect(Object.values(marks).map((entry) => [entry.chatId, entry.state])).toEqual([["1", "new"], ["5", "seen"]]);
    expect(waitingCount(marks)).toBe(1);
  });

  it("shows one mark each: a card's hand, else @, else the unread dot; a seen room keeps only its card", () => {
    const approval = card("20", "choice", { purpose: "approval", chosen: null, for: { id: ME } });
    const marks = nextWaiting({}, [
      row({ id: "1", unread: true, mentioned: true, latest: approval }),
      row({ id: "2", unread: true, mentioned: true, latest: said("21", "@Pat") }),
      row({ id: "3", unread: true, latest: said("22", "hi") }),
      row({ id: "4", latest: approval })
    ], live);
    expect(["1", "2", "3", "4"].map((id) => waitingMark(marks[id]))).toEqual(["card", "mention", "unread", "card"]);
    expect(marks["4"].state).toBe("seen");
  });
});
