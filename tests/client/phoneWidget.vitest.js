import { afterEach, describe, expect, it } from "vitest";
import { WIDGET_SUMMARY_KEY, configurePhoneWidget, showWidgetSummary, widgetSummary } from "../../src/components/mercbot/phoneWidget.js";

// The phone app's home-screen widget (phoneWidget.js): the home the person is in, how many of its chats have news (not
// archived), and the first three, each opening its chat; written to JSKIT's shared store (a stand-in here) only when it
// changed, and never on the web.
const chats = [
  { id: "1", title: "Plans", unread: true },
  { id: "2", title: "Shopping", unread: false },
  { id: "3", title: "", unread: true },
  { id: "4", title: "Old", unread: true, archivedAt: "2026-12-01" },
  { id: "5", title: "Trip", unread: true },
  { id: "6", title: "Garden", unread: true }
];

afterEach(() => configurePhoneWidget(null));

describe("the phone app's widget", () => {
  it("shows the home, how many chats have news, and the first three of them", () => {
    expect(widgetSummary({ slug: "rossi", homeName: "The Rossis", chats })).toEqual({
      home: "The Rossis",
      unread: 4,
      chats: [
        { title: "Plans", path: "/w/rossi?chat=1" },
        { title: "A chat", path: "/w/rossi?chat=3" },
        { title: "Trip", path: "/w/rossi?chat=5" }
      ]
    });
  });

  it("is written to the widget's store when it changed, and only then", async () => {
    const written = [];
    configurePhoneWidget({ available: true, set: async (key, value) => written.push([key, value.unread]) });
    await showWidgetSummary({ slug: "rossi", homeName: "The Rossis", chats });
    await showWidgetSummary({ slug: "rossi", homeName: "The Rossis", chats });
    await showWidgetSummary({ slug: "rossi", homeName: "The Rossis", chats: chats.slice(0, 2) });
    expect(written).toEqual([[WIDGET_SUMMARY_KEY, 4], [WIDGET_SUMMARY_KEY, 1]]);
  });

  // On the web JSKIT's sharedStore is there but not available.
  it("writes nothing on the web", async () => {
    const written = [];
    configurePhoneWidget({ available: false, set: async (key, value) => written.push([key, value]) });
    await showWidgetSummary({ slug: "rossi", homeName: "The Rossis", chats });
    expect(written).toEqual([]);
  });
});
