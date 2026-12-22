import { describe, expect, it } from "vitest";
import { nextTick, ref } from "vue";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { markAllSeen, markCalled, markDismissed, markSeen, nextWaiting, roomCalls, waitingCount } from "../../src/components/mercbot/waitingMarks.js";
import { useWaitingMarks } from "../../src/components/mercbot/useWaitingMarks.js";

// One life cycle for what waits in a room, new → called → dismissed → seen (plan-review gap 4), shared by the call, the
// door's mark, Mercbot's count, the pocket and the digest, and by every device through the server's read state.
const ME = "7";
const people = [{ userId: ME, name: "Pat Lee" }, { userId: "8", name: "Anna Rossi" }];
const said = (id, text, mentionsMe = false) => ({
  id, kind: "text", role: "user", authorUserId: "8", authorBotId: null, preview: text,
  body: { text, ...(mentionsMe ? { mentionedPeople: [{ id: ME, name: "Pat Lee" }] } : {}) }
});

/** A room's row as the store holds it: the server's view through toChatRow. */
const room = (id, { unread = false, mentioned = false, latest = null, title = `Room ${id}` } = {}) => toChatRow({
  id, kind: "public", title, everyone: false, directBotId: null, directPerson: null, botAppId: null, archivedAt: null,
  people, bots: [], latest,
  place: { readUpTo: null, unread, mentioned, pinPosition: null, sectionId: null, hidden: false, muted: false }
});
const states = (marks) => Object.fromEntries(Object.values(marks).map((entry) => [entry.chatId, entry.state]));

describe("a room's waiting life cycle", () => {
  it("moves new → called → dismissed → seen, and the count follows until seen", () => {
    let marks = nextWaiting({}, [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat dates?", true) })], { me: ME, now: 1 });
    expect([states(marks), waitingCount(marks)]).toEqual([{ 1: "new" }, 1]);
    marks = markCalled(marks, "1");
    expect(states(marks)).toEqual({ 1: "called" });
    marks = markDismissed(marks, "1");
    expect([states(marks), waitingCount(marks), roomCalls(marks)]).toEqual([{ 1: "dismissed" }, 1, []]);
    marks = markSeen(marks, "1");
    expect([states(marks), waitingCount(marks)]).toEqual([{ 1: "seen" }, 0]);
  });

  it("is seen once the person opens the room", () => {
    const rooms = [room("1", { unread: true, latest: said("10", "hi") })];
    const marks = nextWaiting(nextWaiting({}, rooms, { me: ME }), rooms, { me: ME, openId: "1" });
    expect(states(marks)).toEqual({ 1: "seen" });
  });

  it("is seen everywhere once another device reads it: the room's row, read again on its read news, is read", () => {
    let marks = markCalled(nextWaiting({}, [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat", true) })], { me: ME }), "1");
    marks = nextWaiting(marks, [room("1", { latest: said("10", "@Pat", true) })], { me: ME });
    expect([states(marks), roomCalls(marks)]).toEqual([{ 1: "seen" }, []]);
  });

  it("stays seen after Mark all seen while the server hasn't answered, and is new again with the next message", () => {
    const before = [room("1", { unread: true, latest: said("10", "a") }), room("2", { unread: true, mentioned: true, latest: said("20", "@Pat", true) })];
    let marks = markAllSeen(nextWaiting({}, before, { me: ME }));
    marks = nextWaiting(marks, before, { me: ME });
    expect([states(marks), waitingCount(marks)]).toEqual([{ 1: "seen", 2: "seen" }, 0]);
    marks = nextWaiting(marks, [room("1", { unread: true, latest: said("11", "b") }), before[1]], { me: ME });
    expect(states(marks)).toEqual({ 1: "new", 2: "seen" });
  });

  it("keeps one call per room: newer news changes a called room's line in place, not its state", () => {
    let marks = markCalled(nextWaiting({}, [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat one", true) })], { me: ME, now: 1 }), "1");
    marks = nextWaiting(marks, [room("1", { unread: true, mentioned: true, latest: said("11", "@Pat two", true) })], { me: ME, now: 2 });
    expect(roomCalls(marks).map((call) => [call.chatId, call.state, call.line, call.at, call.ring])).toEqual([["1", "called", "Anna Rossi, in Room 1: @Pat two", 2, false]]);
  });

  it("calls a dismissed room again for another mention, but keeps plain unread there a mark", () => {
    const quiet = markDismissed(nextWaiting({}, [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat", true) })], { me: ME }), "1");
    const chatter = nextWaiting(quiet, [room("1", { unread: true, mentioned: true, latest: said("11", "lol") })], { me: ME });
    expect(states(chatter)).toEqual({ 1: "dismissed" });
    const plain = markDismissed(nextWaiting({}, [room("2", { unread: true, latest: said("20", "a") })], { me: ME }), "2");
    const asked = nextWaiting(plain, [room("2", { unread: true, mentioned: true, latest: said("21", "@Pat?", true) })], { me: ME });
    expect(states(asked)).toEqual({ 2: "new" });
  });

  it("brings a called room's news quietly on a resume: arrived on load, never live", () => {
    const heard = markCalled(nextWaiting({}, [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat", true) })], { me: ME, now: 1 }), "1");
    const resumed = nextWaiting(heard, [room("1", { unread: true, mentioned: true, latest: said("11", "@Pat again", true) })], { me: ME, live: false, now: 2 });
    expect(roomCalls(resumed).map((call) => [call.chatId, call.state, call.arrived, call.ring])).toEqual([["1", "called", "load", false]]);
  });

  it("rings only for news heard live; news there on load shows its call without ringing", () => {
    const loaded = nextWaiting({}, [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat", true) })], { me: ME, live: false, now: 1 });
    const heard = nextWaiting(loaded, [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat", true) }),
      room("2", { unread: true, mentioned: true, latest: said("20", "@Pat", true) })], { me: ME, now: 2 });
    expect(roomCalls(heard).map((call) => [call.chatId, call.ring])).toEqual([["2", true], ["1", false]]);
  });
});

describe("the waiting model kept live", () => {
  it("follows the chat list, is quiet on the first list, and Mark all seen tells the server of each room", async () => {
    const chats = ref([room("1", { unread: true, mentioned: true, latest: said("10", "@Pat", true) })]);
    const openId = ref("");
    const read = [];
    const waiting = useWaitingMarks({ chats, me: ME, openId, messagesByChat: {}, markRead: (chatId) => read.push(chatId), markAllRead: (chatIds) => read.push(chatIds) });
    expect(waiting.calls.value.map((call) => [call.chatId, call.ring])).toEqual([["1", false]]);

    chats.value = [...chats.value, room("2", { unread: true, latest: said("20", "hi") })];
    await nextTick();
    expect([waiting.count.value, waiting.rooms.value.map((entry) => entry.chatId)]).toEqual([2, ["2", "1"]]);

    waiting.called("1");
    waiting.dismiss("1");
    expect(waiting.marks.value["1"].state).toBe("dismissed");
    waiting.allSeen();
    expect([waiting.count.value, read]).toEqual([0, [["2", "1"]]]);

    // The room opened here is seen; the server's answer (rows read) keeps everything seen.
    chats.value = [room("1", { latest: said("10", "@Pat", true) }), room("2", { latest: said("20", "hi") })];
    openId.value = "2";
    await nextTick();
    expect(states(waiting.marks.value)).toEqual({ 1: "seen", 2: "seen" });
  });

  it("brings news back quietly after a resume, and rings for what's heard after it", async () => {
    const chats = ref([room("1")]);
    const waiting = useWaitingMarks({ chats, me: ME, openId: "", messagesByChat: {}, markRead: () => {} });
    waiting.resume();
    chats.value = [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat", true) })];
    await nextTick();
    chats.value = [chats.value[0], room("2", { unread: true, mentioned: true, latest: said("20", "@Pat", true) })];
    await nextTick();
    expect(waiting.calls.value.map((call) => [call.chatId, call.ring])).toEqual([["2", true], ["1", false]]);
  });

  it("stays quiet after a resume until the next list comes, whatever else changes first (a loaded chat's messages)", async () => {
    const chats = ref([room("1")]);
    const messagesByChat = ref({});
    const waiting = useWaitingMarks({ chats, me: ME, openId: "", messagesByChat, markRead: () => {} });
    waiting.resume();
    // A chat open here catches up first (a reconnect's catch-up reads each loaded chat before the list).
    messagesByChat.value = { 3: [said("30", "hello")] };
    await nextTick();
    chats.value = [room("1", { unread: true, mentioned: true, latest: said("10", "@Pat", true) })];
    await nextTick();
    expect(waiting.calls.value.map((call) => [call.chatId, call.ring])).toEqual([["1", false]]);
  });
});
