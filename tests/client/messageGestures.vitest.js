import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";
import { EDGE_ZONE, HOLD_MS, MAX_PULL, REPLY_PULL, endGesture, holdGesture, moveGesture, startGesture } from "../../src/components/mercbot/messageGestures.js";
import { renderedWithPresses } from "./ssrPresses.js";

// Message gestures (amazing mode, design P14): on a phone a message swiped right is answered and one held opens its
// menu; a touch starting within 16 px of the screen's edge is the edge swipes', and one moving up or down first is the
// page scrolling, so neither ever answers or opens anything.
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const WIDTH = 390;
/** A touch begun at (x, y), moved through `points` in turn. */
const swiped = (x, y, points) => points.reduce((gesture, [px, py]) => moveGesture(gesture, { x: px, y: py }), startGesture({ x, y, width: WIDTH }));

describe("a message's touch", () => {
  it("answers a message pulled right far enough, following the finger up to its furthest", () => {
    const pulled = swiped(100, 300, [[112, 302], [100 + REPLY_PULL, 304]]);
    const far = swiped(100, 300, [[112, 300], [300, 300]]);
    expect([pulled.phase, pulled.pull, endGesture(pulled), far.pull, endGesture(far)]).toEqual(["swipe", REPLY_PULL, "reply", MAX_PULL, "reply"]);
  });

  it("answers nothing for a pull let go short of the reply, or cancelled", () => {
    const short = swiped(100, 300, [[100 + REPLY_PULL - 1, 300]]);
    const cancelled = swiped(100, 300, [[100 + REPLY_PULL, 300]]);
    expect([endGesture(short), endGesture(cancelled, true)]).toEqual([null, null]);
  });

  it("leaves a touch starting within 16 px of either edge to the edge swipes: it neither answers nor is held", () => {
    const left = swiped(EDGE_ZONE, 300, [[EDGE_ZONE + 100, 300]]);
    const right = holdGesture(startGesture({ x: WIDTH - EDGE_ZONE, y: 300, width: WIDTH }));
    const justIn = swiped(EDGE_ZONE + 1, 300, [[EDGE_ZONE + 1 + REPLY_PULL, 300]]);
    expect([left.phase, endGesture(left), right.phase, endGesture(justIn)]).toEqual(["edge", null, "edge", "reply"]);
  });

  it("gives up a touch moving up or down first, as the page scrolls, even when it then moves right", () => {
    const scrolled = swiped(100, 300, [[104, 320], [100 + MAX_PULL, 320]]);
    expect([scrolled.phase, scrolled.pull, endGesture(scrolled), holdGesture(scrolled).phase]).toEqual(["scroll", 0, null, "scroll"]);
  });

  it("is held for the menu when the finger keeps still, within a few pixels, and not once it has moved away", () => {
    const still = holdGesture(swiped(100, 300, [[105, 304]]));
    const moved = holdGesture(swiped(100, 300, [[140, 300]]));
    expect([still.phase, endGesture(still), moved.phase]).toEqual(["held", null, "swipe"]);
  });
});

const CHAT = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [{ userId: "1", name: "Anna Rossi" }], bots: [] };
const SAID = { id: "1", kind: "text", role: "user", authorUserId: "1", authorBotId: null, body: { text: "Oak?" }, createdAt: "2026-11-22T10:00:00.000Z" };
const touchAt = (x, y, pointerType = "touch") => ({ clientX: x, clientY: y, pointerType, target: null, preventDefault() {} });

/** The timeline drawn with one message, in amazing mode (a card host that is on) or Classic; what it emitted as `replies`. */
async function timeline(amazing) {
  const replies = [];
  const provide = amazing ? { [CHAT_CARD_HOST_KEY]: { on: { value: true }, element: { value: null } } } : {};
  const { setup } = await renderedWithPresses(MercbotTimeline, { me: "1", chat: CHAT, messages: [SAID], onReply: (message) => replies.push(message.id) }, { provide });
  return { setup, replies };
}

describe("a message's gestures in the timeline", () => {
  beforeEach(() => {
    setCurrentHome("rossi");
    vi.useFakeTimers();
    vi.stubGlobal("window", { innerWidth: WIDTH, getSelection: () => null });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("answers a message swiped right in amazing mode, the message following the finger until it lets go", async () => {
    const { setup, replies } = await timeline(true);
    setup.touchStart(touchAt(100, 300), SAID);
    setup.touchMove(touchAt(100 + REPLY_PULL, 302));
    const pulled = setup.pullOf(SAID);
    setup.touchEnd(touchAt(100 + REPLY_PULL, 302));
    expect([pulled, setup.pullOf(SAID), replies]).toEqual([REPLY_PULL, 0, ["1"]]);
  });

  it("opens the message's menu, Reply first, for a touch held still", async () => {
    const { setup } = await timeline(true);
    setup.touchStart(touchAt(100, 300), SAID);
    vi.advanceTimersByTime(HOLD_MS);
    expect([setup.contextMenu.open, setup.contextMenu.target, setup.contextMenu.items.map((item) => item.title)]).toEqual([true, [100, 300], ["Reply", "Copy"]]);
  });

  it("does nothing for a swipe from the screen's edge, a mouse, or in Classic", async () => {
    const amazing = await timeline(true);
    amazing.setup.touchStart(touchAt(EDGE_ZONE, 300), SAID);
    amazing.setup.touchMove(touchAt(EDGE_ZONE + MAX_PULL, 300));
    amazing.setup.touchEnd(touchAt(EDGE_ZONE + MAX_PULL, 300));
    amazing.setup.touchStart(touchAt(100, 300, "mouse"), SAID);
    vi.advanceTimersByTime(HOLD_MS);
    const classic = await timeline(false);
    classic.setup.touchStart(touchAt(100, 300), SAID);
    classic.setup.touchMove(touchAt(100 + MAX_PULL, 300));
    classic.setup.touchEnd(touchAt(100 + MAX_PULL, 300));
    expect([amazing.replies, amazing.setup.contextMenu.open, classic.replies]).toEqual([[], false, []]);
  });
});
