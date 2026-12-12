import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";
import { promiseSteps } from "./settle.js";

// The person's homes and invitations read again (homesApi.js, D-36). News that a home's people changed (home-changed,
// useChatEvents.js) reads the person's homes again: a new role in the home open here, or being taken out of it, starts
// the page again so everything reflects it; any other change only counts the news (homeChanges) and reads the home's
// people again. And an older read of the person's invitations that answers after a newer one changes nothing. JSKIT's
// routes are a stand-in: GET /api/workspaces answers `world.homes`, and each read of the pending invitations waits for
// the test to answer it.
const world = vi.hoisted(() => ({ homes: [], invitationReads: [] }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url) {
      if (url === "/api/workspaces") return { data: world.homes.map(([id, slug, roleSid]) => ({ id, attributes: { slug, name: `Home ${slug}`, roleSid } })) };
      if (url === "/api/workspace/invitations/pending") {
        return new Promise((resolve) => world.invitationReads.push((pendingInvites) => resolve({ data: { type: "workspace-pending-invitations", id: "7", attributes: { pendingInvites } } })));
      }
      if (url.startsWith("/api/w/casa/chats")) return { chats: [], startedAt: "1", archivedCount: 0 };
      throw new Error(`No stand-in for ${url}`);
    }
  })
}));

const { config } = await import("../../config/public.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { homeChanges, useHomes, useInvitations } = await import("../../src/components/mercbot/homesApi.js");
const { useChatEvents } = await import("../../src/components/mercbot/useChatEvents.js");

const CASA_MEMBER = ["1", "casa", "member"];
const TONY = { id: "2", workspaceId: "20", workspaceSlug: "tony", workspaceName: "Tonymobily's home", roleSid: "admin", status: "pending", token: "token-2" };

beforeEach(async () => {
  setCurrentHome("casa");
  world.homes = [CASA_MEMBER];
  world.invitationReads = [];
  await useHomes().load({ fresh: true });
});
afterEach(() => {
  config.workspaceInvitations.enabled = false;
});

/** The shell's news for home casa, open as a member: the page's reloads, the people read again, and the stream. */
async function shellNews() {
  const reloads = [];
  const page = Object.assign(new EventTarget(), { location: { reload: () => reloads.push("reload") } });
  vi.stubGlobal("window", page);
  vi.stubGlobal("EventSource", FakeEvents);
  FakeEvents.opened.length = 0;
  const team = { load: async () => {}, loadPeople: vi.fn(async () => {}) };
  const shell = bareMount({
    setup() {
      useChatEvents({
        store: { knowsChat: () => true, chatsNow: () => [], mergeChats: () => {}, messagesByChat: { value: {} }, catchUp: async () => null },
        work: { chatFromServer: () => {} },
        team,
        onDropped: () => {}, onComputer: () => {}, onRooms: () => {}, onRoom: () => {},
        archived: { archivedCount: { value: 0 }, changed: async () => {}, counted: () => {} }
      });
      return () => null;
    }
  });
  await streamsOpened();
  /** The server's news that a home's people changed, the homes then answering `homes`: what the page did. */
  async function homeChanged(homes) {
    world.homes = homes;
    const counted = homeChanges.value;
    await FakeEvents.opened[0].send("home-changed", {});
    await promiseSteps();
    return { reloads, counted: homeChanges.value - counted, peopleRead: team.loadPeople.mock.calls.length };
  }
  return { homeChanged, unmount: shell.unmount };
}

describe("news that a home's people changed", () => {
  it("starts the page again when the person's role in the home open here changed", async () => {
    const news = await shellNews();
    expect(await news.homeChanged([["1", "casa", "admin"]])).toEqual({ reloads: ["reload"], counted: 0, peopleRead: 0 });
    news.unmount();
  });

  it("starts the page again when the person was taken out of the home open here", async () => {
    const news = await shellNews();
    expect(await news.homeChanged([["4", "tony", "admin"]])).toEqual({ reloads: ["reload"], counted: 0, peopleRead: 0 });
    news.unmount();
  });

  it("with the person's place here as it was, counts the news and reads the home's people again", async () => {
    const news = await shellNews();
    expect(await news.homeChanged([CASA_MEMBER, ["4", "tony", "admin"]])).toEqual({ reloads: [], counted: 1, peopleRead: 1 });
    news.unmount();
  });
});

describe("the person's invitations read again", () => {
  it("keep the newer read's answer when an older read answers after it", async () => {
    config.workspaceInvitations.enabled = true;
    const { invitations, loadInvitations } = useInvitations();
    const older = loadInvitations({ fresh: true });
    const newer = loadInvitations({ fresh: true });
    world.invitationReads[1]([]);
    await newer;
    world.invitationReads[0]([TONY]);
    await older;
    expect([world.invitationReads.length, invitations.value]).toEqual([2, []]);
  });

  it("take the newer read's answer when it comes after the older one's", async () => {
    config.workspaceInvitations.enabled = true;
    const { invitations, loadInvitations } = useInvitations();
    const older = loadInvitations({ fresh: true });
    const newer = loadInvitations({ fresh: true });
    world.invitationReads[0]([]);
    await older;
    world.invitationReads[1]([TONY]);
    await newer;
    expect(invitations.value.map((invitation) => [invitation.name, invitation.role])).toEqual([["Tonymobily's home", "admin"]]);
  });
});
