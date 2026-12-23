import { VIcon } from "vuetify/components/VIcon";
import { describe, expect, it, vi } from "vitest";
import { stylesOf } from "./componentStyles.js";
import { rendered } from "./ssrRendered.js";
import { ICON_PATHS, appGlyph } from "../../src/components/apps/appRuntime.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import AppEmpty from "../../src/components/apps/AppEmpty.vue";
import { fileUrl } from "../../src/components/mercbot/filesApi.js";

// The layer parts' Connect goes through the router to the home's page (layerPart.js), which the drawing never uses.
vi.mock("vue-router", async (importOriginal) => ({ ...(await importOriginal()), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));

// The parts a screen is finished with by default: a field's icon by its type, a chip's icon by its tone, an empty
// state's circle, and the notice, header and focus parts. Colours are the theme's Material 3 roles, sizes are on the 4px
// grid, so each is checked on what is drawn (SSR) and on the component's own CSS.
const FIELDS = [
  { key: "when", label: "When", type: "date" },
  { key: "moment", label: "Moment", type: "datetime" },
  { key: "price", label: "Price", type: "money" },
  { key: "contact", label: "Contact", type: "email" },
  { key: "mobile", label: "Mobile", type: "phone" },
  { key: "owner", label: "Owner", type: "person" },
  { key: "notes", label: "Notes", type: "longtext" },
  { key: "kind", label: "Kind", type: "choice" },
  { key: "labels", label: "Tags", type: "tags" },
  { key: "done", label: "Done", type: "yesno" },
  { key: "photo", label: "Photo", type: "image" },
  { key: "scan", label: "Scan", type: "file" },
  { key: "site", label: "Site", type: "url" },
  { key: "name", label: "Name", type: "text" },
  { key: "count", label: "Count", type: "number" },
  { key: "parent", label: "Parent", type: "link" }
];
const RECORD = { when: "2026-11-30", price: 1250, name: "Fern", count: 3, done: true, kind: "Herb", labels: ["home"], parent: { id: "3545", label: "Ana Ruiz" } };
const VARIABLES = { tone: "danger", say: "Water it", first: "Basil Plant", missing: "", planets: "🪐 Solar System" };

function runtimeFor({ showsPictures = true } = {}) {
  return {
    data: { one: RECORD },
    loading: new Set(),
    showsPictures,
    queryTable: (name) => (name === "one" ? { key: "items", fields: FIELDS } : null),
    evaluate: (setting) => {
      const text = String(setting);
      const read = /^=data\.one\.(\w+)$/u.exec(text)?.[1];
      if (read) return RECORD[read];
      const variable = /^=var\.(\w+)$/u.exec(text)?.[1];
      return variable ? VARIABLES[variable] : setting;
    }
  };
}
/** `component` drawn on the screen's `runtime` in a window `width` wide. */
async function draw(component, props, runtime = runtimeFor(), width = 390) {
  return (await rendered(component, props, undefined, { clientWidth: width, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } })).html;
}
const part = (node) => draw(AppNode, { node, path: "content/0" });
const field = (key, extra = {}) => part({ type: "field", label: "Shown", value: `=data.one.${key}`, ...extra });

/** The drawing of one of the parts' icons (the path inside its svg), as it draws anywhere. */
async function glyph(name) {
  const html = await draw(VIcon, { icon: ICON_PATHS[name] });
  return /<path d="([^"]+)"/u.exec(html)?.[1];
}
const drawings = (html) => [...html.matchAll(/<path d="([^"]+)"/gu)].map((match) => match[1]);
const words = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
/** The declarations of every rule whose selector list holds `selector`, together. */
function rule(css, selector) {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].filter(([, selectors]) => selectors.split(",").some((one) => one.replace(/\s+/gu, " ").trim() === selector));
  const declarations = found.flatMap(([, , body]) => body.split(";").map((line) => line.split(":").map((piece) => piece.trim())).filter(([name, value]) => name && value).map(([name, ...value]) => [name, value.join(":")]));
  return found.length ? Object.fromEntries(declarations) : null;
}
const role = (name) => `rgb(var(--v-theme-${name}))`;

describe("the parts' new icons", () => {
  it("has the eight finished-screen icons, each an app glyph", () => {
    const wanted = { money: "payments", clock: "schedule", place: "locationOn", notes: "editNote", document: "description", picture: "photoCamera", alert: "notificationImportant", idea: "lightbulb" };
    expect(Object.fromEntries(Object.keys(wanted).map((name) => [name, ICON_PATHS[name]]))).toEqual(Object.fromEntries(Object.entries(wanted).map(([name, glyphName]) => [name, appGlyph(glyphName)])));
  });

  // An app's close action (Remove, Cancel, Put it away) is told apart from a dialog's or the app's own Close, the shell's
  // plain cross ($close): never the same drawing.
  it("draws an app's close action apart from the shell's Close", async () => {
    const shellClose = /<path d="([^"]+)"/u.exec(await draw(VIcon, { icon: "$close" }))?.[1];
    const close = await glyph("close");
    expect([typeof shellClose, typeof close, close === shellClose]).toEqual(["string", "string", false]);
  });
});

describe("a field row's icon", () => {
  const BY_TYPE = { when: "calendar", moment: "calendar", price: "money", contact: "mail", mobile: "phone", owner: "person", notes: "notes", kind: "tag", labels: "tag", done: "check", photo: "picture", scan: "document", site: "open" };
  for (const [key, icon] of Object.entries(BY_TYPE)) {
    it(`is ${icon} for a ${FIELDS.find((entry) => entry.key === key).type} field`, async () => {
      expect(drawings(await field(key))).toEqual([await glyph(icon)]);
    });
  }

  it("is the one the part names, whatever the field's type", async () => {
    expect(drawings(await field("name", { icon: "money" }))).toEqual([await glyph("money")]);
    expect(drawings(await field("when", { icon: "place" }))).toEqual([await glyph("place")]);
  });

  it("is none for a text, number or link field, and the row is as it was", async () => {
    for (const key of ["name", "count", "parent"]) {
      const html = await field(key);
      expect(drawings(html), key).toEqual([]);
      expect(html, key).toMatch(/<div class="app-node [^"]*"[^>]*><dl class="app-field"/u);
    }
  });

  it("is none for a formula that reads no field and names no icon", async () => {
    expect(drawings(await part({ type: "field", label: "Shown", value: "=var.say" }))).toEqual([]);
  });

  it("is 24px, in on-surface-variant, with the words 16px after it, keeping the value first and Not set quiet", async () => {
    const html = await field("done");
    expect(html).toMatch(/<[a-z]+ [^>]*class="[^"]*\bv-icon\b[^"]*\btext-on-surface-variant\b[^"]*"[^>]*style="[^"]*24px/u);
    expect(rule(stylesOf("components/apps/AppField.vue"), ".app-field-row")).toMatchObject({ display: "flex", "align-items": "center", gap: "16px" });
    expect(words(html)).toBe("Shown Yes");
    expect(html.indexOf("Shown")).toBeLessThan(html.indexOf("Yes"));
    const empty = await field("scan");
    expect(empty).toContain("app-field__value--empty");
    expect(words(empty)).toBe("Shown Not set");
  });
});

describe("a chip's icon", () => {
  const chip = (tone) => part({ type: "chip", value: "Soon", tone });
  const BY_TONE = { success: "check", warning: "clock", danger: "alert" };
  for (const [tone, icon] of Object.entries(BY_TONE)) {
    it(`is ${icon} for ${tone}, and the words stay`, async () => {
      const html = await chip(tone);
      expect(drawings(html)).toEqual([await glyph(icon)]);
      expect(words(html)).toBe("Soon");
    });
  }
  it("is none for primary and neutral", async () => {
    for (const tone of ["primary", "neutral"]) expect(drawings(await chip(tone)), tone).toEqual([]);
  });
});

describe("a section title's icon", () => {
  it("sits plainly beside the words in primary, 12px before them, with no tile", async () => {
    const html = await part({ type: "text", value: "Coming up", size: "title", icon: "calendar" });
    expect(drawings(html)).toEqual([await glyph("calendar")]);
    expect(words(html)).toBe("Coming up");
    expect(html).not.toContain("app-heading__tile");
    expect(rule(stylesOf("components/apps/AppNode.vue"), ".app-heading__icon").color).toBe(role("primary"));
    expect(rule(stylesOf("components/apps/AppNode.vue"), ".app-heading").gap).toBe("12px");
  });
  it("is none without an icon, and the title is as it was", async () => {
    expect(drawings(await part({ type: "text", value: "Coming up", size: "title" }))).toEqual([]);
  });
});

describe("an empty state", () => {
  it("shows its icon at 40px on a 72px circle in primary-container, then the words, as a status", async () => {
    const html = await draw(AppEmpty, { text: "Nothing yet", icon: ICON_PATHS.idea });
    expect(html).toMatch(/^<div class="app-empty" role="status"/u);
    expect(html).toMatch(/<span class="app-empty__circle"[^>]*><i [^>]*class="[^"]*\btext-on-primary-container\b[^"]*"[^>]*style="[^"]*40px/u);
    expect(drawings(html)).toEqual([await glyph("idea")]);
    expect(words(html)).toBe("Nothing yet");
    expect(rule(stylesOf("components/apps/AppEmpty.vue"), ".app-empty__circle")).toMatchObject({ width: "72px", height: "72px", "border-radius": "50%", background: role("primary-container"), display: "flex", "align-items": "center", "justify-content": "center" });
  });
});

describe("a notice part", () => {
  const notice = (tone, extra = {}) => part({ type: "notice", tone, text: "Check the tank", ...extra });
  const CASES = { primary: ["idea", "status"], success: ["check", "status"], warning: ["alert", "status"], danger: ["alert", "alert"] };
  for (const [tone, [icon, aria]] of Object.entries(CASES)) {
    it(`for ${tone} has the ${icon} icon and role="${aria}"`, async () => {
      const html = await notice(tone);
      expect(html).toContain(`class="app-notice app-notice--${tone}"`);
      expect(html).toContain(`role="${aria}"`);
      expect(drawings(html)).toEqual([await glyph(icon)]);
    });
  }

  it("takes its tone from a formula, a danger one announced as an alert", async () => {
    const html = await notice("=var.tone");
    expect(html).toContain('class="app-notice app-notice--danger"');
    expect(html).toContain('role="alert"');
  });

  it("for neutral is a surface container with the notes icon, announced as a status", async () => {
    const html = await notice("neutral");
    expect(html).toContain('class="app-notice app-notice--neutral"');
    expect(html).toContain('role="status"');
    expect(drawings(html)).toEqual([await glyph("notes")]);
    expect(rule(stylesOf("components/apps/AppNotice.vue"), ".app-notice--neutral")).toEqual({ background: role("surface-container-high"), color: role("on-surface") });
  });

  it("shows its title above its text, both worked out as other parts do", async () => {
    const html = await notice("success", { title: "=var.say", text: "=var.first" });
    expect(words(html)).toBe("Water it Basil Plant");
    expect(html).toMatch(/<p class="app-notice__title"[^>]*>(?:<!--\[-->)?Water it/u);
  });

  it("shows no title line without a title", async () => {
    expect(await notice("primary")).not.toContain("app-notice__title");
  });

  it("is a full-width tonal banner: its tone's container, a 24px icon, 12px corners, 16px in, wrapping fully", async () => {
    const css = stylesOf("components/apps/AppNotice.vue");
    expect(await notice("primary")).toMatch(/class="[^"]*\bv-icon\b[^"]*"[^>]*style="[^"]*24px/u);
    expect(rule(css, ".app-notice")).toMatchObject({ display: "flex", gap: "16px", padding: "16px", "border-radius": "12px", width: "100%" });
    const containers = { primary: "primary-container", success: "success-container", warning: "warning-container", danger: "error-container" };
    for (const [tone, name] of Object.entries(containers)) {
      expect(rule(css, `.app-notice--${tone}`), tone).toEqual({ background: role(name), color: role(`on-${name}`) });
    }
    expect(rule(css, ".app-notice__title")).toMatchObject({ "font-size": "14px", "line-height": "20px", "font-weight": "600" });
    expect(rule(css, ".app-notice__text")).toMatchObject({ "font-size": "14px", "line-height": "20px", "overflow-wrap": "anywhere" });
  });
});

describe("a record page's grid of rows", () => {
  it("leaves out a row marked hideEmpty when it says nothing, and keeps the rest", async () => {
    const html = await part({ type: "grid", columns: 2, content: [
      { type: "field", label: "Kind", value: "=data.one.kind", hideEmpty: true },
      { type: "field", label: "Missing", value: "=var.missing", hideEmpty: true },
      { type: "field", label: "Always", value: "=var.missing" }
    ] });
    expect(words(html)).toBe("Kind Herb Always Not set");
  });
});

describe("a header part", () => {
  it("takes its initials from letters, never an emoji", async () => {
    expect(await part({ type: "header", title: "=var.planets" })).toMatch(/<span class="app-header__initials"[^>]*>(?:<!--\[-->)?SS/u);
  });

  it("names a linked record by its name, never its id", async () => {
    const html = await part({ type: "header", title: "=data.one.parent", subtitle: "=data.one.kind" });
    expect(html).toMatch(/<h2 class="app-header__title"[^>]*>Ana Ruiz<\/h2>/u);
    expect(html).not.toContain("3545");
  });

  const header = (extra = {}) => part({ type: "header", title: "=var.first", subtitle: "Water weekly", ...extra });

  it("shows the title's initials on a primary-container circle when it has no picture", async () => {
    const html = await header();
    expect(html).toMatch(/<span class="app-header__initials"[^>]*>(?:<!--\[-->)?BP/u);
    expect(html).not.toContain("<img");
    expect(words(html)).toBe("BP Basil Plant Water weekly");
    const css = stylesOf("components/apps/AppHeader.vue");
    expect(rule(css, ".app-header__initials")).toMatchObject({ width: "56px", height: "56px", "border-radius": "50%", background: role("primary-container"), color: role("on-primary-container") });
    expect(rule(css, ".app-header")).toMatchObject({ display: "flex", "align-items": "center", gap: "16px", "padding-block": "8px" });
    expect(rule(css, ".app-header__title")).toMatchObject({ "font-size": "22px", "line-height": "28px" });
    expect(rule(css, ".app-header__subtitle")).toMatchObject({ "font-size": "14px", "line-height": "20px", color: role("on-surface-variant") });
  });

  it("shows the record's stored picture at 56px, which formulas see only by its name", async () => {
    const stored = { path: "/files/db/tables/items/7/photo/fern.png", name: "fern.png", size: 70, type: "image/png" };
    const html = await draw(AppNode, { node: { type: "header", title: "Fern", image: "=data.one.photo" }, path: "content/0" }, {
      ...runtimeFor(),
      data: { one: { ...RECORD, photo: stored } },
      evaluate: (setting) => (setting === "=data.one.photo" ? stored.name : setting)
    });
    expect(html).toContain(`src="${fileUrl(null, stored.path, { download: false, chat: null }).replaceAll("&", "&amp;")}"`);
    expect(html).not.toContain("app-header__initials");
    expect(html).toMatch(/class="[^"]*\bapp-header__picture\b/u);
    expect(rule(stylesOf("components/apps/AppHeader.vue"), ".app-header__picture")).toMatchObject({ width: "56px", height: "56px" });
  });

  it("shows initials, not a picture, where pictures are off", async () => {
    const html = await draw(AppNode, { node: { type: "header", title: "Fern", image: "=data.one.photo" }, path: "content/0" }, {
      ...runtimeFor({ showsPictures: false }),
      evaluate: (setting) => (setting === "=data.one.photo" ? { path: "plants/fern.jpg", name: "fern.jpg" } : setting)
    });
    expect(html).not.toContain("<img");
    expect(words(html)).toBe("F Fern");
  });
});

describe("a callout part", () => {
  it("takes its tone from a formula", async () => {
    expect(await part({ type: "callout", tone: "=var.tone", value: "Shut on Sundays" })).toContain('class="app-callout app-callout--danger"');
  });
});

describe("a focus part", () => {
  const focus = (extra = {}) => part({ type: "focus", value: "12", label: "Plants due", ...extra });

  it("is the primary tone by default: its value over its label, no icon", async () => {
    const html = await focus();
    expect(html).toContain('class="app-focus app-focus--primary"');
    expect(drawings(html)).toEqual([]);
    expect(words(html)).toBe("12 Plants due");
  });

  it("shows the alert icon before the value for the danger tone", async () => {
    const html = await focus({ tone: "danger" });
    expect(html).toContain('class="app-focus app-focus--danger"');
    expect(drawings(html)).toEqual([await glyph("alert")]);
    expect(html.indexOf("<svg")).toBeLessThan(html.indexOf("12"));
  });

  // A fact a list shows in its warning tone (a chip "2 days left" in amber, with the clock) is the same tone on its page,
  // never red there (UI pass, the templates' review: stock, memberships, okrs).
  it("shows the clock before the value for the warning tone, in the warning container", async () => {
    const html = await focus({ tone: "warning" });
    expect(html).toContain('class="app-focus app-focus--warning"');
    expect(drawings(html)).toEqual([await glyph("clock")]);
  });

  it("takes its tone from a formula", async () => {
    const html = await focus({ tone: "=var.tone" });
    expect(html).toContain("app-focus--danger");
    expect(drawings(html)).toEqual([await glyph("alert")]);
  });

  it("shows a check before the value for the success tone, in the success container", async () => {
    const html = await focus({ tone: "success" });
    expect(html).toContain('class="app-focus app-focus--success"');
    expect(drawings(html)).toEqual([await glyph("check")]);
    expect(html.indexOf("<svg")).toBeLessThan(html.indexOf("12"));
    expect(rule(stylesOf("components/apps/AppFocus.vue"), ".app-focus--success")).toEqual({ background: role("success-container"), color: role("on-success-container") });
  });

  it("is neutral without an icon, and falls back to primary for a tone it doesn't know", async () => {
    const neutral = await focus({ tone: "neutral" });
    expect(neutral).toContain("app-focus--neutral");
    expect(drawings(neutral)).toEqual([]);
    expect(await focus({ tone: "=var.missing" })).toContain("app-focus--primary");
  });

  it("is a tile in its tone's container, 16px corners, 20px in, display-small over label-large, 360px wide at most", () => {
    const css = stylesOf("components/apps/AppFocus.vue");
    expect(rule(css, ".app-focus")).toMatchObject({ "border-radius": "16px", padding: "20px", width: "100%", "max-width": "360px" });
    const containers = { primary: "primary-container", warning: "warning-container", danger: "error-container", neutral: "surface-container-high" };
    const on = { primary: "on-primary-container", warning: "on-warning-container", danger: "on-error-container", neutral: "on-surface" };
    for (const [tone, name] of Object.entries(containers)) expect(rule(css, `.app-focus--${tone}`), tone).toEqual({ background: role(name), color: role(on[tone]) });
    expect(rule(css, ".app-focus__value")).toMatchObject({ "font-size": "36px", "line-height": "44px" });
    expect(rule(css, ".app-focus__label")).toMatchObject({ "font-size": "14px", "line-height": "20px", "font-weight": "600" });
  });
});

// The calendar and contacts layers' ready-made parts (D-246, D-249): a screen's part of type `calendars` or
// `address_books` is drawn as that part, under its own title, reading through the screen's runtime.
describe("a layer part on a screen", () => {
  it("draws a calendars part as the Calendars part and an address_books part as the Address books part", async () => {
    const runtime = { ...runtimeFor(), version: "live", loadAll: async () => {}, calendars: async () => null, addressBooks: async () => null };
    const drawn = (node) => draw(AppNode, { node, path: "content/0" }, runtime);
    const heads = (html) => [/<section class="app-layer" aria-label="([^"]*)"/u.exec(html)?.[1], /<h3 class="app-layer__title">([^<]*)</u.exec(html)?.[1]];
    expect(heads(await drawn({ type: "calendars", title: "Family calendars" }))).toEqual(["Family calendars", "Family calendars"]);
    expect(heads(await drawn({ type: "address_books", title: "Family contacts" }))).toEqual(["Family contacts", "Family contacts"]);
    expect(heads(await drawn({ type: "calendars" }))).toEqual(["Your calendars", "Your calendars"]);
    expect(heads(await drawn({ type: "address_books" }))).toEqual(["Your address books", "Your address books"]);
  });
});

// A table's row actions in a compact window (a record's lines' Edit and Remove): icon buttons named with their row, each
// label its tooltip, as a row's swipe button is (docs/ui-style.md, section 6), so the column pinned at the table's end
// is narrow and its other columns keep the width; wider they keep their words.
describe("a row's action button", () => {
  const drawAt = (width) => draw(AppNode, { node: { type: "button", label: "Edit", icon: "edit", emphasis: "subtle", do: [] }, path: "content/0/rowActions/0", rowItem: "Milk" }, runtimeFor(), width);
  it("is an icon button named with its row in a compact window, and keeps its words wider", async () => {
    const compact = await drawAt(390);
    const wide = await drawAt(1280);
    expect([/<button[^>]*class="[^"]*v-btn--icon[^"]*"[^>]*aria-label="Edit: Milk"/u.test(compact), words(compact)]).toEqual([true, ""]);
    expect([wide.includes("v-btn--icon"), words(wide)]).toEqual([false, "Edit"]);
  });
});
