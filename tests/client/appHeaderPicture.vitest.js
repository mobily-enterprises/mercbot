import { readFileSync } from "node:fs";
import { parse } from "@vue/compiler-sfc";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppHeader from "../../src/components/apps/AppHeader.vue";
import { elements, wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A record page's header (AppHeader.vue): its record's picture, and when that picture can't be read (the browser's
// error event on it), the title's initials in its place. The client tests have no browser to send the event, so the
// header's own picture is read from its template and the state the event sets drawn. The screen's runtime is a stand-in.
const FIELDS = [{ key: "name", label: "Name", type: "text" }, { key: "photo", label: "Photo", type: "image" }];
const FERN = { id: "1", name: "Fern leaf", photo: { path: "/files/db/items/1/fern.jpg", name: "fern.jpg" } };
const runtime = {
  showsPictures: true,
  data: { one: FERN },
  queryTable: () => ({ fields: FIELDS }),
  evaluate: (setting) => setting
};
const draw = (drive) => renderedWithPresses(AppHeader, { node: { type: "header", title: "Fern leaf", image: "=data.one.photo" } }, { provide: { [APP_SCREEN_KEY]: runtime }, drive });

/** The template's elements (its AST), each with its children. */
const TEMPLATE = parse(readFileSync(new URL("../../src/components/apps/AppHeader.vue", import.meta.url), "utf8")).descriptor.template.ast;
const elementsOf = (node) => [node, ...(node.children || []).flatMap(elementsOf)];

describe("a record page's header", () => {
  it("shows its record's picture", async () => {
    const { html } = await draw();
    expect([elements(html, /class="app-header__picture"/u).map((picture) => picture.alt), wordsIn(html, /class="app-header__initials"/u)]).toEqual([["fern.jpg"], []]);
  });

  it("whose picture couldn't be read shows the title's initials instead", async () => {
    const { html } = await draw((setup) => {
      setup.failed = true;
    });
    expect([elements(html, /class="app-header__picture"/u), wordsIn(html, /class="app-header__initials"/u)]).toEqual([[], ["FL"]]);
  });

  it("hears its picture's error event, which marks the picture failed", () => {
    const picture = elementsOf(TEMPLATE).find((node) => node.tag === "img");
    const listeners = picture.props.filter((prop) => prop.name === "on").map((prop) => [prop.arg?.content, prop.exp?.content]);
    expect(listeners).toEqual([["error", "failed = true"]]);
  });
});
