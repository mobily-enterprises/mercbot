import { h } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { promiseSteps } from "./settle.js";
import { PLACE_ALERT, buttonNamed, elements, keepsFocus, rendered } from "./ssrRendered.js";
import { whenText } from "../../src/components/apps/appRuntime.js";

// Proposing an app to BotApps (D-300): App details offer it only when the app payload says this person may
// (`canPropose`), and the dialog says what kind of proposal it is, refuses a description shorter than a sentence before
// sending, sends the description and shows where to follow it, lists the problems a 422 names, and shows the JSON the
// preview answered. The apps routes are stand-ins; the dialog's frame shows its title, body and actions in place.
const api = vi.hoisted(() => ({ sent: [], previews: 0, preview: null, previewRefusal: null, answer: null, refusal: null }));
// v-pending marks its button unavailable as the page draws it in the browser; here, as the server renders it.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: { getSSRProps: ({ value }) => (value ? { "aria-disabled": "true" } : {}) } }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/AppLogic.vue", () => ({ default: { name: "AppLogic", render: () => null } }));
vi.mock("../../src/components/apps/AppsActivity.vue", () => ({ default: { name: "AppsActivity", render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: {
    props: ["open", "title"],
    setup: (props, { slots }) => () => (props.open ? h("div", { "data-frame": props.title }, [slots.default?.(), slots.actions?.()]) : null)
  }
}));
// The apps routes are stand-ins; what a refusal says is appsApi's own errorText.
vi.mock("../../src/components/apps/appsApi.js", async (importOriginal) => ({
  errorText: (await importOriginal()).errorText,
  appsApi: {
    versions: async () => ({ versions: [], more: false }),
    tables: async () => ({ tables: [] }),
    list: async () => ({ apps: [], pins: [] }),
    proposalPreview: async () => {
      api.previews += 1;
      if (api.previewRefusal) throw api.previewRefusal;
      return api.preview;
    },
    proposeApp: async (slug, description) => {
      api.sent.push([slug, description]);
      if (api.refusal) throw api.refusal;
      return api.answer;
    }
  }
}));
const { buildHttpError } = await import("@jskit-ai/http-runtime/client");
const { default: AppDetailsPanel } = await import("../../src/components/apps/AppDetailsPanel.vue");
const { default: AppProposeDialog } = await import("../../src/components/apps/AppProposeDialog.vue");

const shopping = { id: "1", slug: "shopping", name: "Our shopping", kind: "app", templateKey: "shopping-list" };
const improvement = { template: { key: "shopping-list", name: "Shopping list", screens: { home: { title: "Home" } } }, kind: "improvement", improves: "shopping-list" };
const loaded = { app: shopping, definition: { screens: {} }, version: { number: 1 }, canManage: true };
const DESCRIPTION = "Adds a Bought today list and sorts the rest by aisle.";
const PULL = "https://github.com/mobily-enterprises/mercbot-botapps/pull/12";
/** A refusal as JSKIT's client throws it, from the server's answer `{ error, code, params }`. */
const refused = (status, code, words, params = {}) => buildHttpError({ status }, { error: words, code, params });
/** A read that never answers, so the test sees the dialog while it waits. */
const waiting = () => new Promise(() => {});

beforeEach(() => {
  Object.assign(api, { sent: [], previews: 0, preview: improvement, previewRefusal: null, answer: null, refusal: null });
});

/** The dialog for `app`, once the preview is in and `steps` has done what the person would. */
function dialog(app, steps = () => {}) {
  return rendered(AppProposeDialog, { app }, async (setup) => {
    await promiseSteps();
    expect(setup.preview).not.toBe(null);
    await steps(setup);
  });
}

describe("the Propose to BotApps row in App details", () => {
  it("shows only when the app's details say this person may propose it", async () => {
    const may = await rendered(AppDetailsPanel, { loaded: { ...loaded, canPropose: true, proposal: null }, home: "casa" });
    const mayNot = await rendered(AppDetailsPanel, { loaded: { ...loaded, canPropose: false, proposal: null }, home: "casa" });
    expect([may.html.includes("data-testid=\"app-propose\""), mayNot.html.includes("data-testid=\"app-propose\"")]).toEqual([true, false]);
    expect([may.text.includes("Propose to BotApps"), mayNot.text.includes("Propose to BotApps")]).toEqual([true, false]);
  });

  it("links its latest proposal on GitHub in a new tab", async () => {
    const proposal = { url: "https://github.com/mobily-enterprises/mercbot-botapps/pull/7", at: "2026-12-10T09:30:00.000Z" };
    const { html } = await rendered(AppDetailsPanel, { loaded: { ...loaded, canPropose: true, proposal }, home: "casa" });
    expect(html).toContain("<a href=\"https://github.com/mobily-enterprises/mercbot-botapps/pull/7\" target=\"_blank\" rel=\"noopener\">See it on GitHub</a>");
  });

  it("says when it was last proposed", async () => {
    const proposal = { url: "https://github.com/mobily-enterprises/mercbot-botapps/pull/7", at: "2026-12-10T09:30:00.000Z" };
    const { text } = await rendered(AppDetailsPanel, { loaded: { ...loaded, canPropose: true, proposal }, home: "casa" });
    expect(text).toContain(`Proposed ${whenText(proposal.at)} See it on GitHub`);
  });

  it("shows the proposal the dialog has just sent", async () => {
    const at = "2026-12-12T10:00:00.000Z";
    const { html } = await rendered(AppDetailsPanel, { loaded: { ...loaded, canPropose: true, proposal: null }, home: "casa" }, (setup) => {
      setup.proposed({ url: PULL, at });
    });
    expect(html).toContain(`<a href="${PULL}" target="_blank" rel="noopener">See it on GitHub</a>`);
  });
});

describe("the Propose dialog", () => {
  it("says an app made from a ready-made app is an improved version of it, by its template's name", async () => {
    const { text } = await dialog(shopping);
    expect(text.startsWith("An improved version of Shopping list ")).toBe(true);
  });

  it("says an app of the home's own is a new ready-made app", async () => {
    api.preview = { template: { key: "chores", name: "Chores" }, kind: "new", improves: null };
    const { html } = await dialog({ slug: "chores", name: "Chores", templateKey: null });
    expect(html).toContain("<p class=\"app-propose__kind\" data-testid=\"app-propose-kind\">A new ready-made app</p>");
  });

  it("refuses a description shorter than a sentence in place, sending nothing", async () => {
    const { text, setup } = await dialog(shopping, async (setup) => {
      setup.description = "Better list";
      await setup.send();
    });
    expect(api.sent).toEqual([]);
    expect(setup.descriptionProblem).toBe("Say what the app does or what you changed, in at least a sentence.");
    expect(text).toContain("Say what the app does or what you changed, in at least a sentence.");
  });

  it("sends the description, trimmed, and shows where to follow it on GitHub", async () => {
    api.answer = { url: PULL, number: 12 };
    const proposed = [];
    const { html, text } = await rendered(AppProposeDialog, { app: shopping, onProposed: (latest) => proposed.push(latest.url) }, async (setup) => {
      setup.description = `  ${DESCRIPTION}  `;
      await setup.send();
    });
    expect(api.sent).toEqual([["shopping", DESCRIPTION]]);
    expect(proposed).toEqual([PULL]);
    expect(text).toContain("Sent. You can follow it on GitHub. See it on GitHub");
    expect(html).toContain(`<a href="${PULL}" target="_blank" rel="noopener">See it on GitHub</a>`);
  });

  it("says plainly when this copy only logged the proposal, with no link and nothing for the details row", async () => {
    api.answer = { logged: true };
    const proposed = [];
    const { html, text } = await rendered(AppProposeDialog, { app: shopping, onProposed: (latest) => proposed.push(latest) }, async (setup) => {
      setup.description = DESCRIPTION;
      await setup.send();
    });
    expect(api.sent).toEqual([["shopping", DESCRIPTION]]);
    expect(proposed).toEqual([]);
    expect(text).toContain("Logged, not sent: this copy of Mercbot sends proposals only in production.");
    expect([text.includes("See it on GitHub"), html.includes("github.com")]).toEqual([false, false]);
  });

  it("lists the problems a 422 names, with Ask the Builder to fix it", async () => {
    const problems = [
      { where: "the app", message: "It needs a description." },
      { where: "script \"total\"", message: "Its tests fail." }
    ];
    api.refusal = refused(422, "apps_propose_problems", "This app can't be proposed yet: It needs a description.", { problems });
    const asked = [];
    const { html, setup } = await rendered(AppProposeDialog, { app: shopping, onAsk: (about) => asked.push(about) }, async (setup) => {
      setup.description = DESCRIPTION;
      await setup.send();
    });
    const items = [...html.matchAll(/<li>([^<]*)<\/li>/gu)].map(([, item]) => item);
    expect(items).toEqual(["It needs a description.", "script \"total\": Its tests fail."]);
    expect(html).toContain("Ask the Builder to fix it");
    setup.askBuilder();
    expect(asked).toEqual(["what stops proposing it to BotApps: It needs a description; script \"total\": Its tests fail. "]);
  });

  it("says that only the app's design goes, none of the records", async () => {
    const { text } = await dialog(shopping);
    expect(text).toContain("Only the app's design goes: its screens, tables, scripts and their tests. None of your records.");
  });

  it("names no template key while what's sent is still being read", async () => {
    api.preview = waiting();
    const { html } = await rendered(AppProposeDialog, { app: shopping });
    expect(html).toContain("<p class=\"app-propose__kind\" data-testid=\"app-propose-kind\">An improved version of a ready-made app</p>");
  });

  it("shows the shape of what's sent while it's read", async () => {
    api.preview = waiting();
    const { html } = await rendered(AppProposeDialog, { app: shopping });
    expect([html.includes("v-skeleton-loader"), html.includes("app-propose__json")]).toEqual([true, false]);
  });

  it("says in place, in the server's words, when what's sent couldn't be read, with Try again", async () => {
    api.previewRefusal = refused(409, "apps_propose_unpublished", "Publish the app first: only a published app can be proposed.");
    const { html, text } = await rendered(AppProposeDialog, { app: shopping }, async (setup) => {
      await promiseSteps();
      expect(setup.previewProblem).not.toBe("");
    });
    expect(html).toMatch(PLACE_ALERT);
    expect(text).toContain("Publish the app first: only a published app can be proposed. Try again");
  });

  it("reads what's sent again on Try again", async () => {
    api.previewRefusal = refused(503, "unavailable", "The apps service is busy.");
    const { html } = await rendered(AppProposeDialog, { app: shopping }, async (setup) => {
      await promiseSteps();
      expect(setup.previewProblem).not.toBe("");
      api.previewRefusal = null;
      await setup.readPreview();
    });
    expect([api.previews, html.includes("app-propose__json"), html.includes("The apps service is busy.")]).toEqual([2, true, false]);
  });

  it("refuses a description over 4000 characters in place, sending nothing, and counts it", async () => {
    const { text } = await dialog(shopping, async (setup) => {
      setup.description = "a".repeat(4001);
      await setup.send();
    });
    expect(api.sent).toEqual([]);
    expect(text).toContain("Say what the app does or what you changed in at most 4000 characters. 4001 / 4000");
  });

  it("keeps Send focusable, marked unavailable, saying Sending… while it sends", async () => {
    api.answer = waiting();
    const { html } = await dialog(shopping, (setup) => {
      setup.description = DESCRIPTION;
      setup.send();
    });
    expect(keepsFocus(buttonNamed(html, "Sending…"))).toEqual(["enabled", "true"]);
  });

  it("says the server's refusal of the description under it", async () => {
    api.refusal = refused(400, "apps_propose_description", "Say what the app does or what you changed, in at least a sentence.");
    const { setup } = await dialog(shopping, async (setup) => {
      setup.description = DESCRIPTION;
      await setup.send();
    });
    expect([setup.descriptionProblem, setup.refusal]).toEqual(["Say what the app does or what you changed, in at least a sentence.", ""]);
  });

  it("says any other refusal in place in the server's words", async () => {
    api.refusal = refused(502, "apps_propose_failed", "BotApps couldn't take the proposal just now. Try again later.");
    const { html, text } = await dialog(shopping, async (setup) => {
      setup.description = DESCRIPTION;
      await setup.send();
    });
    expect(html).toMatch(PLACE_ALERT);
    expect(text).toContain("BotApps couldn't take the proposal just now. Try again later. See exactly what's sent");
  });

  it("names the box of what's sent, which takes the focus so it can scroll", async () => {
    const { html } = await dialog(shopping);
    expect(elements(html, /^<pre /u).map(({ role, tabindex, "aria-label": name }) => ({ role, tabindex, name }))).toEqual([{ role: "region", tabindex: "0", name: "What's sent" }]);
  });

  it("shows the JSON the preview answered", async () => {
    const { html } = await dialog(shopping);
    const shown = html.match(/<pre class="app-propose__json"[^>]*>([\s\S]*?)<\/pre>/u)?.[1];
    expect(shown).toBe(JSON.stringify(improvement.template, null, 2));
  });
});
