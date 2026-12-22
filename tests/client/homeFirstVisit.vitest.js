import { h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A person's first visit to a home (src/pages/w/[workspaceSlug]/index.vue, plan 4.1): with no chats yet, their welcome
// chat is made, then the intro slides when this is their first home (D-36), then Mercbot's face for two seconds, then
// the shell on the welcome chat; someone with another home goes from the welcome chat straight to Mercbot's face. When
// the chats can't be read on the way to the shell, the page says so, with Try again. The chat and homes routes are
// stand-ins: the list answers `world.chats` (failing while `world.listFailures` is above 0), the welcome route makes
// the welcome chat; the intro, the shell and Mercbot's face are stand-ins that say what they show. The two seconds pass
// on a moved clock. As the page opens, a home whose apps' time zone nobody chose takes an owner's or admin's (D-140): the
// apps' and the account's routes are stand-ins too (`world.theme`, `world.zonesSet`), the account's zone already chosen.
const world = vi.hoisted(() => ({ chats: [], homes: [], listFailures: 0, lists: 0, welcomed: 0, kept: {}, setup: null, theme: null, themeReads: 0, zonesSet: [] }));
vi.mock("@/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    async list() {
      world.lists += 1;
      if (world.listFailures > 0) {
        world.listFailures -= 1;
        throw Object.assign(new Error("Network request failed."), { status: 0 });
      }
      return { chats: world.chats, sections: [], archivedCount: 0 };
    },
    async welcome() {
      world.welcomed += 1;
      world.chats = [{ id: "1", kind: "direct", title: "Mercbot" }];
    }
  }
}));
vi.mock("@/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ load: async () => world.homes }) }));
vi.mock("@/components/apps/appsApi.js", () => ({
  appsApi: {
    async theme() {
      world.themeReads += 1;
      return world.theme;
    },
    async setTimeZone(timeZone, options) {
      world.zonesSet.push([timeZone, options]);
      return { timeZone };
    }
  }
}));
vi.mock("@/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: { settings: async () => ({ data: { attributes: { preferences: { timeZone: "Europe/Rome" } } } }) }
}));
vi.mock("@/components/mercbot/MercbotShell.vue", () => ({
  default: { props: ["initialChats", "initialSections", "initialArchivedCount"], setup: (props) => () => h("div", `The shell on ${props.initialChats.map((chat) => chat.title).join(", ")}`) }
}));
vi.mock("@/components/mercbot/MercbotIntro.vue", () => ({ default: { name: "MercbotIntro", emits: ["finish"], render: () => h("div", "The intro slides") } }));
vi.mock("@/components/mercbot/MercbotAvatar.vue", () => ({
  default: { props: ["bot", "size"], setup: (props) => () => h("span", `${props.bot.name}'s face, ${props.bot.shape} ${props.bot.color}, ${props.size}px`) }
}));
const { default: HomePage } = await import("../../src/pages/w/[workspaceSlug]/index.vue");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");

const ROSSI = { id: "1", slug: "rossi", name: "Rossi" };
const BRUNI = { id: "2", slug: "bruni", name: "Bruni" };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.assign(world, { chats: [], homes: [], listFailures: 0, lists: 0, welcomed: 0, kept: {}, setup: null, theme: null, themeReads: 0, zonesSet: [] });
  Object.assign(shellPreferences, { homeZonesChecked: {}, accountZoneChecked: false });
});

/**
 * The home's page as the person sees it once `drive` has done what its opening (onMounted's load) and the clock would:
 * its words. The intro's and the loading look's props are kept in `world.kept`, the page's own state in `world.setup`.
 * @param {(setup: Record<string, any>) => unknown} drive
 */
async function drawn(drive) {
  const page = await renderedWithPresses(HomePage, {}, {
    drive: (setup) => {
      world.setup = setup;
      return drive(setup);
    },
    vuetify: false
  });
  for (const { name, given } of page.drawn) {
    if (name === "MercbotIntro") world.kept.intro = given;
    if (name === "MercbotShellLoading") world.kept.loading = given;
  }
  return page.text;
}

describe("a person's first visit to their first home", () => {
  it("makes their welcome chat, then shows the intro slides", async () => {
    world.homes = [ROSSI];
    expect([await drawn((setup) => setup.load()), world.welcomed]).toEqual(["The intro slides", 1]);
  });

  it("goes on to Mercbot's face when the slides finish", async () => {
    vi.useFakeTimers();
    world.homes = [ROSSI];
    await drawn((setup) => setup.load());
    world.kept.intro.onFinish();
    expect(world.setup.phase).toBe("transition");
  });

  it("shows Mercbot's face after the slides until two seconds have passed", async () => {
    vi.useFakeTimers();
    world.homes = [ROSSI];
    // What the slides' finish runs (the test above).
    const text = await drawn(async (setup) => {
      await setup.load();
      void setup.enter();
      await vi.advanceTimersByTimeAsync(1999);
    });
    expect(text).toBe("Mercbot's face, mercbot #FD690F, 74px");
  });

  it("opens the shell on the welcome chat once Mercbot's face has shown for two seconds", async () => {
    vi.useFakeTimers();
    world.homes = [ROSSI];
    const text = await drawn(async (setup) => {
      await setup.load();
      void setup.enter();
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect([text, world.lists, world.welcomed]).toEqual(["The shell on Mercbot", 2, 1]);
  });
});

describe("a person's first visit to a home when they have another", () => {
  it("makes their welcome chat and shows Mercbot's face, with no intro slides", async () => {
    vi.useFakeTimers();
    world.homes = [ROSSI, BRUNI];
    const text = await drawn(async (setup) => {
      void setup.load();
      await vi.advanceTimersByTimeAsync(1999);
    });
    expect([text, world.welcomed, world.kept.intro]).toEqual(["Mercbot's face, mercbot #FD690F, 74px", 1, undefined]);
  });

  it("opens the shell on the welcome chat once Mercbot's face has shown for two seconds", async () => {
    vi.useFakeTimers();
    world.homes = [ROSSI, BRUNI];
    const text = await drawn(async (setup) => {
      void setup.load();
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text).toBe("The shell on Mercbot");
  });
});

describe("a visit to a home where the person has chats", () => {
  it("opens the shell on them, with no welcome chat made", async () => {
    Object.assign(world, { homes: [ROSSI], chats: [{ id: "9", kind: "public", title: "Shopping" }] });
    expect([await drawn((setup) => setup.load()), world.welcomed]).toEqual(["The shell on Shopping", 0]);
  });
});

describe("a first visit whose chats can't be read on the way to the shell", () => {
  /** The page after the slides, its read of the chats failing. */
  const failedAfterSlides = () => drawn(async (setup) => {
    await setup.load();
    world.listFailures = 1;
    await setup.enter();
  });

  it("says Mercbot couldn't load your chats, with Try again, in place of Mercbot's face", async () => {
    vi.useFakeTimers();
    world.homes = [ROSSI];
    expect(await failedAfterSlides()).toBe("Your chats didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again");
  });

  it("reads the chats again on Try again and opens the shell, with no second welcome chat", async () => {
    vi.useFakeTimers();
    world.homes = [ROSSI];
    await failedAfterSlides();
    await world.kept.loading.onRetry();
    expect([world.setup.phase, world.setup.chats, world.lists, world.welcomed]).toEqual(["shell", [{ id: "1", kind: "direct", title: "Mercbot" }], 3, 1]);
  });
});

describe("a home's apps' time zone as its page opens", () => {
  /** The page opened in Rossi by someone whose browser is in Perth, once the apps' theme has answered. */
  async function openedInPerth(theme) {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Australia/Perth" });
    Object.assign(world, { homes: [ROSSI], chats: [{ id: "9", kind: "public", title: "Shopping" }], theme });
    setCurrentHome("rossi");
    const page = bareMount(HomePage);
    await vi.waitFor(() => expect(world.themeReads).toBe(1));
    await nextTurn();
    page.unmount();
  }

  it("is set from an owner's browser when nobody chose one, unless someone has by the time it arrives", async () => {
    await openedInPerth({ timeZone: "UTC", timeZoneChosen: false, canManage: true });
    expect(world.zonesSet).toEqual([["Australia/Perth", { unlessChosen: true }]]);
  });

  it("is left unchosen by a member's page", async () => {
    await openedInPerth({ timeZone: "UTC", timeZoneChosen: false, canManage: false });
    expect(world.zonesSet).toEqual([]);
  });
});
