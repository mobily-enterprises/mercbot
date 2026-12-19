import { describe, expect, it } from "vitest";
import { OFFER, SUGGESTION, TOUR_STEPS, cardFor, laterStep, placeCard, tourKey } from "../../src/components/mercbot/tour/appsTourSteps.js";

// The apps tour's steps (D-278): their order, each card's words and buttons in Mercbot's words, where each card stands
// beside the control it shows, and the keys the card answers. Pure: the tour's state and waits are appsTour.vitest.js's.
const names = { phone: false, appName: "Calendar", botName: "Planner", chatBot: "Mercbot" };
const words = (step, stage, more = {}) => {
  const card = cardFor({ step, stage, ...names, ...more });
  return { title: card.title, body: card.body, buttons: card.buttons.map((button) => button.label) };
};

describe("the apps tour's steps", () => {
  it("teaches what an app is, that it's one of many, opening it, asking its bot, using it from a chat and closing it, in that order", () => {
    expect(TOUR_STEPS.map((step) => step.id)).toEqual(["what", "many", "open", "ask", "chat", "close"]);
  });

  it("needs Calendar for opening it, asking its bot and using it from a chat, and nothing else", () => {
    expect(TOUR_STEPS.filter((step) => step.needsCalendar).map((step) => step.id)).toEqual(["open", "ask", "chat"]);
  });

  it("suggests one message for the chat, which adds an event to the home's Calendar app by name", () => {
    expect(SUGGESTION).toBe("Add lunch with Sam to Calendar for tomorrow at 1pm");
  });

  it("asks first, for what's new, whether to take a 1-minute tour", () => {
    expect([OFFER.title, OFFER.body, OFFER.buttons.map((button) => button.label)]).toEqual([
      "New: apps. A 1-minute tour?",
      "See what apps are and how your bots use them, on your own screens.",
      ["Take the tour", "Not now"]
    ]);
  });

  it("says what an app is", () => {
    expect(words("what", "show")).toEqual({
      title: "What an app is",
      body: "An app is a small program in your home, like Calendar. You open it to see and change things, and your bots can use it for you.",
      buttons: ["Next", "Skip tour"]
    });
  });

  it("says it's one of many, from BotApp Center and the Builder", () => {
    expect(words("many", "show")).toEqual({
      title: "One of many",
      body: "BotApp Center has more to add from Get BotApps, and the Builder makes a new one whenever you ask it in a chat.",
      buttons: ["Next", "Skip tour"]
    });
  });

  it("asks the person to open Calendar, with a button that opens it", () => {
    expect(words("open", "wait")).toEqual({
      title: "Open Calendar",
      body: "Open Calendar from your Apps, or with the button below.",
      buttons: ["Open Calendar", "Skip this step", "Skip tour"]
    });
  });

  it("shows where open apps wait once Calendar is open", () => {
    expect(words("open", "done")).toEqual({
      title: "Open apps wait at the bottom",
      body: "Each app you open gets a place in this bar, so you can switch between it and your chats.",
      buttons: ["Next", "Skip tour"]
    });
  });

  it("says when the home has no Calendar, offering BotApp Center or to skip", () => {
    expect(words("open", "missing")).toEqual({
      title: "No Calendar here",
      body: "This home has no Calendar, so the tour can't open one. Find apps in BotApp Center, or skip this part.",
      buttons: ["Open BotApp Center", "Skip this step", "Skip tour"]
    });
  });

  it("asks the person to ask the app's bot inside the app", () => {
    expect(words("ask", "wait")).toEqual({
      title: "Ask Planner",
      body: "Planner is Calendar's own bot. Press Ask Planner to chat with it right inside the app.",
      buttons: ["Skip this step", "Skip tour"]
    });
  });

  it("says what to ask once the app's bot's chat is open", () => {
    expect(words("ask", "done")).toEqual({
      title: "Ask Planner",
      body: "Planner's chat is open beside Calendar. Ask it about your days, such as what's on this week.",
      buttons: ["Next", "Skip tour"]
    });
  });

  it("says when Calendar didn't finish opening", () => {
    expect(words("ask", "failed")).toEqual({
      title: "Calendar didn't open",
      body: "Calendar didn't finish opening, so Ask Planner isn't there. Open it again from the bar, or skip this step.",
      buttons: ["Skip this step", "Skip tour"]
    });
  });

  it("asks the person to send the suggested message to the chat's bot", () => {
    expect(words("chat", "wait")).toEqual({
      title: "Use it from any chat",
      body: "You don't need to open an app to use it. Your message is ready below: send it, and Mercbot adds the event to Calendar.",
      buttons: ["Go to the message", "Skip this step", "Skip tour"]
    });
  });

  it("names the chat's bots as \"your bot\" when the chat has several", () => {
    expect(words("chat", "working", { chatBot: "" }).body).toBe("Waiting for your bot to add it to Calendar…");
  });

  it("waits for the chat's bot to add the event", () => {
    expect(words("chat", "working")).toEqual({
      title: "Use it from any chat",
      body: "Waiting for Mercbot to add it to Calendar…",
      buttons: ["Skip this step", "Skip tour"]
    });
  });

  it("says when nothing is in Calendar after a while", () => {
    expect(words("chat", "late")).toEqual({
      title: "Nothing in Calendar yet",
      body: "Mercbot may still be working on it. Wait a little longer, or skip this step.",
      buttons: ["Skip this step", "Skip tour"]
    });
  });

  it("says the chat's bot is asking something, and the tour carries on once it's answered", () => {
    expect(words("chat", "question")).toEqual({
      title: "Use it from any chat",
      body: "Mercbot is asking you something. Answer it, then the tour carries on.",
      buttons: ["Skip this step", "Skip tour"]
    });
  });

  it("points at the bot's question while it asks, else at the message box", () => {
    expect(cardFor({ step: "chat", stage: "question", ...names, slug: "calendar" }).anchors).toEqual(["question", "composer"]);
  });

  it("says when there's no chat with a bot to send it to", () => {
    expect(words("chat", "nochat")).toEqual({
      title: "Use it from any chat",
      body: "Open a chat with a bot to try this, or skip this step.",
      buttons: ["Skip this step", "Skip tour"]
    });
  });

  it("shows the event in Calendar once it's there", () => {
    expect(words("chat", "done")).toEqual({
      title: "There it is",
      body: "Lunch with Sam is in Calendar for tomorrow at 1pm. Mercbot added it from your chat.",
      buttons: ["Next", "Skip tour"]
    });
  });

  it("asks a computer's person to close Calendar with its ×", () => {
    expect(words("close", "wait")).toEqual({
      title: "Close it when you're done",
      body: "Point at Calendar in the bar and press its ×. Open apps stay in the bar until you close the last one, then the bar goes.",
      buttons: ["Skip this step", "Skip tour"]
    });
  });

  it("asks a phone's person to close Calendar by pressing and holding it", () => {
    expect(words("close", "wait", { phone: true }).body)
      .toBe("Press and hold Calendar in the bar, then Close app. Open apps stay in the bar until you close the last one, then the bar goes.");
  });

  it("ends, once the bar has gone, saying where the tour is again", () => {
    expect(words("close", "done")).toEqual({
      title: "You're all set",
      body: "The bar went with your last app. Take this tour again any time from Help and support in your account menu.",
      buttons: ["Done"]
    });
  });

  it("ends with what closing does when no app is open", () => {
    expect(words("close", "none")).toEqual({
      title: "Closing apps",
      body: "Open apps stay in a bar at the bottom until you close the last one, then the bar goes. Take this tour again any time from Help and support in your account menu.",
      buttons: ["Done"]
    });
  });

  it("points each card at its control: the sidebar's apps, BotApp Center, Calendar's row, the bar, Ask Planner, the message box", () => {
    const anchors = (step, stage) => cardFor({ step, stage, ...names, slug: "calendar" }).anchors;
    expect([
      anchors("what", "show"), anchors("many", "show"), anchors("open", "wait"), anchors("open", "done"), anchors("ask", "wait"),
      anchors("chat", "wait"), anchors("chat", "done"), anchors("close", "wait"), anchors("close", "done")
    ]).toEqual([
      ["apps", "botapp-center"], ["botapp-center"], ["app-calendar"], ["app-bar"], ["app-ask-bot"],
      ["composer"], [{ frame: "calendar", text: "Lunch with Sam" }, "app-frame-calendar"], ["app-bar-calendar", "app-bar"], []
    ]);
  });

  it("opens the sidebar for the cards that point into it", () => {
    const cards = ["what/show", "many/show", "open/wait", "open/done", "open/missing", "ask/wait", "ask/done", "ask/failed", "chat/wait",
      "chat/working", "chat/question", "chat/late", "chat/nochat", "chat/done", "close/wait", "close/done", "close/none"];
    const inSidebar = cards.filter((at) => cardFor({ step: at.split("/")[0], stage: at.split("/")[1], ...names }).inSidebar);
    expect(inSidebar).toEqual(["what/show", "many/show", "open/wait"]);
  });
});

describe("skipping a step", () => {
  it("goes to the next step", () => {
    expect(laterStep(3, { calendar: true })).toBe(4);
  });

  it("goes past the steps that need Calendar when the home has none", () => {
    expect(laterStep(2, { calendar: false })).toBe(5);
  });

  it("ends after the last step", () => {
    expect(laterStep(5, { calendar: true })).toBe(6);
  });
});

describe("where the card stands", () => {
  const viewport = { width: 1280, height: 800 };
  const card = { width: 320, height: 180 };

  it("stands right of its control on a computer when there's room", () => {
    expect(placeCard({ target: { top: 100, left: 20, right: 240, bottom: 132 }, card, viewport, phone: false })).toEqual({ left: 256, top: 100 });
  });

  it("stands left of its control when the right has no room", () => {
    expect(placeCard({ target: { top: 300, left: 1000, right: 1260, bottom: 340 }, card, viewport, phone: false })).toEqual({ left: 664, top: 300 });
  });

  it("stands above a control as wide as the window, such as the bar at the foot", () => {
    expect(placeCard({ target: { top: 752, left: 0, right: 1280, bottom: 800 }, card, viewport, phone: false })).toEqual({ left: 16, top: 556 });
  });

  it("stays inside the window", () => {
    expect(placeCard({ target: { top: 760, left: 20, right: 240, bottom: 790 }, card, viewport, phone: false })).toEqual({ left: 256, top: 604 });
  });

  it("stands in the middle with no control to show", () => {
    expect(placeCard({ target: null, card, viewport, phone: false })).toEqual({ left: 480, top: 310 });
  });

  it("is a bottom card on a phone", () => {
    expect(placeCard({ target: { top: 120, left: 0, right: 300, bottom: 152 }, card, viewport: { width: 390, height: 844 }, phone: true })).toEqual({ bottom: 16 });
  });

  it("stands just above a phone's control in the lower half, such as the bar", () => {
    expect(placeCard({ target: { top: 796, left: 0, right: 390, bottom: 844 }, card, viewport: { width: 390, height: 844 }, phone: true })).toEqual({ bottom: 60 });
  });
});

describe("the card's keys", () => {
  const card = { id: "card" };

  it("skips the tour on Escape", () => {
    expect(tourKey({ key: "Escape", target: { id: "composer" } }, card)).toBe("skipTour");
  });

  it("takes the card's main button on Enter while the card itself has the focus", () => {
    expect(tourKey({ key: "Enter", target: card }, card)).toBe("primary");
  });

  it("leaves Enter to the control that has the focus", () => {
    expect(tourKey({ key: "Enter", target: { id: "composer" } }, card)).toBe(null);
  });

  it("leaves Tab to the page, so the control shown stays reachable", () => {
    expect(tourKey({ key: "Tab", target: card }, card)).toBe(null);
  });
});
