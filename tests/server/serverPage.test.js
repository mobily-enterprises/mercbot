import assert from "node:assert/strict";
import test from "node:test";
import { materialThemes } from "@jskit-ai/material-web/client";
import { PAGE_ROLES, PAGE_STYLE } from "@local/account/server-page";
import { signInPage } from "../../packages/integrations/src/server/signInPage.js";
import { singleUserServer } from "../../packages/single-user/src/server/gate.js";
import { theme } from "../../src/theme/index.js";

// The pages the server writes itself (the single-user gate's, the one /open leaves from, a sign-in's result) are in
// Mercbot's look outside the shell (docs/ui-style.md, sections 1, 2, 6 and "Front page"): the theme's roles, light and
// dark, and no colour of their own; the type scale's sizes at 400 and 600; the pill for filled buttons.
const generated = materialThemes(theme.seed, theme.colors);

/** Every hex colour written in `text`, but the roles' own declarations (`--role:#hex`) and Mercbot's logo's artwork. */
const ownColours = (text) => [...text.replace(/--[\w-]+:#[0-9a-f]{6}/giu, "").replace(/<svg class="logo"[\s\S]*?<\/svg>/gu, "").matchAll(/#[0-9a-f]{3,8}\b/giu)].map(([hex]) => hex);

test("a server page's roles are the theme's, as its seed makes them, light and dark", () => {
  for (const scheme of ["light", "dark"]) {
    for (const [role, value] of Object.entries(PAGE_ROLES[scheme])) {
      assert.equal(value, generated[scheme].colors[role], `${scheme} ${role}`);
    }
  }
});

test("a sign-in's result page takes its colours from the roles alone, at 400 and 600, its buttons pills", () => {
  const pages = [
    signInPage("Couldn't connect", "No."),
    signInPage("Your organisation needs to approve Mercbot", "Ask.", { approval: "https://admin.example/approve" }),
    signInPage("Connected to GitHub", "Next.", { connected: true, next: { href: "https://github.example/install", label: "Install on GitHub" } })
  ];
  for (const page of pages) {
    assert.ok(page.includes(`<style>${PAGE_STYLE}</style>`), "the server page's look");
    assert.match(page, /<main [^>]*><svg class="logo" width="56" height="56" aria-hidden="true" focusable="false" [^>]*viewBox="0 0 100 100">/u, "Mercbot's cloud over the title");
    assert.deepEqual(ownColours(page), [], "no colour of its own");
    assert.deepEqual([...page.matchAll(/font-weight:(\d+)/gu)].map(([, weight]) => weight).filter((weight) => !["400", "600"].includes(weight)), []);
    assert.match(page, /\.approval button,\.main,\.plain\{[^}]*height:30px;padding:0 14px;border:0;border-radius:15px;[^}]*font-size:13px/u);
    assert.match(page, /\.main\{background:var\(--inverse-surface\);color:var\(--inverse-on-surface\)\}/u, "the main action is the dark pill");
  }
});

test("the single-user gate's page is in the same look, its words alone", async (context) => {
  const server = singleUserServer("k".repeat(64))(() => assert.fail("the gate answers a browser without the key itself"));
  await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
  context.after(() => server.close());
  const answer = await fetch(`http://127.0.0.1:${server.address().port}/`);
  const page = await answer.text();
  assert.equal(answer.status, 401);
  assert.ok(page.includes(`<style>${PAGE_STYLE}</style>`), "the server page's look");
  assert.match(page, /<meta name="viewport" content="width=device-width, initial-scale=1">/u, "sized for a phone");
  assert.match(page, /<body><p>To open Mercbot, run <code>mercbot open<\/code> in a terminal on this computer\.<\/p><\/body>/u);
  assert.deepEqual(ownColours(page), [], "no colour of its own");
});
