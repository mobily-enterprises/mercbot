import Fastify from "fastify";
import { registerSecurityHeaders } from "@jskit-ai/kernel/server/http";
import { config } from "../../config/server.js";
import { HOME, cleanupAfterEach, connectTestDb, deleteBot, expect, homeApi, makeBot, openShell, settingsFromPalette, shell, test, type Page } from "./harness";

// Staging and production enforce Mercbot's content policy (config/server.js): the browser runs only Mercbot's own
// scripts and connects only to Mercbot. The Test Preview runs as a test server, which sends no policy, so each of
// Mercbot's pages here is given the exact one a production server sends (JSKIT's, from Mercbot's config), and the main
// screens are walked: any script, style, frame, picture or connection the policy blocks fails the test, by name. A
// page a bot writes keeps its own sealed policy (pageHeaders.js), which refuses things on purpose, so what its frame
// is refused isn't counted. Run with: vibe64-helper playwright --target test-app test tests/e2e/content-policy.spec.ts

/** The content policy a production server sends with each of Mercbot's pages. */
async function productionPolicy() {
  const server = Fastify();
  registerSecurityHeaders(server, { config, env: { APP_ENV: "production" } });
  server.get("/", async () => "page");
  const answer = await server.inject({ method: "GET", url: "/" });
  await server.close();
  return String(answer.headers["content-security-policy"]);
}

/** Every page Mercbot serves carries `policy`, as in production; what the policy blocks, outside a bot's page, by frame. */
async function underPolicy(page: Page, policy: string) {
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const headers = response.headers();
    if (headers["content-security-policy"]) return route.fulfill({ response });
    return route.fulfill({ response, headers: { ...headers, "content-security-policy": policy } });
  });
  const blocked: string[] = [];
  page.on("console", (message) => {
    const where = message.location().url || "";
    if (/Content Security Policy/u.test(message.text()) && !/\/api\/pages\//u.test(where)) blocked.push(message.text());
  });
  await page.exposeFunction("contentPolicyBlocked", (line: string) => blocked.push(line));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      if (location.pathname.startsWith("/api/pages/")) return;
      // @ts-expect-error exposed above
      window.contentPolicyBlocked(`${location.pathname}: ${event.effectiveDirective} refused ${event.blockedURI || "inline"} (${event.sourceFile}:${event.lineNumber})`);
    });
  });
  return blocked;
}

// Each test walks one part of Mercbot's screens under the policy, and they share nothing, so they spread over the workers
// (test pass, 2026-12-12: all of them in one test took 24 s beside eight other specs, and twice that in a busier run).
test.describe.configure({ mode: "parallel" });
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

let policy = "";
test.beforeAll(async () => {
  policy = await productionPolicy();
  expect(policy).toMatch(/script-src 'self' 'wasm-unsafe-eval' 'sha256-/u);
});

test("production's content policy blocks nothing on the shell, a chat with a bot, or a page the bot wrote", async ({ page }) => {
  const blocked = await underPolicy(page, policy);

  // The shell, and the startup script that sets its theme before the splash paints.
  await page.goto("/");
  await expect(page).toHaveURL(/\/w\/[^/?]+/u);
  await openShell(page);

  // A chat with a bot, a message and its reply.
  const api = await homeApi(page);
  const bot = await makeBot(page, `Policy ${Date.now().toString(36)}`);
  cleanup.after(() => deleteBot(page, bot.id));
  await openShell(page, `?chat=${bot.chatId}`);
  await shell.composer(page).fill("Hello there");
  await shell.composer(page).press("Enter");
  await expect(shell.chat(page).getByText("Hello there")).toBeVisible();
  // A bot on Mercbot's General helper, which the stand-in model plays as no template of its gallery (tools/standInModel.mjs).
  await expect(shell.chat(page).getByText("This copy runs on a stand-in model, which only plays the bot templates' first steps.", { exact: true })).toBeVisible();

  // A page the bot wrote, open in place of the chat in its sealed frame.
  const path = "/files/bot/Pages/plain.html";
  const upload = await page.request.post(`/api${HOME}/files/upload?folder=${encodeURIComponent("/files/bot/Pages")}&bot=${bot.id}`, {
    headers: api.headers,
    multipart: { file: { name: "plain.html", mimeType: "text/html", buffer: Buffer.from("<!DOCTYPE html><title>Plain</title><h1>Plain page</h1><script>document.body.dataset.ran = 1;</script>") } }
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  await openShell(page, `?chat=${bot.chatId}&page=${encodeURIComponent(path)}&pageBot=${bot.id}&pageChat=${bot.chatId}`);
  const view = page.getByRole("region", { name: /^Page: /u });
  await expect(view.getByTitle("Page", { exact: true }).contentFrame().getByRole("heading", { name: "Plain page" })).toBeVisible();

  expect(blocked).toEqual([]);
});

test("production's content policy blocks nothing in any of Settings' sections", async ({ page }) => {
  const blocked = await underPolicy(page, policy);
  await openShell(page);
  await settingsFromPalette(page, "General");
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  await expect(sections.getByRole("button", { name: "General" })).toBeVisible();
  for (const section of await sections.getByRole("button").allTextContents()) {
    await sections.getByRole("button", { name: section.trim(), exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Settings" }).getByRole("heading").first()).toBeVisible();
  }
  await page.keyboard.press("Escape");

  expect(blocked).toEqual([]);
});

test("production's content policy blocks nothing on an app, BotApp Center's activity, or Help", async ({ page }) => {
  const blocked = await underPolicy(page, policy);
  await page.goto(`${HOME}/apps/contacts`);
  await expect(page.getByRole("columnheader", { name: "Name", exact: true })).toBeVisible();
  // The activity's changes, each a line that starts with who made it: the fixtures' are all the home's owner's.
  const knex = connectTestDb();
  const owner = await knex("workspaces").join("users", "users.id", "workspaces.owner_user_id").where("workspaces.slug", HOME.slice("/w/".length)).first("users.display_name as name");
  await knex.destroy();
  await page.goto(`${HOME}/apps?tab=activity`);
  await expect(page.getByText(new RegExp(`^${owner.name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")} \\S`, "u")).first()).toBeVisible();
  await page.goto("/help");
  await expect(page.getByRole("navigation", { name: "Help pages" }).getByText("Getting started", { exact: true })).toBeVisible();

  expect(blocked).toEqual([]);
});
