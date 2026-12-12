import { describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// When the apps tour shows (D-278): the server says, once the person's welcome is over (GET /api/tours/apps: "welcome"
// for the whole walk, "whats_new" for the walk asked about first, null for nothing), and a replay from Help (the account
// menu's Take the apps tour, or the help page's link, `?tour=apps`) runs it without asking or telling the server. The
// tours route is a stand-in that answers what the test says; the overlay the tour draws is left out (MercbotTourOverlay's
// own tests draw it).
const server = vi.hoisted(() => ({ show: null, asks: 0, seen: 0 }));
vi.mock("../../src/components/mercbot/tour/appsTourApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  appsTourApi: {
    state: async () => {
      server.asks += 1;
      return { show: server.show };
    },
    seen: async () => {
      server.seen += 1;
      return { show: null };
    }
  }
}));
// The home's apps: none, unless the test gives it Calendar; and Calendar's events as the records route answers them, a
// page at a time (its first 50) with how many there are in all.
const home = vi.hoisted(() => ({ apps: [], events: { records: [], total: 0 } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: { list: async () => ({ apps: home.apps, pins: [] }), records: async () => home.events }
}));
vi.mock("../../src/components/mercbot/tour/MercbotTourOverlay.vue", () => ({ default: { render: () => null } }));
// Whether another dialog holds the page (tourModals.js follows the page's dialogs): what the test says.
const dialogs = vi.hoisted(() => ({ open: null }));
vi.mock("../../src/components/mercbot/tour/tourModals.js", async () => {
  const { ref } = await import("vue");
  dialogs.open = ref(false);
  return { useModalOpen: () => dialogs.open };
});
const address = vi.hoisted(() => ({ route: null, replaced: [] }));
vi.mock("vue-router", () => ({
  useRoute: () => address.route,
  useRouter: () => ({ replace: (to) => address.replaced.push(to), push: () => {} })
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));

const { default: MercbotAppsTour } = await import("../../src/components/mercbot/tour/MercbotAppsTour.vue");
const { replayAppsTour } = await import("../../src/components/mercbot/tour/appsTourApi.js");

let homes = 0;
function mount({ show = null, welcomeStep = "", query = {}, dialog = false, apps = [] } = {}) {
  Object.assign(server, { show, asks: 0, seen: 0 });
  home.apps = apps;
  home.events = { records: [], total: 0 };
  dialogs.open.value = dialog;
  address.route = reactive({ query, params: { workspaceSlug: "you" } });
  address.replaced = [];
  const props = reactive({ home: `shown-${(homes += 1)}`, phone: false, welcomeStep, chat: null, messages: [], me: "u1", bots: [] });
  const mounted = bareMountChild(MercbotAppsTour, () => props);
  return { props, tour: () => mounted.state().tour, drawn: () => mounted.state().drawn, unmount: mounted.unmount };
}

describe("when the apps tour shows", () => {
  it("shows nothing when the server says the person has seen it", async () => {
    const { tour, unmount } = mount({ show: null });
    await promiseSteps();
    expect([server.asks, tour().running.value]).toEqual([1, false]);
    unmount();
  });

  it("walks the whole tour when the server says welcome", async () => {
    const { tour, unmount } = mount({ show: "welcome" });
    await promiseSteps();
    expect([tour().running.value, tour().offering.value, tour().step.value.id]).toEqual([true, false, "what"]);
    unmount();
  });

  it("asks first when the server says what's new", async () => {
    const { tour, unmount } = mount({ show: "whats_new" });
    await promiseSteps();
    expect([tour().running.value, tour().offering.value]).toEqual([true, true]);
    unmount();
  });

  it("doesn't ask the server while the welcome chat's script runs", async () => {
    const { unmount } = mount({ show: "welcome", welcomeStep: "connect" });
    await promiseSteps();
    expect(server.asks).toBe(0);
    unmount();
  });

  it("asks the server while the welcome chat only waits to nudge about Gmail, its script said", async () => {
    const { tour, unmount } = mount({ show: "welcome", welcomeStep: "await-nudge" });
    await promiseSteps();
    expect([server.asks, tour().running.value]).toEqual([1, true]);
    unmount();
  });

  it("asks the server once the welcome chat's script ends", async () => {
    const { props, tour, unmount } = mount({ show: "welcome", welcomeStep: "settle" });
    await promiseSteps();
    props.welcomeStep = "";
    await promiseSteps();
    expect([server.asks, tour().running.value]).toEqual([1, true]);
    unmount();
  });

  it("asks again when a welcome chat's script ends after the server first said nothing", async () => {
    const { props, tour, unmount } = mount({ show: null });
    await promiseSteps();
    props.welcomeStep = "connect";
    await promiseSteps();
    server.show = "welcome";
    props.welcomeStep = "await-nudge";
    await promiseSteps();
    expect([server.asks, tour().running.value]).toEqual([2, true]);
    unmount();
  });

  it("draws no card while another dialog holds the page, the what's new tour waiting under it", async () => {
    const { tour, drawn, unmount } = mount({ show: "whats_new", dialog: true });
    await promiseSteps();
    expect([tour().running.value, tour().offering.value, drawn()]).toEqual([true, true, false]);
    unmount();
  });

  it("draws its first card once that dialog closes", async () => {
    const { drawn, unmount } = mount({ show: "whats_new", dialog: true });
    await promiseSteps();
    dialogs.open.value = false;
    await promiseSteps();
    expect(drawn()).toBe(true);
    unmount();
  });

  it("replays from Help without asking the server", async () => {
    const { tour, unmount } = mount({ show: null });
    await promiseSteps();
    replayAppsTour();
    await promiseSteps();
    expect([server.asks, tour().running.value, tour().mode.value]).toEqual([1, true, "replay"]);
    unmount();
  });

  it("replays from the help page's link and takes the link's word out of the address", async () => {
    const { tour, unmount } = mount({ show: null, query: { chat: "7", tour: "apps" } });
    await promiseSteps();
    expect([server.asks, tour().mode.value, address.replaced]).toEqual([0, "replay", [{ query: { chat: "7" } }]]);
    unmount();
  });

  it("names Calendar's bot on its card when the home's bots arrive after the tour started", async () => {
    const calendar = { slug: "calendar", name: "Calendar", templateKey: "calendar", liveVersionId: "1", botId: "9" };
    const { props, tour, unmount } = mount({ show: "welcome", apps: [calendar] });
    await promiseSteps();
    props.bots = [{ id: "9", name: "Planner" }];
    // Past What an app is, One of many and Open Calendar, to Ask Planner.
    for (let step = 0; step < 3; step += 1) tour().act("skipStep");
    await promiseSteps();
    expect([tour().step.value.id, tour().card.value.title]).toEqual(["ask", "Ask Planner"]);
    unmount();
  });

  // The records route answers a page (its first 50): a home that already holds 50 events named as the suggestion (the
  // tour taken that many times) has the new one past that page, and the tour still sees it come.
  it("sees the suggested event come when the home already has a page of events named so", async () => {
    vi.useFakeTimers();
    try {
      const calendar = { slug: "calendar", name: "Calendar", templateKey: "calendar", liveVersionId: "1", botId: "9" };
      const { props, tour, unmount } = mount({ show: "welcome", apps: [calendar] });
      const page = Array.from({ length: 50 }, (_, index) => ({ id: String(index + 1) }));
      home.events = { records: page, total: 50 };
      props.chat = { id: "c1", bots: [{ name: "Planner" }] };
      props.messages = [{ id: "m1", role: "bot", authorBotId: "9", body: { text: "Hi" } }];
      await promiseSteps();
      // Past What an app is, One of many, Open Calendar and Ask Planner, to the message from the chat.
      for (let step = 0; step < 4; step += 1) tour().act("skipStep");
      await promiseSteps();
      props.messages = [...props.messages, { id: "m2", role: "user", authorUserId: "u1", body: { text: "Add lunch" } }];
      await vi.advanceTimersByTimeAsync(250);
      home.events = { records: page, total: 51 };
      await vi.advanceTimersByTimeAsync(5000);
      expect(`${tour().step.value.id}/${tour().stage.value}`).toBe("chat/done");
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
