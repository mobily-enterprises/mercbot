import { describe, expect, it } from "vitest";
import { doorwayLocation, readPageMessage } from "../../src/components/mercbot/pageMessages.js";
import { pageNamed, renderRichText } from "../../src/components/mercbot/richText.js";

// What a sealed page may tell Mercbot (D-74): each message is checked for exactly its own shape and
// copied, so nothing else the page sends gets through; the doorway opens only an app the server lets
// the person open, on one of its screens, with only that screen's parameters.
const message = (fields) => ({ mercbotPage: 1, ...fields });

describe("a page's messages", () => {
  it("takes the height, ticks, a web link and an app, as copies", () => {
    expect(readPageMessage(message({ kind: "height", height: 812.4 }))).toEqual({ kind: "height", height: 813 });
    expect(readPageMessage(message({ kind: "height", height: 1e9 }))).toEqual({ kind: "height", height: 50000 });
    expect(readPageMessage(message({ kind: "ticks", items: [{ tick: 2, done: true, extra: "x" }] }))).toEqual({ kind: "ticks", items: [{ tick: 2, done: true }] });
    expect(readPageMessage(message({ kind: "link", href: "https://museum.example/visit?x=1" }))).toEqual({ kind: "link", href: "https://museum.example/visit?x=1" });
    expect(readPageMessage(message({ kind: "open-app", app: "quizzes", screen: "lesson", params: { lessonId: "12" } })))
      .toEqual({ kind: "open-app", app: "quizzes", screen: "lesson", params: { lessonId: "12" } });
  });

  it("drops anything else", () => {
    for (const data of [
      null,
      "height",
      { kind: "height", height: 10 },
      message({ kind: "height", height: Number.NaN }),
      message({ kind: "height", height: -1 }),
      message({ kind: "eval", code: "x" }),
      message({ kind: "ticks", items: [] }),
      message({ kind: "ticks", items: [{ tick: "0", done: true }] }),
      message({ kind: "ticks", items: [{ tick: 1.5, done: true }] }),
      message({ kind: "ticks", items: [{ tick: 0, done: "yes" }] }),
      message({ kind: "ticks", items: Array.from({ length: 501 }, (_, tick) => ({ tick, done: true })) }),
      message({ kind: "link", href: "javascript:alert(1)" }),
      message({ kind: "link", href: "data:text/html,<script>x</script>" }),
      message({ kind: "link", href: "/w/home/settings" }),
      message({ kind: "link", href: `https://example.com/${"x".repeat(2100)}` }),
      message({ kind: "open-app", app: "../settings" }),
      message({ kind: "open-app", app: "Quizzes" }),
      message({ kind: "open-app", app: "quizzes", screen: "../../admin" }),
      message({ kind: "open-app", app: "quizzes", params: { "a b": "1" } }),
      message({ kind: "open-app", app: "quizzes", params: { id: 12 } }),
      message({ kind: "open-app", app: "quizzes", params: { id: "x".repeat(201) } }),
      message({ kind: "open-app", app: "quizzes", params: Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`p${index}`, "1"])) }),
      message({ kind: "open-app", app: "quizzes", params: ["1"] })
    ]) {
      expect(readPageMessage(data), JSON.stringify(data)?.slice(0, 80)).toBeNull();
    }
  });
});

describe("the doorway to apps", () => {
  const quizzes = {
    app: { slug: "quizzes", name: "Quizzes" },
    definition: { home: "list", screens: { list: {}, lesson: { params: { lessonId: { type: "string" }, part: { type: "string" } } } } }
  };
  // The home's apps as GET /apps/:slug answers them: one by its slug (or its id, which a page's link never means), a
  // 404 for any other. Each request is recorded; the home's whole list is never asked for.
  const asked = [];
  const apps = { quizzes, draft: { app: { slug: "draft", name: "Draft" }, definition: null }, 12: quizzes };
  const home = {
    listApps: async () => {
      asked.push("the whole list");
      return { apps: [{ slug: "quizzes" }, { slug: "draft" }] };
    },
    getApp: async (slug) => {
      asked.push(slug);
      if (!apps[slug]) throw Object.assign(new Error("No app."), { status: 404 });
      return apps[slug];
    },
    appAddress: (slug) => `/w/home/apps/${slug}`
  };

  it("opens the app's screen with only the parameters that screen takes, asking for that one app alone", async () => {
    asked.length = 0;
    await expect(doorwayLocation({ app: "quizzes", screen: "lesson", params: { lessonId: "12", part: "2", sneaky: "x" } }, home))
      .resolves.toEqual({ location: { path: "/w/home/apps/quizzes/lesson/12", query: { part: "2" } } });
    expect(asked, "one request: the app itself, never the home's list").toEqual(["quizzes"]);
  });

  it("opens the app's first screen when the page names one it hasn't", async () => {
    await expect(doorwayLocation({ app: "quizzes", screen: "toString", params: {} }, home)).resolves.toEqual({ location: { path: "/w/home/apps/quizzes/list", query: {} } });
  });

  it("opens nothing that isn't one of the home's apps, an app's id in place of its slug, or one never published", async () => {
    asked.length = 0;
    await expect(doorwayLocation({ app: "payroll", screen: "", params: {} }, home)).resolves.toEqual({ problem: 'There\'s no app "payroll" in this home.' });
    await expect(doorwayLocation({ app: "12", screen: "", params: {} }, home)).resolves.toEqual({ problem: 'There\'s no app "12" in this home.' });
    await expect(doorwayLocation({ app: "draft", screen: "", params: {} }, home)).resolves.toEqual({ problem: "Draft hasn't been published yet." });
    expect(asked, "each asked for alone").toEqual(["payroll", "12", "draft"]);
  });

  it("says what went wrong when the home's apps can't be read, rather than that the app isn't there", async () => {
    const failing = { ...home, getApp: async () => { throw Object.assign(new Error("Bad gateway"), { status: 502 }); } };
    await expect(doorwayLocation({ app: "quizzes", screen: "", params: {} }, failing)).rejects.toThrow("Bad gateway");
  });
});

describe("a page named in a reply", () => {
  it("opens the page instead of an address, from the chat's folder, the bot's or the home's (D-112 R6)", () => {
    const html = renderRichText("Here it is: [Rainy Sunday](/files/chat/Pages/rainy-sunday.html), and [the old one](/files/bot/Pages/plan.md).");
    expect(html).toContain('<a class="mb-link mb-page-link" href="#" data-page="/files/chat/Pages/rainy-sunday.html">Rainy Sunday</a>');
    expect(html).toContain('data-page="/files/bot/Pages/plan.md"');
    expect(renderRichText("[x](/files/shared/Pages/x.html)")).toContain('data-page="/files/shared/Pages/x.html"');
    expect(renderRichText("[x](/files/bot/notes.html)")).not.toContain("data-page");
    expect(renderRichText("[x](/files/mine/Pages/plan.html)"), "a person's own folder is gone").not.toContain("data-page");
  });

  // A reply saved before a page's link kept its whole path holds it as "Pages/x.html" (2026-12-18), and a bot reading those
  // replies can write one so itself: followed as an address, it opened /w/Pages/x.html, a "Not found." tab.
  it("named by its path without its folder, as an older reply keeps it, opens the page too, never an address of the app's", () => {
    expect(renderRichText("Shared [Sunday in Perth](Pages/sunday-in-perth.html) and [notes](Trips/Pages/notes.md)."))
      .toBe('<p>Shared <a class="mb-link mb-page-link" href="#" data-page-name="Pages/sunday-in-perth.html">Sunday in Perth</a> and ' +
        '<a class="mb-link mb-page-link" href="#" data-page-name="Trips/Pages/notes.md">notes</a>.</p>\n');
    expect(renderRichText("[x](https://example.com/Pages/x.html)"), "a web page stays a web link").not.toContain("data-page");
    expect(renderRichText("[x](Reports/plan.pdf)"), "a file that isn't a page").not.toContain("data-page");
    expect(renderRichText("[x](../Pages/x.html) [y](./Pages/y.html)"), "no way out of a folder").not.toContain("data-page");
  });
});

describe("a page named without its folder", () => {
  const card = (id, path) => ({ id, kind: "page", body: { path, title: "Sunday" } });
  const shareCard = (id, from, to) => ({ id, kind: "choice", body: { purpose: "share-file", share: { from, to, page: { title: "Sunday" } } } });

  it("is the chat's newest page card ending in it", () => {
    const messages = [card("1", "/files/chat/Pages/sunday.html"), { id: "2", kind: "text", body: { text: "Hi" } }, card("3", "/files/bot/Pages/sunday.html"), card("4", "/files/bot/Pages/other.html")];
    expect(pageNamed("Pages/sunday.html", messages)).toBe("/files/bot/Pages/sunday.html");
    expect(pageNamed("Pages/sunday.html", messages.slice(0, 2))).toBe("/files/chat/Pages/sunday.html");
    expect(pageNamed("Pages/day.html", messages), "a name ends at a folder").toBe("/files/bot/Pages/day.html");
  });

  it("is a private chat's page waiting on its Share it card, from the chat's folder", () => {
    expect(pageNamed("Pages/sunday.html", [shareCard("1", "/files/chat/Pages/sunday.html", "/files/bot/Pages/sunday.html")])).toBe("/files/chat/Pages/sunday.html");
  });

  it("is in the bot's folder, where pages are saved, when no card in the chat names it", () => {
    expect(pageNamed("Pages/sunday.html", [])).toBe("/files/bot/Pages/sunday.html");
  });
});
