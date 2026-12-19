import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, reactive } from "vue";
import { useOpenApps } from "../../src/components/apps/useOpenApps.js";
import { SUGGESTION } from "../../src/components/mercbot/tour/appsTourSteps.js";
import { useAppsTour } from "../../src/components/mercbot/tour/useAppsTour.js";
import { promiseSteps } from "./settle.js";

// The apps tour (D-278) as the person walks it: each step waits for the real thing (Calendar open in the home's bar, Ask
// Planner's chat open in its frame, the person's own message sent, the event in Calendar, the bar gone) and says what
// to do when it can't happen; skipping or finishing tells the server once, a replay never. The home's open apps are the
// real ones (useOpenApps); the page's frame, the home's apps and its events are stand-ins the test sets. The waits run
// at their real lengths on a clock the test moves.
const CALENDAR = { slug: "calendar", name: "Calendar", icon: "calendar_month", color: "#1E86FC", picture: null };
let homes = 0;

function walk({ calendar = true, calendarLater = false, calendarAt = 2, phone = false, chatBot = "Mercbot", events = [] } = {}) {
  const openApps = useOpenApps(`tour-${(homes += 1)}`);
  const page = reactive({ modal: false, askOpen: null, events: [...events], messages: [{ id: "m1", role: "bot", authorBotId: "b1", body: { text: "Hi" } }] });
  const said = { seen: 0, suggested: [], drawer: [], left: [], reads: 0, calendarReads: 0, toMessage: 0 };
  const scope = effectScope();
  const tour = scope.run(() => useAppsTour({
    openApps,
    readCalendar: async () => {
      said.calendarReads += 1;
      return calendar && (!calendarLater || said.calendarReads >= calendarAt) ? { app: CALENDAR, botName: "Planner" } : null;
    },
    readEvents: async () => {
      said.reads += 1;
      return page.events.length;
    },
    probe: { askOpen: (slug) => (slug === "calendar" ? page.askOpen : null) },
    chat: () => (chatBot === null ? null : { messages: page.messages, me: "u1", botName: chatBot }),
    phone: () => phone,
    blocked: () => page.modal,
    suggest: (text) => said.suggested.push(text),
    focusMessage: () => { said.toMessage += 1; },
    drawer: (open) => said.drawer.push(open),
    leave: (where) => said.left.push(where),
    seen: async () => { said.seen += 1; }
  }));
  const at = () => `${tour.step.value?.id || ""}/${tour.stage.value}`;
  const tick = (ms = 250) => vi.advanceTimersByTimeAsync(ms);
  const send = (text = SUGGESTION) => page.messages.push({ id: `m${page.messages.length + 1}`, role: "user", authorUserId: "u1", body: { text } });
  const reply = (text = "Done.") => page.messages.push({ id: `m${page.messages.length + 1}`, role: "bot", authorBotId: "b1", body: { text } });
  /** The bot asks the person something (`extra`: someone else), a question card with its options, not answered yet. */
  const ask = (extra = {}) => page.messages.push({ id: `m${page.messages.length + 1}`, role: "bot", authorBotId: "b1", kind: "choice", body: { question: "Which calendar?", options: ["Home", "Work"], ...extra } });
  /** The person answers the bot's question. */
  const answer = () => (page.messages.at(-1).body.chosen = "Home");
  /** The person's own way to `id`: Next, opening Calendar, opening Ask Planner. */
  async function to(id) {
    const order = ["what", "many", "open", "ask", "chat", "close"];
    while (tour.step.value?.id !== id) {
      const now = tour.step.value.id;
      if (now === "open") {
        openApps.open(CALENDAR);
        await tick();
      } else if (now === "ask") {
        page.askOpen = true;
        await tick();
      } else if (now === "chat") {
        send();
        await tick();
        page.events.push("e9");
        reply();
        await tick(5000);
      }
      tour.act("next");
      await promiseSteps();
      if (order.indexOf(tour.step.value?.id) <= order.indexOf(now)) throw new Error(`stuck at ${at()}`);
    }
  }
  return { tour, openApps, page, said, at, tick, send, reply, ask, answer, to, stop: () => scope.stop() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the apps tour's walk", () => {
  it("starts on what an app is", async () => {
    const { tour, at, stop } = walk();
    await tour.start("welcome");
    expect([tour.running.value, at(), tour.counter.value]).toEqual([true, "what/show", "Step 1 of 6"]);
    stop();
  });

  it("goes from one step to the next on Next", async () => {
    const { tour, at, stop } = walk();
    await tour.start("welcome");
    tour.act("next");
    expect([at(), tour.counter.value]).toEqual(["many/show", "Step 2 of 6"]);
    stop();
  });

  it("waits on opening Calendar until it's really open in the bar", async () => {
    const { tour, openApps, at, tick, to, stop } = walk();
    await tour.start("welcome");
    await to("open");
    await tick(60_000);
    expect(at()).toBe("open/wait");
    openApps.open(CALENDAR);
    await tick();
    expect(at()).toBe("open/done");
    stop();
  });

  it("opens Calendar the one way an app opens from the card's Open Calendar", async () => {
    const { tour, openApps, to, stop } = walk();
    await tour.start("welcome");
    await to("open");
    tour.act("openCalendar");
    expect([openApps.state.active, openApps.state.apps.map((app) => app.slug)]).toEqual(["calendar", ["calendar"]]);
    stop();
  });

  it("says the home has no Calendar, and skipping goes past every step that needs it", async () => {
    const { tour, at, to, stop } = walk({ calendar: false });
    await tour.start("welcome");
    await to("open");
    expect(at()).toBe("open/missing");
    tour.act("skipStep");
    expect(at()).toBe("close/none");
    stop();
  });

  it("reads the home's apps again on opening Calendar, finding the sample Calendar added after the tour started", async () => {
    const { tour, at, to, stop } = walk({ calendarLater: true });
    await tour.start("welcome");
    await to("open");
    await promiseSteps();
    expect(at()).toBe("open/wait");
    stop();
  });

  it("keeps looking every 5 seconds while it says the home has no Calendar, and asks to open it once there is one", async () => {
    const { tour, at, tick, to, stop } = walk({ calendarLater: true, calendarAt: 3 });
    await tour.start("welcome");
    await to("open");
    await promiseSteps();
    await tick(4750);
    expect(at()).toBe("open/missing");
    await tick(250);
    expect(at()).toBe("open/wait");
    stop();
  });

  it("finishes and goes to BotApp Center from Open BotApp Center", async () => {
    const { tour, said, to, stop } = walk({ calendar: false });
    await tour.start("welcome");
    await to("open");
    tour.act("openCenter");
    await promiseSteps();
    expect([tour.running.value, said.seen, said.left]).toEqual([false, 1, ["center"]]);
    stop();
  });

  it("puts Calendar back on show for asking its bot when the person went back to the chats", async () => {
    const { tour, openApps, to, stop } = walk();
    await tour.start("welcome");
    await to("open");
    openApps.open(CALENDAR);
    await vi.advanceTimersByTimeAsync(250);
    openApps.hide();
    tour.act("next");
    expect(openApps.state.active).toBe("calendar");
    stop();
  });

  it("waits on Ask Planner until its chat is open inside the app", async () => {
    const { tour, page, at, tick, to, stop } = walk();
    await tour.start("welcome");
    await to("ask");
    page.askOpen = false;
    await tick(10_000);
    expect(at()).toBe("ask/wait");
    page.askOpen = true;
    await tick();
    expect(at()).toBe("ask/done");
    stop();
  });

  it("says Calendar didn't open when Ask Planner isn't there 20 seconds on", async () => {
    const { tour, at, tick, to, stop } = walk();
    await tour.start("welcome");
    await to("ask");
    await tick(19_750);
    expect(at()).toBe("ask/wait");
    await tick(250);
    expect(at()).toBe("ask/failed");
    stop();
  });

  it("puts the suggested message, naming the home's Calendar app, in the chat's box and shows the chats", async () => {
    const { tour, openApps, said, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    expect([said.suggested, openApps.state.active]).toEqual([["Add lunch with Sam to Calendar for tomorrow at 1pm"], ""]);
    stop();
  });

  it("moves the focus to the chat's message box from Go to the message, still waiting there for the message", async () => {
    const { tour, said, at, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    tour.act("toMessage");
    expect([said.toMessage, at()]).toEqual([1, "chat/wait"]);
    stop();
  });

  it("goes to the message on Enter on the card", async () => {
    const { tour, said, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    const card = { id: "card" };
    tour.key({ key: "Enter", target: card, preventDefault() {} }, card);
    expect(said.toMessage).toBe(1);
    stop();
  });

  it("waits for the person to send the message themselves", async () => {
    const { tour, at, tick, send, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    await tick(60_000);
    expect(at()).toBe("chat/wait");
    send();
    await tick();
    expect(at()).toBe("chat/working");
    stop();
  });

  it("shows the event in Calendar once the bot has added it", async () => {
    const { tour, openApps, page, at, tick, send, reply, to, stop } = walk({ events: ["e1"] });
    await tour.start("welcome");
    await to("chat");
    send();
    await tick();
    reply("On it.");
    await tick();
    expect(at()).toBe("chat/working");
    page.events.push("e2");
    reply();
    await tick();
    expect([at(), openApps.state.active]).toEqual(["chat/done", "calendar"]);
    stop();
  });

  it("reads Calendar every 5 seconds while it waits for the event", async () => {
    const { tour, page, said, at, tick, send, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    send();
    await tick();
    const reads = said.reads;
    page.events.push("e2");
    await tick(4750);
    expect([at(), said.reads]).toEqual(["chat/working", reads]);
    await tick(250);
    expect([at(), said.reads]).toEqual(["chat/done", reads + 1]);
    stop();
  });

  it("says nothing is in Calendar yet 90 seconds after the message, and still shows the event when it comes", async () => {
    const { tour, page, at, tick, send, reply, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    send();
    await tick();
    await tick(89_750);
    expect(at()).toBe("chat/working");
    await tick(250);
    expect(at()).toBe("chat/late");
    page.events.push("e2");
    reply();
    await tick();
    expect(at()).toBe("chat/done");
    stop();
  });

  it("waits while the bot asks the person something, and carries on once it's answered", async () => {
    const { tour, at, tick, send, ask, answer, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    send();
    await tick();
    ask();
    await tick();
    const asking = at();
    answer();
    await tick();
    expect([asking, at()]).toEqual(["chat/question", "chat/working"]);
    stop();
  });

  it("doesn't count the time the bot's question is open toward saying nothing is in Calendar yet", async () => {
    const { tour, at, tick, send, ask, answer, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    send();
    await tick();
    await tick(60_000);
    ask();
    await tick();
    await tick(120_000);
    const asking = at();
    answer();
    await tick();
    await tick(29_500);
    const before = at();
    await tick(500);
    expect([asking, before, at()]).toEqual(["chat/question", "chat/working", "chat/late"]);
    stop();
  });

  it("doesn't wait on a question the bot asks someone else", async () => {
    const { tour, at, tick, send, ask, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    send();
    await tick();
    ask({ for: { id: "u2", name: "Ben" } });
    await tick();
    expect(at()).toBe("chat/working");
    stop();
  });

  it("says there's no chat with a bot to send it to", async () => {
    const { tour, said, at, to, stop } = walk({ chatBot: null });
    await tour.start("welcome");
    await to("chat");
    expect([at(), said.suggested]).toEqual(["chat/nochat", []]);
    stop();
  });

  it("waits on closing until the bar has gone with the last app", async () => {
    const { tour, openApps, at, tick, to, stop } = walk();
    await tour.start("welcome");
    await to("close");
    openApps.open({ slug: "todos", name: "To-dos" });
    openApps.close("calendar");
    await tick();
    expect(at()).toBe("close/wait");
    openApps.close("todos");
    await tick();
    expect(at()).toBe("close/done");
    stop();
  });

  it("just says what closing does when no app is open", async () => {
    const { tour, openApps, at, to, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    openApps.close("calendar");
    tour.act("skipStep");
    expect(at()).toBe("close/none");
    stop();
  });

  it("ends on Done, telling the server it was seen", async () => {
    const { tour, openApps, said, tick, to, stop } = walk();
    await tour.start("welcome");
    await to("close");
    openApps.close("calendar");
    await tick();
    tour.act("done");
    await promiseSteps();
    expect([tour.running.value, said.seen]).toEqual([false, 1]);
    stop();
  });
});

describe("skipping the apps tour", () => {
  for (const id of ["what", "many", "open", "ask", "chat", "close"]) {
    it(`skips from ${id}, telling the server once`, async () => {
      const { tour, said, to, stop } = walk();
      await tour.start("welcome");
      await to(id);
      tour.act("skipTour");
      await promiseSteps();
      expect([tour.running.value, said.seen]).toEqual([false, 1]);
      stop();
    });
  }

  it("skips on Escape", async () => {
    const { tour, said, stop } = walk();
    await tour.start("welcome");
    const card = { id: "card" };
    tour.key({ key: "Escape", target: card, preventDefault() {} }, card);
    await promiseSteps();
    expect([tour.running.value, said.seen]).toEqual([false, 1]);
    stop();
  });

  it("takes the card's main button on Enter", async () => {
    const { tour, at, stop } = walk();
    await tour.start("welcome");
    const card = { id: "card" };
    tour.key({ key: "Enter", target: card, preventDefault() {} }, card);
    expect(at()).toBe("many/show");
    stop();
  });

  it("stops waiting once skipped", async () => {
    const { tour, said, tick, to, send, stop } = walk();
    await tour.start("welcome");
    await to("chat");
    tour.act("skipTour");
    const reads = said.reads;
    send();
    await tick(10_000);
    expect(said.reads).toBe(reads);
    stop();
  });
});

describe("what's new", () => {
  it("asks first whether to take the tour", async () => {
    const { tour, stop } = walk();
    await tour.start("whats_new");
    expect([tour.running.value, tour.offering.value, tour.card.value.title]).toEqual([true, true, "New: apps. A 1-minute tour?"]);
    stop();
  });

  it("starts the walk on Take the tour", async () => {
    const { tour, at, stop } = walk();
    await tour.start("whats_new");
    tour.act("take");
    expect([tour.offering.value, at()]).toEqual([false, "what/show"]);
    stop();
  });

  it("counts Not now as seen", async () => {
    const { tour, said, stop } = walk();
    await tour.start("whats_new");
    tour.act("notNow");
    await promiseSteps();
    expect([tour.running.value, said.seen]).toEqual([false, 1]);
    stop();
  });
});

describe("a replay from Help", () => {
  it("never tells the server, skipped", async () => {
    const { tour, said, stop } = walk();
    await tour.start("replay");
    tour.act("skipTour");
    await promiseSteps();
    expect([tour.running.value, said.seen]).toEqual([false, 0]);
    stop();
  });

  it("never tells the server, finished", async () => {
    const { tour, openApps, said, tick, to, stop } = walk();
    await tour.start("replay");
    await to("close");
    openApps.close("calendar");
    await tick();
    tour.act("done");
    await promiseSteps();
    expect([tour.running.value, said.seen]).toEqual([false, 0]);
    stop();
  });

  it("starts on the walk, not on the question", async () => {
    const { tour, at, stop } = walk();
    await tour.start("replay");
    expect([tour.offering.value, at()]).toEqual([false, "what/show"]);
    stop();
  });

  it("shows no card from the tour before while it reads the home's apps", async () => {
    const { tour, at, stop } = walk();
    await tour.start("welcome");
    tour.act("next");
    tour.act("skipTour");
    await promiseSteps();
    const starting = tour.start("replay");
    const during = [tour.card.value, tour.announcement.value];
    await starting;
    expect([during, at()]).toEqual([[null, ""], "what/show"]);
    stop();
  });
});

describe("the apps tour on a phone", () => {
  it("opens the sidebar for its cards that point into it and closes it after", async () => {
    const { tour, said, to, stop } = walk({ phone: true });
    await tour.start("welcome");
    await to("ask");
    expect(said.drawer).toEqual([true, false]);
    stop();
  });
});

describe("the apps tour for the keyboard and screen readers", () => {
  it("moves the focus to the card at each step and stage", async () => {
    const { tour, openApps, tick, to, stop } = walk();
    await tour.start("welcome");
    const first = tour.focusTick.value;
    await to("open");
    openApps.open(CALENDAR);
    await tick();
    expect(tour.focusTick.value - first).toBe(3);
    stop();
  });

  it("announces each card: its step, title and words", async () => {
    const { tour, stop } = walk();
    await tour.start("welcome");
    expect(tour.announcement.value).toBe(
      "Step 1 of 6. What an app is. An app is a small program in your home, like Calendar. You open it to see and change things, and your bots can use it for you."
    );
    stop();
  });
});

describe("the apps tour under another dialog", () => {
  it("doesn't show its first card while a dialog holds the focus", async () => {
    const { tour, page, stop } = walk();
    page.modal = true;
    await tour.start("whats_new");
    expect([tour.running.value, tour.paused.value, tour.focusTick.value]).toEqual([true, true, 0]);
    stop();
  });

  it("starts on its first card, taking the focus, once the dialog closes", async () => {
    const { tour, page, at, stop } = walk();
    page.modal = true;
    await tour.start("welcome");
    page.modal = false;
    await promiseSteps();
    expect([tour.paused.value, at(), tour.focusTick.value]).toEqual([false, "what/show", 1]);
    stop();
  });

  it("moves no step and no focus while a dialog opened midway is open", async () => {
    const { tour, page, openApps, at, tick, to, stop } = walk();
    await tour.start("welcome");
    await to("open");
    const focus = tour.focusTick.value;
    page.modal = true;
    await promiseSteps();
    openApps.open(CALENDAR);
    await tick(1000);
    expect([tour.paused.value, at(), tour.focusTick.value]).toEqual([true, "open/wait", focus]);
    stop();
  });

  it("resumes at the same step once the dialog closes, the card taking the focus back", async () => {
    const { tour, page, openApps, at, tick, to, stop } = walk();
    await tour.start("welcome");
    await to("open");
    const focus = tour.focusTick.value;
    page.modal = true;
    await promiseSteps();
    openApps.open(CALENDAR);
    await tick(1000);
    page.modal = false;
    await promiseSteps();
    expect([at(), tour.focusTick.value]).toEqual(["open/wait", focus + 1]);
    await tick();
    expect(at()).toBe("open/done");
    stop();
  });

  it("leaves Escape and Enter to the dialog", async () => {
    const { tour, page, said, at, stop } = walk();
    await tour.start("welcome");
    page.modal = true;
    await promiseSteps();
    const card = { id: "card" };
    tour.key({ key: "Escape", target: card, preventDefault() {} }, card);
    tour.key({ key: "Enter", target: card, preventDefault() {} }, card);
    expect([tour.running.value, at(), said.seen]).toEqual([true, "what/show", 0]);
    stop();
  });

  it("doesn't count the time a dialog was open toward a wait's fallback", async () => {
    const { tour, page, at, tick, to, stop } = walk();
    await tour.start("welcome");
    await to("ask");
    await tick(10_000);
    page.modal = true;
    await promiseSteps();
    await tick(60_000);
    page.modal = false;
    await promiseSteps();
    await tick(9_750);
    expect(at()).toBe("ask/wait");
    await tick(250);
    expect(at()).toBe("ask/failed");
    stop();
  });
});
