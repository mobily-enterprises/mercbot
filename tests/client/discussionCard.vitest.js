import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered, textOf } from "./ssrRendered.js";

// The Discussion card (D-115): what it says and offers as a round runs, waits or was interrupted. A round's card is
// leased while it runs; once the lease lapses (the server running it stopped) it reads as interrupted, as the server
// reads it, and waits for a press: One more round (unless it was wrapping up), Wrap up or Stop for its person, Stop for
// the chat's managers. The page counts what the server said was left of the lease on its own clock, so a browser clock
// ahead of the server's never makes a running round look interrupted. No press is made here.
// `refusal`, when set, is what a press throws, as the HTTP client gives it.
const pressing = vi.hoisted(() => ({ refusal: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { discussion: async () => {
  if (pressing.refusal) throw pressing.refusal;
  return {};
} } }));
const { default: MercbotDiscussionCard } = await import("../../src/components/mercbot/MercbotDiscussionCard.vue");
const { nanoMoney } = await import("../../src/components/mercbot/accountApi.js");
const { discussionState } = await import("../../src/components/mercbot/chatView.js");
// What the card has cost, as this machine's locale writes money ("$0.002" in English, "USD 0.002" in some others).
const spent = nanoMoney(2000000);

const chat = { id: "40", madeBy: "1", bots: [{ botId: "7", name: "Ada" }, { botId: "9", name: "Bo" }] };
const later = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
/** A card of Kim's (user 2), in round 1 of 2, as the server keeps it, with `more` over it. */
const card = (more) => ({
  id: "88",
  kind: "discussion",
  body: {
    question: "Tiles or wood?",
    status: "running",
    for: { id: "2", name: "Kim" },
    bots: [{ id: "7", name: "Ada" }, { id: "9", name: "Bo" }],
    rounds: 2,
    round: 1,
    spentNano: 2000000,
    passed: [],
    run: "a-round",
    ...more
  }
});

async function shown(message, { me = "2", manages = false } = {}) {
  const { html } = await rendered(MercbotDiscussionCard, { message, chat, me, manages });
  return {
    status: textOf(/mb-discussion__status[^>]*>([\s\S]*?)<\/span>/u.exec(html)?.[1]),
    line: textOf(/<p class="mb-discussion__line">([\s\S]*?)<\/p>/u.exec(html)?.[1]),
    // Its actions are the shared pills (MercbotPill), the rounds' choice being radios of its own.
    buttons: [...html.matchAll(/<button[^>]*class="mb-set-pill[^"]*"[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => textOf(inside))
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Discussion card", () => {
  it("while its round's lease holds, it's talking: its person can only stop it", async () => {
    const running = await shown(card({ leaseUntil: later(60), leaseLeftMs: 60000 }));
    expect(running.status).toBe("Talking");
    expect(running.line).toBe(`Round 1 of 2 · ${spent} so far`);
    expect(running.buttons).toEqual(["Stop"]);
  });

  it("counts the calls whose cost is unknown apart from what it spent, never as $0 (D-272)", async () => {
    const lease = { leaseUntil: later(60), leaseLeftMs: 60000 };
    expect((await shown(card({ ...lease, unknownCalls: 1 }))).line).toBe(`Round 1 of 2 · ${spent} + unknown so far`);
    expect((await shown(card({ ...lease, spentNano: 0, unknownCalls: 2 }))).line).toBe("Round 1 of 2 · Unknown so far");
  });

  it("once ended, it says what it cost with the unknown calls apart, and never $0 when none was known (D-272)", async () => {
    const ended = { status: "ended", ended: "wrapped", wrappedBy: "7" };
    expect((await shown(card(ended))).line).toBe(`Ada wrapped it up. It cost ${spent}.`);
    expect((await shown(card({ ...ended, unknownCalls: 1 }))).line).toBe(`Ada wrapped it up. It cost ${spent} + unknown.`);
    expect((await shown(card({ ...ended, spentNano: 0, unknownCalls: 2 }))).line).toBe("Ada wrapped it up. What it cost isn't known.");
  });

  it("once the lease has lapsed, it reads as interrupted and waits for its person's press", async () => {
    const lapsed = await shown(card({ status: "interrupted", leaseUntil: later(-1) }));
    expect(lapsed.status).toBe("Interrupted");
    expect(lapsed.line).toBe(`Round 1 of 2 was interrupted · ${spent} so far`);
    expect(lapsed.buttons).toEqual(["Stop", "One more round", "Wrap up"]);

    // As the server reads one it read lapsed, and a wrap-up that was interrupted: no other round, only Wrap up again.
    const wrapping = await shown(card({ status: "interrupted", wrapping: true }));
    expect([wrapping.status, wrapping.line]).toEqual(["Interrupted", `The wrap-up was interrupted · ${spent} so far`]);
    expect(wrapping.buttons).toEqual(["Stop", "Wrap up"]);
  });

  it("for anyone else in the chat it waits for its person; a manager can stop it", async () => {
    const lapsed = card({ status: "interrupted", leaseUntil: later(-1) });
    const other = await shown(lapsed, { me: "3" });
    expect(other.line).toBe(`Round 1 of 2 was interrupted · ${spent} so far · waiting for Kim`);
    expect(other.buttons).toEqual([]);
    expect((await shown(lapsed, { me: "3", manages: true })).buttons).toEqual(["Stop"]);
  });

  it("a browser clock ahead of the server's doesn't make a running round look interrupted", async () => {
    // The server answered with 60 seconds of its lease left; this browser's clock says it's 10 minutes later.
    const card60 = card({ leaseUntil: later(60), leaseLeftMs: 60000 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    const ahead = await shown(card60);
    expect([ahead.status, ahead.buttons]).toEqual(["Talking", ["Stop"]]);
    expect((await shown(card({ leaseUntil: later(-60) }))).status, "a read that doesn't say what's left: as the server said").toBe("Talking");
  });

  it("counts the lease left on the page's own clock from when the card came", () => {
    const arrived = 1_000_000;
    const running = card({ leaseLeftMs: 60000 }).body;
    expect(discussionState(running, arrived, arrived + 59999)).toBe("running");
    expect(discussionState(running, arrived, arrived + 60000)).toBe("interrupted");
    expect(discussionState({ ...running, status: "waiting" }, arrived, arrived + 600000)).toBe("waiting");
  });
});

// A press refused or failed on the way: a refusal says the server's own sentence on the card; a failure on the way says
// it didn't go through, never the browser's words.
describe("a press on the Discussion card that doesn't go through", () => {
  async function pressed(refusal) {
    pressing.refusal = refusal;
    const { html } = await rendered(MercbotDiscussionCard, { message: card({ status: "waiting" }), chat, me: "2" }, (setup) => setup.press("stop"));
    pressing.refusal = null;
    return /<p class="mb-discussion__failure"[^>]*>([^<]*)<\/p>/u.exec(html)?.[1] ?? null;
  }

  it("says the server's refusal", async () => {
    expect(await pressed(Object.assign(new Error("A bot is still answering. Wait for its turn to end."), { status: 409, code: "bots_discussion_busy" })))
      .toBe("A bot is still answering. Wait for its turn to end.");
  });

  it("says it didn't go through when the request failed on the way", async () => {
    expect(await pressed(Object.assign(new Error("Failed to fetch"), { status: 0 }))).toBe("That didn't go through. Couldn't reach Mercbot. Check your connection and try again.");
  });
});

// The card's clock (speed pass): only a running round's lease needs the time, so a card wakes once, as its lease lapses,
// and a card that isn't running keeps no timer, however many of them a long chat shows.
describe("the Discussion card's clock", () => {
  it("keeps no timer on a card whose round isn't running", () => {
    vi.useFakeTimers();
    const mounted = ["proposed", "waiting", "ended"].map((status) => bareMount(MercbotDiscussionCard, { message: card({ status }), chat, me: "2" }));
    expect(vi.getTimerCount()).toBe(0);
    mounted.forEach(({ unmount }) => unmount());
  });

  it("wakes once, as a running round's lease lapses, and reads it as interrupted then", () => {
    vi.useFakeTimers();
    const { setup, unmount } = bareMount(MercbotDiscussionCard, { message: card({ leaseLeftMs: 60000 }), chat, me: "2" });
    expect([setup.state, vi.getTimerCount()]).toEqual(["running", 1]);
    vi.advanceTimersByTime(59999);
    expect(setup.state).toBe("running");
    vi.advanceTimersByTime(1);
    expect([setup.state, vi.getTimerCount()]).toEqual(["interrupted", 0]);
    unmount();
  });
});
