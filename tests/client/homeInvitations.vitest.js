import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { buttonNamed, elements, keepsFocus, rendered, textOf } from "./ssrRendered.js";
import { buildHttpError } from "@jskit-ai/http-runtime/client";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";

// Invitations shown in the app: a copy that turns invitations on (config/extensions.js) lists, in the home switcher, each
// home that invited the signed-in person, with Accept and Reject, and says so on the switcher and on a phone's drawer
// button until each is answered. The list and the answers are JSKIT's routes (GET /api/workspace/invitations/pending,
// POST /api/workspace/invitations/redeem), here a stand-in that records each call and answers as the server would;
// there's no DOM, so the page's focus is a stand-in document's.
const world = vi.hoisted(() => ({ calls: [], pending: [], redeem: null, pushed: [], focused: [] }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      world.calls.push([options.method || "GET", url, options.body ?? null]);
      if (url === "/api/workspace/invitations/pending") {
        return { data: { type: "workspace-pending-invitations", id: "7", attributes: { pendingInvites: world.pending } } };
      }
      if (url === "/api/workspace/invitations/redeem") return world.redeem(options.body.data.attributes);
      if (url === "/api/workspaces") {
        return { data: [
          { id: "1", attributes: { slug: "casa", name: "Sam's home", roleSid: "owner" } },
          ...(world.joined ? [{ id: "4", attributes: { slug: "tony", name: "Tonymobily's home", roleSid: "admin" } }] : [])
        ] };
      }
      throw new Error(`No stand-in for ${url}`);
    }
  })
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { params }) => `/w/${params.workspaceSlug}${path === "/" ? "" : path}` })
}));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: async (path) => world.pushed.push(path) }) }));
vi.mock("../../src/components/mercbot/MercbotNewHomeDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", () => ({ default: { render: () => null } }));

const { config } = await import("../../config/public.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { useHomes, useInvitations } = await import("../../src/components/mercbot/homesApi.js");
const { default: MercbotHomeSwitcher } = await import("../../src/components/mercbot/MercbotHomeSwitcher.vue");
const { default: MercbotHomeInvitations } = await import("../../src/components/mercbot/MercbotHomeInvitations.vue");
const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");
const { useChatEvents } = await import("../../src/components/mercbot/useChatEvents.js");

/** An invitation as JSKIT's pending route lists it (workspacePendingInvitationsService mapPendingInvite). */
const invite = (id, slug, name, roleSid = "member") => ({
  id, workspaceId: `${id}0`, workspaceSlug: slug, workspaceName: name, workspaceAvatarUrl: "", roleSid,
  roleLabel: roleSid === "admin" ? "Admin" : "Member", status: "pending", expiresAt: "2026-12-13T09:00:00.000Z", token: `token-${id}`
});
const TONY = invite("2", "tony", "Tonymobily's home", "admin");
const SHOP = invite("3", "shop", "Corner shop");
/**
 * A refusal as JSKIT's HTTP client throws it (http-runtime buildHttpError) from the JSON:API errors document Mercbot's
 * server answers a refused redeem with, as its server tests saw them.
 */
const refused = (status, code, title) => buildHttpError({ status }, { errors: [{ status: String(status), code, title }] });
const redeemCalls = () => world.calls.filter(([, url]) => url === "/api/workspace/invitations/redeem");

beforeEach(async () => {
  Object.assign(world, { calls: [], pending: [TONY, SHOP], pushed: [], focused: [], joined: false });
  world.redeem = async ({ decision }) => {
    world.joined = decision === "accept";
    world.pending = world.pending.slice(1);
    return { data: { type: "workspace-invitation-decisions", id: "7", attributes: { decision: decision === "accept" ? "accepted" : "refused" } } };
  };
  config.workspaceInvitations.enabled = true;
  setCurrentHome("casa");
  vi.stubGlobal("document", {
    getElementById: (id) => ({ focus: () => world.focused.push(id) }),
    addEventListener: () => {},
    removeEventListener: () => {},
    visibilityState: "visible"
  });
  await useHomes().load({ fresh: true });
  await useInvitations().loadInvitations();
  world.calls = [];
});
afterEach(() => {
  config.workspaceInvitations.enabled = false;
});

/** The switcher mounted with its whole life, its pending invitations read. */
async function switcher(props = {}) {
  const mounted = bareMount(MercbotHomeSwitcher, props);
  await promiseSteps();
  return mounted;
}

/** Which control a focus went to: an invitation's button, a home in the list or the switcher itself. */
const focusedOn = () => world.focused.map((id) => id.replace(/^.*?-(invitation-\d+-\w+|home-\d+|activator)$/u, "$1"));

describe("the home switcher's invitations", () => {
  it("reads the person's pending invitations from JSKIT's route, each with its home and role", async () => {
    world.pending = [TONY, SHOP];
    const { invitations, loadInvitations } = useInvitations();
    await loadInvitations();
    expect(world.calls).toEqual([["GET", "/api/workspace/invitations/pending", null]]);
    expect(invitations.value).toEqual([
      { id: "2", token: "token-2", slug: "tony", name: "Tonymobily's home", role: "admin" },
      { id: "3", token: "token-3", slug: "shop", name: "Corner shop", role: "member" }
    ]);
  });

  it("lists each pending invitation with Accept and Reject named for its home", async () => {
    const { invitations } = useInvitations();
    const { html, text } = await rendered(MercbotHomeInvitations, { invitations: invitations.value, answering: null, refusals: {}, idPrefix: "s" });
    expect(text).toBe("T Tonymobily's home Invited you as Admin Reject Accept C Corner shop Invited you as Member Reject Accept");
    expect(elements(html, /<button/u).map((button) => [button["aria-label"], button.id])).toEqual([
      ["Reject the invitation to Tonymobily's home", "s-invitation-2-reject"],
      ["Accept the invitation to Tonymobily's home", "s-invitation-2-accept"],
      ["Reject the invitation to Corner shop", "s-invitation-3-reject"],
      ["Accept the invitation to Corner shop", "s-invitation-3-accept"]
    ]);
    expect(elements(html, /<ul/u).map((list) => list["aria-label"])).toEqual(["Invitations"]);
  });

  it("Accept sends accept with the invitation's token, then switches to its home with the role it was given", async () => {
    const menu = await switcher();
    world.calls = [];
    menu.setup.setOpen(true);
    await promiseSteps();
    world.calls = [];
    await menu.setup.answer(useInvitations().invitations.value[0], "accept");
    expect(redeemCalls()).toEqual([[
      "POST", "/api/workspace/invitations/redeem",
      { data: { type: "workspace-invitation-decisions", attributes: { token: "token-2", decision: "accept" } } }
    ]]);
    expect(world.pushed).toEqual(["/w/tony"]);
    expect(menu.setup.open).toBe(false);
    expect(useHomes().homes.value.map((home) => [home.slug, home.role])).toEqual([["casa", "owner"], ["tony", "admin"]]);
    expect(useInvitations().invitations.value.map((entry) => entry.name)).toEqual(["Corner shop"]);
    menu.unmount();
  });

  it("Reject sends refuse with the invitation's token, and its entry goes while the menu stays open", async () => {
    const menu = await switcher();
    menu.setup.setOpen(true);
    await promiseSteps();
    world.calls = [];
    await menu.setup.answer(useInvitations().invitations.value[0], "refuse");
    expect(redeemCalls()).toEqual([[
      "POST", "/api/workspace/invitations/redeem",
      { data: { type: "workspace-invitation-decisions", attributes: { token: "token-2", decision: "refuse" } } }
    ]]);
    expect(useInvitations().invitations.value.map((entry) => entry.name)).toEqual(["Corner shop"]);
    expect([world.pushed, menu.setup.open]).toEqual([[], true]);
    menu.unmount();
  });

  const REFUSALS = [
    [404, "workspaces.invite.invitationNotFoundOrHandled", "Invitation not found or already handled."],
    [403, "workspaces.invite.emailMismatchUser", "Invitation email does not match authenticated user."],
    [409, "workspaces.invite.expired", "Invitation has expired."]
  ];
  for (const [status, code, title] of REFUSALS) {
    it(`shows the server's words beside the invitation it refused (${status} ${code}), and its buttons come back`, async () => {
      world.redeem = async () => { throw refused(status, code, title); };
      const menu = await switcher();
      await menu.setup.answer(useInvitations().invitations.value[1], "accept");
      expect(menu.setup.refusals).toEqual({ "token-3": title });
      expect([world.pushed, useInvitations().answering.value]).toEqual([[], null]);
      const { html, text } = await rendered(MercbotHomeInvitations, {
        invitations: useInvitations().invitations.value, answering: null, refusals: menu.setup.refusals, idPrefix: "s"
      });
      expect(text).toBe(`T Tonymobily's home Invited you as Admin Reject Accept C Corner shop Invited you as Member ${title} Reject Accept`);
      expect(elements(html, /role="alert"/u).length).toBe(1);
      expect(keepsFocus(elements(html, /id="s-invitation-3-accept"/u)[0] || null)).toEqual(["enabled", undefined]);
      menu.unmount();
    });
  }

  it("sends one answer however often its button is pressed while the first is on its way", async () => {
    let answer = null;
    world.redeem = () => new Promise((resolve) => { answer = resolve; });
    const menu = await switcher();
    const first = useInvitations().invitations.value[0];
    const pressed = menu.setup.answer(first, "accept");
    menu.setup.answer(first, "accept");
    menu.setup.answer(first, "refuse");
    menu.setup.answer(useInvitations().invitations.value[1], "accept");
    expect(redeemCalls().length).toBe(1);
    const { html } = await rendered(MercbotHomeInvitations, {
      invitations: useInvitations().invitations.value, answering: useInvitations().answering.value, refusals: {}, idPrefix: "s"
    });
    expect(keepsFocus(buttonNamed(html, "Accepting…"))).toEqual(["enabled", "true"]);
    expect(keepsFocus(elements(html, /id="s-invitation-2-reject"/u)[0])).toEqual(["enabled", "true"]);
    answer({ data: { type: "workspace-invitation-decisions", id: "7", attributes: { decision: "accepted" } } });
    await pressed;
    expect(redeemCalls().length).toBe(1);
    menu.unmount();
  });
});

describe("telling the person they're invited", () => {
  /** The switcher's activator as drawn: its description's words and whether it has its dot. */
  async function activator(props = {}) {
    const { html } = await rendered(MercbotHomeSwitcher, props);
    const button = elements(html, /class="mb-home[\s"]/u)[0];
    const described = button["aria-describedby"];
    const description = described ? textOf(new RegExp(`id="${described}"[^>]*>([^<]*)<`, "u").exec(html)?.[1]) : "";
    return { description, dot: html.includes("mb-home__invited-dot"), label: button["aria-label"] };
  }

  it("names the home that invited them on the switcher, with a dot, expanded and as a rail", async () => {
    world.pending = [TONY];
    await useInvitations().loadInvitations();
    expect(useInvitations().line.value).toBe("Tonymobily's home invited you");
    expect(await activator()).toEqual({ description: "Tonymobily's home invited you", dot: true, label: "Home: Sam's home. Switch home" });
    expect(await activator({ rail: true })).toEqual({ description: "Tonymobily's home invited you", dot: true, label: "Home: Sam's home. Switch home" });
  });

  it("counts the homes when two or more invited them", async () => {
    expect(useInvitations().line.value).toBe("2 homes invited you");
    expect(await activator()).toEqual({ description: "2 homes invited you", dot: true, label: "Home: Sam's home. Switch home" });
  });

  it("says nothing once no invitation is left", async () => {
    world.pending = [];
    await useInvitations().loadInvitations();
    expect(useInvitations().line.value).toBe("");
    expect(await activator()).toEqual({ description: "", dot: false, label: "Home: Sam's home. Switch home" });
  });

  it("reads and shows nothing in a copy with invitations off", async () => {
    world.pending = [];
    await useInvitations().loadInvitations();
    config.workspaceInvitations.enabled = false;
    world.pending = [TONY];
    world.calls = [];
    const menu = await switcher();
    menu.setup.setOpen(true);
    await promiseSteps();
    expect(world.calls.filter(([, url]) => url.startsWith("/api/workspace/invitations"))).toEqual([]);
    expect(useInvitations().invitations.value).toEqual([]);
    expect(await activator()).toEqual({ description: "", dot: false, label: "Home: Sam's home. Switch home" });
    menu.unmount();
  });

  it("reads them again each time the switcher opens, so one answered by its link goes", async () => {
    const menu = await switcher();
    world.pending = [SHOP];
    menu.setup.setOpen(true);
    await promiseSteps();
    expect(useInvitations().invitations.value.map((entry) => entry.name)).toEqual(["Corner shop"]);
    menu.unmount();
  });

  it("reads them again when the server says they changed, so the dot comes and goes without the menu opening", async () => {
    FakeEvents.opened = [];
    vi.stubGlobal("EventSource", FakeEvents);
    const page = bareMount({
      setup() {
        useChatEvents({
          store: { knowsChat: () => true, chatsNow: () => [], mergeChats: () => {}, messagesByChat: { value: {} }, catchUp: async () => null },
          work: { chatFromServer: () => {} },
          team: { load: async () => {} },
          onDropped: () => {}, onComputer: () => {}, onRooms: () => {}, onRoom: () => {},
          archived: { archivedCount: { value: 0 }, changed: async () => {}, counted: () => {} }
        });
        return () => null;
      }
    });
    await streamsOpened();
    expect(FakeEvents.opened.map((stream) => stream.url)).toEqual(["/api/w/casa/bot-events"]);
    world.pending = [SHOP];
    world.calls = [];
    await FakeEvents.opened[0].send("invitations", {});
    await promiseSteps();
    expect(world.calls).toEqual([["GET", "/api/workspace/invitations/pending", null]]);
    expect([useInvitations().invitations.value.map((entry) => entry.name), useInvitations().line.value]).toEqual([["Corner shop"], "Corner shop invited you"]);
    world.pending = [];
    await FakeEvents.opened[0].send("invitations", {});
    await promiseSteps();
    expect(useInvitations().line.value).toBe("");
    page.unmount();
  });

  it("names them on a phone's drawer button, with its dot, beside other chats' news", async () => {
    const CHAT = { id: "9", kind: "private", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [] };
    const panel = async (extra) => (await rendered(MercbotChatPanel, {
      chat: CHAT, phone: true, messages: [], me: "1", homeName: "Rossi family", columnWidth: 390,
      loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {}, ...extra
    })).html;
    const drawer = (html) => [/<button[^>]*aria-label="(Your chats[^"]*)"/u.exec(html)?.[1], html.includes("mb-chat__menu-dot")];
    expect(drawer(await panel({ invited: "Tonymobily's home invited you" }))).toEqual(["Your chats, Tonymobily's home invited you", true]);
    expect(drawer(await panel({ invited: "2 homes invited you", otherNews: true }))).toEqual(["Your chats, new messages, 2 homes invited you", true]);
    expect(drawer(await panel({}))).toEqual(["Your chats", false]);
  });
});

describe("focus as invitations are answered from the keyboard", () => {
  it("comes in order: the invitations first, each Reject then Accept, then the homes", async () => {
    const { html } = await rendered(MercbotHomeInvitations, { invitations: useInvitations().invitations.value, answering: null, refusals: {}, idPrefix: "s" });
    expect(elements(html, /<button/u).map((button) => button.id)).toEqual(["s-invitation-2-reject", "s-invitation-2-accept", "s-invitation-3-reject", "s-invitation-3-accept"]);
    expect(elements(html, /tabindex="-1"/u)).toEqual([]);
  });

  it("goes to the next invitation's Accept after a Reject, and to the first home after the last", async () => {
    const menu = await switcher();
    menu.setup.setOpen(true);
    await promiseSteps();
    await menu.setup.answer(useInvitations().invitations.value[0], "refuse");
    await nextTick();
    expect(focusedOn()).toEqual(["invitation-3-accept"]);
    await menu.setup.answer(useInvitations().invitations.value[0], "refuse");
    await nextTick();
    expect(focusedOn()).toEqual(["invitation-3-accept", "home-0"]);
    menu.unmount();
  });

  it("goes back to the switcher after an Accept, as the menu closes", async () => {
    const menu = await switcher();
    // The switcher's menu as it is once drawn in a browser: the switcher is its opener (MercbotMenu's opener()).
    menu.setup.switcherMenu = { opener: () => document.getElementById("s-activator") };
    menu.setup.setOpen(true);
    await promiseSteps();
    await menu.setup.answer(useInvitations().invitations.value[0], "accept");
    await nextTick();
    expect(focusedOn()).toEqual(["activator"]);
    menu.unmount();
  });
});
