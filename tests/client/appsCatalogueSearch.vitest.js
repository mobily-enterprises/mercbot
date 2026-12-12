import { describe, expect, it } from "vitest";
import { catalogueSections, searchApps, searchCategories } from "../../src/components/mercbot/appsCatalogue.js";

// Connect apps' catalogue (appsCatalogue.js): All shows the first six apps (the owner's order, D-33) as Recommended for
// you, then each category that has apps with its first four and View all; one category shows all of its own; a search
// finds every app whose name, description or a skill's name or description has the words, whatever their case, and the
// categories whose names do. A small catalogue of the test's own, in the owner's order.
const app = (id, categories, { description = `${id} for your home.`, skills = [] } = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), description, categories, skills });
const CATALOGUE = [
  app("gmail", ["Communication"], { description: "Read and send your mail.", skills: [{ name: "send_email", description: "Sends an email." }] }),
  app("slack", ["Communication"], { skills: [{ name: "post_message", description: "Posts to a channel." }] }),
  app("notion", ["Productivity"]),
  app("figma", ["Design"]),
  app("github", ["Code"], { skills: [{ name: "open_issue", description: "Opens an Issue on a repository." }] }),
  app("bitwarden", ["Password Managers"]),
  app("teams", ["Communication"], { description: "Meetings and chat, with mail." }),
  app("zoom", ["Communication"]),
  app("discord", ["Communication"]),
  app("hubspot", ["Sales", "Marketing"], { description: "Your customers and deals." })
];
const ids = (plugins) => plugins.map((plugin) => plugin.id);

describe("the catalogue's sections under All", () => {
  const sections = catalogueSections(CATALOGUE, "All");

  it("start with the first six apps as Recommended for you, with no View all", () => {
    expect([sections[0].title, ids(sections[0].plugins), sections[0].viewAll]).toEqual(["Recommended for you", ["gmail", "slack", "notion", "figma", "github", "bitwarden"], false]);
  });

  it("go on with each category that has apps, in the categories' order, its first four with View all", () => {
    expect(sections.slice(1).map((section) => [section.title, ids(section.plugins), section.viewAll])).toEqual([
      ["Password Managers", ["bitwarden"], true],
      ["Productivity", ["notion"], true],
      ["Communication", ["gmail", "slack", "teams", "zoom"], true],
      ["Design", ["figma"], true],
      ["Code", ["github"], true],
      ["Sales", ["hubspot"], true],
      ["Marketing", ["hubspot"], true]
    ]);
  });
});

describe("one category of the catalogue", () => {
  it("is one section of all its apps, with no View all", () => {
    expect(catalogueSections(CATALOGUE, "Communication").map((section) => [section.title, ids(section.plugins), section.viewAll]))
      .toEqual([["Communication", ["gmail", "slack", "teams", "zoom", "discord"], false]]);
  });

  it("reads an app's one `category` where it has no list of them", () => {
    const old = { id: "dropbox", name: "Dropbox", description: "Your files.", category: "Productivity", skills: [] };
    expect(ids(catalogueSections([old], "Productivity")[0].plugins)).toEqual(["dropbox"]);
  });
});

describe("searching the catalogue", () => {
  it("finds apps by their name, whatever its case", () => {
    expect(ids(searchApps(CATALOGUE, "  GitHub "))).toEqual(["github"]);
  });

  it("finds apps by their description, whatever its case", () => {
    expect(ids(searchApps(CATALOGUE, "Deals"))).toEqual(["hubspot"]);
  });

  it("finds apps by a skill's name", () => {
    expect(ids(searchApps(CATALOGUE, "post_message"))).toEqual(["slack"]);
  });

  it("finds apps by a skill's description, whatever its case", () => {
    expect(ids(searchApps(CATALOGUE, "issue"))).toEqual(["github"]);
  });

  it("finds every app any of those match, in the catalogue's order", () => {
    expect(ids(searchApps(CATALOGUE, "mail"))).toEqual(["gmail", "teams"]);
  });

  it("finds nothing for no words", () => {
    expect(searchApps(CATALOGUE, "   ")).toEqual([]);
  });
});

describe("searching the catalogue's categories", () => {
  it("finds the categories whose names have the words, whatever their case", () => {
    expect([searchCategories("CO"), searchCategories(" mark")]).toEqual([["Communication", "Code"], ["Marketing"]]);
  });

  it("finds none for no words", () => {
    expect(searchCategories(" ")).toEqual([]);
  });

  it("searches the main categories, then the more ones", () => {
    expect(searchCategories("e")).toEqual(["Password Managers", "Design", "Code", "Sales", "Marketing", "Finance", "Research"]);
  });
});
