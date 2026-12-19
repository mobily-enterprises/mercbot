import { createSSRApp, defineComponent, h, reactive, shallowRef, watch } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { matchedRouteKey, routeLocationKey, routerKey } from "vue-router";
import { describe, expect, it, vi } from "vitest";
import { createMaterialVuetifyOptions, materialThemes } from "@jskit-ai/material-web/client";
import { theme } from "../../src/theme/index.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { wordsIn } from "./ssrRendered.js";

// Your account (/account and /account/<section>): Mercbot's own bar, titled Your account, over JSKIT's account settings,
// whose sections are the `settings.sections` placements, so another part adds one by placing it; the list beside the open
// section on a wide window, the list then a section on a phone. The way back to the homes is the bar's Up arrow, to
// Mercbot's start (which opens the home the person used last, or their first); on a wide window, where the list and the
// open section are one screen, the bar's close (X) in its place, which leaves that screen for the start as well.
// Stand-ins: the router, the shell's navigation (which takes Up to its target and holds the page's title and close), the
// placements and the settings' runtime (Mia Rossi's account, read already), each given where JSKIT finds it.
vi.mock("../../node_modules/@jskit-ai/users-web/src/client/composables/useAccountSettingsRuntime.js", async () => {
  const { computed, reactive: reactiveValue, ref } = await import("vue");
  return {
    useAccountSettingsRuntime: () => ({
      backNavigationTarget: computed(() => ({ href: "/", sameOrigin: true })),
      hasUnsavedEdits: ref(false),
      discardEdits: () => {},
      account: { saved: reactiveValue({ displayName: "Mia Rossi", email: "mia@example.com" }), initials: ref("MR") },
      loadingSettings: ref(false),
      refreshingSettings: ref(false),
      settingsLoadError: ref(""),
      refreshSettings: () => {},
      profile: { avatar: reactiveValue({ effectiveUrl: "" }) }
    })
  };
});

const { default: MercbotAccountPage } = await import("../../src/components/account/MercbotAccountPage.vue");
const { accountThemeColors, useAccountTheme } = await import("../../src/components/account/accountTheme.js");

/** A section's form, drawn as its words. */
const form = (words) => defineComponent({ name: "SectionForm", render: () => h("p", { class: "section-form" }, words) });
// Mercbot's own sections (src/placement.js) and Security, which another part places.
const PLACED = [
  { id: "users.account.settings.profile", order: 100, component: form("Profile form"), props: { value: "profile", title: "Profile" } },
  { id: "users.account.settings.preferences", order: 200, component: form("Preferences form"), props: { value: "preferences", title: "Preferences" } },
  { id: "another.part.security", order: 300, component: form("Security form"), props: { value: "security", title: "Security" } }
];
// The two surfaces the page leads to, as config/public.js declares them: Mercbot's start at "/" and the account's.
const CONTEXT = { surfaceConfig: { defaultSurfaceId: "start", surfacesById: { start: { id: "start", pagesRoot: "" }, account: { id: "account", pagesRoot: "account" } } } };
const placements = {
  getRevision: () => 0,
  subscribe: () => () => {},
  getContext: () => CONTEXT,
  setContext: () => CONTEXT,
  isContextPending: () => false,
  getPlacements: ({ target }) => (target === "account-settings:sections" ? PLACED : [])
};

// The list's page declares Mercbot's start as its parent, and a section's page the list (src/pages/account).
const LIST = [{ meta: { jskit: { title: "Your account", parent: { surface: "start", path: "/" } } } }];
const SECTION = [{ meta: { jskit: { title: "Your account", parent: "/" } } }];

/**
 * The page at /account/`section` (the list's page with none), on a window `width` wide. Its HTML, what it drew, where
 * Up went, where the bar's close (X) finished and the title the page gave the shell. The shell's navigation answers as
 * JSKIT's does: a page's close is the bar's while it lives, and a parent pane is in view only when a list-detail says so.
 */
async function opened({ section = "", width }) {
  const route = reactive({ path: section ? `/account/${section}` : "/account", params: section ? { section } : {}, query: {}, matched: section ? SECTION : LIST });
  const went = [];
  const finished = [];
  const title = shallowRef(null);
  const pageClose = shallowRef(null);
  const visibleParentPanes = shallowRef(0);
  const navigation = {
    trail: shallowRef([]),
    pageTitleSource: title,
    pageClose,
    visibleParentPanes,
    up: async (target) => { went.push(target); },
    finish: async (target) => { finished.push(target); },
    pageUnavailable: () => false,
    setPageTitle: (source) => { title.value = source; return () => {}; },
    setPageClose: (close) => { pageClose.value = close; return () => { pageClose.value = null; }; },
    showParentPane: () => { visibleParentPanes.value += 1; return () => { visibleParentPanes.value -= 1; }; },
    attachShell: () => () => {}
  };
  const page = await renderedWithPresses(MercbotAccountPage, {}, {
    clientWidth: width,
    provide: {
      [routerKey]: { push: async () => {}, replace: async () => {} },
      [routeLocationKey]: route,
      [matchedRouteKey]: { value: { leaveGuards: new Set(), updateGuards: new Set() } },
      "jskit.shell-web.runtime.web-placement.client": placements,
      "jskit.shell-web.runtime.navigation.client": navigation
    }
  });
  return { ...page, went, finished, title: typeof title.value === "function" ? title.value() : "" };
}

const listed = (html) => wordsIn(html, /id="settings-section-[a-z-]+-title"/u);
const forms = (html) => wordsIn(html, /class="section-form"/u);
/** Whether the list's pane shows (a pane out of view is display: none). */
const listShows = (html) => !/<section class="shell-list-detail__list" style="display:none;"/u.test(html);

describe("Your account", () => {
  it("is titled Your account in Mercbot's own bar", async () => {
    const { html } = await opened({ width: 1280 });
    expect(wordsIn(html, /<header class="mb-account-page__bar"/u)).toEqual(["Your account"]);
  });

  it("lists its sections as they are placed, one another part places among them", async () => {
    const { html } = await opened({ width: 1280 });
    expect(listed(html)).toEqual(["Profile", "Preferences", "Security"]);
  });

  it("shows the open section beside the list on a wide window", async () => {
    const { html } = await opened({ section: "preferences", width: 1280 });
    expect([listShows(html), listed(html), forms(html)]).toEqual([true, ["Profile", "Preferences", "Security"], ["Preferences form"]]);
  });

  it("shows the list alone on a phone, with no section open", async () => {
    const { html } = await opened({ width: 390 });
    expect([listShows(html), listed(html), forms(html)]).toEqual([true, ["Profile", "Preferences", "Security"], []]);
  });

  it("shows a section alone on a phone, without the list, titled by the section", async () => {
    const { html, title } = await opened({ section: "security", width: 390 });
    expect([forms(html), listShows(html), title]).toEqual([["Security form"], false, "Security"]);
  });
});

describe("the way back from Your account", () => {
  it("is the bar's Up arrow on a phone, to Mercbot's start, which opens the person's home", async () => {
    const { drawn, went } = await opened({ width: 390 });
    await pressOf(drawn, "VBtn", "Back")();
    expect(went).toEqual(["/"]);
  });

  it("is the bar's Up arrow from a section alone on a phone, to the list", async () => {
    const { drawn, went } = await opened({ section: "security", width: 390 });
    await pressOf(drawn, "VBtn", "Back")();
    expect(went).toEqual(["/account"]);
  });

  it("is the bar's close (X) beside the open section on a wide window, to Mercbot's start, with no Done", async () => {
    const { drawn, finished, went } = await opened({ section: "preferences", width: 1280 });
    await pressOf(drawn, "VBtn", "Close")();
    const done = drawn.filter((each) => each.name === "ShellPageAction");
    expect([finished, went, done]).toEqual([["/"], [], []]);
  });
});

// Your account wears the home's look (docs/ui-style.md, section 1), whichever way the person came: JSKIT themes a home
// from its colours (config/public.js workspaceSettings): white surfaces and a near-black primary; on Your account, outside any home, Vuetify's theme is otherwise the seed's, blue and lavender. The
// page wraps itself in that look, read here from the theme it names on a fresh load (light).
/** The colours of the theme the page wraps its bar and settings in. */
async function worn() {
  const { drawn, vuetify } = await opened({ width: 1280 });
  const provider = drawn.find((each) => each.name === "VThemeProvider");
  return vuetify.theme.themes.value[provider?.props.theme]?.colors || {};
}

describe("Your account's look", () => {
  it("draws its surfaces as the home does: white, with the home's grey surface-variant and secondary", async () => {
    const colors = await worn();
    expect([colors.surface, colors["surface-variant"], colors.secondary]).toEqual(["#FFFFFF", "#F0F0F0", "#565F71"]);
  });

  it("takes the home's own primary, its near-black, with the label the home shows on it, on a fresh load", async () => {
    const colors = await worn();
    expect([colors.primary, colors["on-primary"]]).toEqual(["#1C1C1C", "#f0f0f7"]);
  });

  // The account's header shows a person's initials, with no picture, in primary-container, which the seed makes light
  // blue: the page draws it neutral, as the home draws people's initials.
  it("draws a person's initials neutral, as the home does, never in the seed's light blue", async () => {
    const colors = await worn();
    expect([colors["primary-container"], colors["on-primary-container"]]).toEqual(["#e2e2e9", "#44474e"]);
  });

  // Each visit to Your account mounts the page again (the list and each section are pages of their own). Its look never
  // changes, so it is added to Vuetify once: adding it again would make Vuetify work out every theme the app has again,
  // and redraw what reads one.
  it("adds its look to Vuetify once, so opening it again works out no theme again", async () => {
    const vuetify = createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
    const visit = async () => {
      const app = createSSRApp({ render: () => h(defineComponent({ setup: () => { useAccountTheme(); return () => null; } })) });
      app.use(vuetify);
      await renderToString(app);
    };
    await visit();
    let workedOut = 0;
    watch(() => vuetify.theme.computedThemes.value, () => { workedOut += 1; }, { flush: "sync" });
    await visit();
    expect([workedOut, Boolean(vuetify.theme.themes.value["mercbot-account-light"])]).toEqual([0, true]);
  });

  it("draws them as the home does in dark too: its dark surfaces, and its near-white primary", () => {
    const base = materialThemes(theme.seed, theme.colors).dark.colors;
    const colors = accountThemeColors({ base, dark: true });
    expect([colors.surface, colors["surface-variant"], colors.secondary, colors.primary, colors["on-primary"]])
      .toEqual(["#1F1F1F", "#1F1F1F", "#A6A6A6", "#F5F5F5", "#2e3036"]);
  });
});
