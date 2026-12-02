import type { TestInfo } from "@playwright/test";
import { connectTestDb, expect, HOME, homeApi, openShell, seedChat, shell, test, type Page } from "./harness";

// A chat's computer (D14, D16, D-197), on the Test Preview target, with a public chat of the test's own in the fixture
// home with Otto and Vera in it. The chat has one computer, run by its leader (Otto, the first bot): Chat details →
// Computer shows "This chat's computer", "Run by Otto", that it belongs to this chat and who can watch it and use what's
// signed in on it, its state, and what's signed in on it (Gmail and a coding tool, as its saved browser lists them).
// Take over gives the person control: the live view says so, the server keeps it and the chat has a line for it; Hand
// back gives it back, with its own line. Make leader on Vera makes her run it, with its line. Screenshots light, dark
// and phone of the Computer tab, asleep and with the person in control, are the output. The test deletes the chat it
// makes, and its computer with it.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/chat-computers.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

/** Light and dark, then light at a phone's width (390 by 844) once `atPhone` has shown the screen there. */
async function shots(page: Page, testInfo: TestInfo, name: string, atPhone?: () => Promise<unknown>) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
    await page.screenshot({ path: testInfo.outputPath(`${name}-${scheme}.png`), animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await atPhone?.();
  await page.screenshot({ path: testInfo.outputPath(`${name}-phone.png`), animations: "disabled" });
  if (size) await page.setViewportSize(size);
}

test("Chat details → Computer shows the chat's one computer, run by its leader; Take over then Hand back moves its control; Make leader changes who runs it", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let chatId = "";
  try {
    const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
    const homeId = String(home.id);
    const me = String(home.owner_user_id);
    const botId = async (name: string) => String((await knex("bots").where({ workspace_id: homeId, name }).first()).id);
    const [otto, vera] = [await botId("Otto"), await botId("Vera")];
    const title = `Errands ${Date.now().toString(36)}`;
    const made = await seedChat(knex, { homeId, title, people: [me], bots: [otto, vera], madeBy: me });
    chatId = made.id;
    // What the chat's saved browser lists as signed in: a website and a coding tool (C's sign_ins).
    const since = new Date().toISOString();
    await knex("chat_browser_state").insert({
      conversation_id: chatId,
      workspace_id: homeId,
      sign_ins: JSON.stringify([{ label: "Gmail", kind: "site", since }, { label: "Claude Code", kind: "coding", since }])
    });

    await openShell(page, `?chat=${chatId}`);
    await shell.chat(page).getByRole("button", { name: `${title} details`, exact: true }).click();
    const details = shell.details(page, "Chat details");
    await details.getByRole("tab", { name: "Computer", exact: true }).click();
    const computer = details.getByRole("region", { name: "This chat's computer" });

    // One computer, the chat's, run by its leader.
    const line = `It belongs to this chat. The chat is public, so everyone in ${home.name} can watch it and use what's signed in on it.`;
    await expect(computer.locator(".mb-chat-computer")).toHaveCount(1);
    await expect(computer.locator(".mb-chat-computer__name")).toHaveText("This chat's computer");
    await expect(computer.locator(".mb-chat-computer__leader")).toHaveText("Run by Otto");
    await expect(computer.locator(".mb-chat-computer__line")).toHaveText(line);
    await expect(computer.locator(".mb-chat-computer__state")).toHaveText("Asleep");
    await expect(computer.getByText("Signed in on it", { exact: true })).toBeVisible();
    await expect(computer.locator(".mb-chat-computer__signins li")).toHaveText(["Gmail", "Claude Code (coding)"]);
    await expect(computer.getByRole("button", { name: "Watch", exact: true })).toBeEnabled();
    await expect(computer.getByRole("button", { name: "Take over", exact: true })).toBeEnabled();
    await shots(page, testInfo, "chat-computers", async () => {
      if (!(await computer.isVisible())) await shell.chat(page).getByRole("button", { name: "Chat details" }).click();
      await expect(computer.locator(".mb-chat-computer")).toHaveCount(1);
    });

    // Take it over: the live view says the person has control, and the server keeps it.
    const computerPath = `/api${HOME}/chats/${chatId}/computer`;
    const tookOver = page.waitForResponse((response) => response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${computerPath}/take-over`);
    await computer.getByRole("button", { name: "Take over", exact: true }).click();
    const { control } = await (await tookOver).json();
    expect(String(control.userId)).toBe(me);
    const live = page.getByRole("dialog", { name: "This chat's computer" });
    await expect(live.locator(".mb-live__whose")).toHaveText(`Run by Otto · ${line}`);
    await expect(live.getByText("You have control. Otto waits until you hand it back.")).toBeVisible();
    const held = await knex("chat_computers").where({ conversation_id: chatId }).first();
    expect(String(held.controlled_by)).toBe(me);

    // Hand back, from the live view: its leader has it again, and Take over is offered again.
    const handedBack = page.waitForResponse((response) => response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${computerPath}/hand-back`);
    await live.getByRole("button", { name: "Hand back", exact: true }).click();
    expect((await (await handedBack).json()).control).toBeNull();
    expect((await knex("chat_computers").where({ conversation_id: chatId }).first()).controlled_by).toBeNull();
    await expect(live.getByText("You have control. Otto waits until you hand it back.")).toHaveCount(0);
    if (await live.isVisible()) await live.getByRole("button", { name: "Close the live view" }).click();
    await expect(computer.getByRole("button", { name: "Take over", exact: true })).toBeEnabled();
    await expect(computer.getByRole("button", { name: "Hand back", exact: true })).toHaveCount(0);

    // Taken over again (through the server, so no live view covers the panel): it says who has control and offers Hand
    // back in place of Take over; Hand back there gives it back.
    const api = await homeApi(page);
    expect(String((await api.post(`/chats/${chatId}/computer/take-over`)).control.userId)).toBe(me);
    await expect(computer.locator(".mb-chat-computer__state")).toHaveText("Awake · You have control");
    await expect(computer.getByRole("button", { name: "Hand back", exact: true })).toBeVisible();
    await expect(computer.getByRole("button", { name: "Take over", exact: true })).toHaveCount(0);
    await shots(page, testInfo, "computers-in-control", async () => {
      if (!(await computer.isVisible())) await shell.chat(page).getByRole("button", { name: "Chat details" }).click();
      await expect(computer.locator(".mb-chat-computer__state")).toHaveText("Awake · You have control");
    });
    const rowHandBack = page.waitForResponse((response) => response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${computerPath}/hand-back`);
    await computer.getByRole("button", { name: "Hand back", exact: true }).click();
    expect((await (await rowHandBack).json()).control).toBeNull();
    await expect(computer.locator(".mb-chat-computer__state")).toHaveText("Awake");
    await expect(computer.getByRole("button", { name: "Take over", exact: true })).toBeEnabled();

    // Make leader on Vera, from the chat's bots: she leads it now, listed first, and runs its computer.
    await details.getByRole("tab", { name: "Chat", exact: true }).click();
    const bots = details.getByRole("region", { name: "Bots" });
    await expect(bots.locator(".mb-chat-details__member-name")).toHaveText(["Otto · leads this chat", "Vera"]);
    await expect(bots.getByRole("button", { name: "Make Otto leader", exact: true })).toHaveCount(0);
    const chosen = page.waitForResponse((response) => response.request().method() === "PUT" &&
      new URL(response.url()).pathname === `/api${HOME}/chats/${chatId}/leader`);
    await bots.getByRole("button", { name: "Make Vera leader", exact: true }).click();
    expect(String((await (await chosen).json()).chat.leaderBotId)).toBe(vera);
    await expect(bots.locator(".mb-chat-details__member-name")).toHaveText(["Vera · leads this chat", "Otto"]);
    await details.getByRole("tab", { name: "Computer", exact: true }).click();
    await expect(computer.locator(".mb-chat-computer__leader")).toHaveText("Run by Vera");

    // The chat has a line for each, as Mercbot's own.
    const lines = await knex("messages").where({ conversation_id: chatId, kind: "event" }).orderBy("id").select("role", "body");
    // Each names the person by the name the take-over answered with (computerControl.js).
    const took = `${control.name} took over the chat's computer.`;
    const gave = `${control.name} handed the chat's computer back.`;
    const leads = "Vera leads this chat now: it uses the chat's computer and runs its routines.";
    expect(lines.map((row) => [row.role, String(row.body.text)])).toEqual([
      ["system", took], ["system", gave], ["system", took], ["system", gave], ["system", leads]
    ]);
  } finally {
    if (page.url() !== "about:blank") await page.goto("about:blank");
    // Through the server first, so the computer it woke goes to sleep with the chat (C); the rows go either way.
    if (chatId) {
      await (await homeApi(page)).answer("DELETE", `/chats/${chatId}`).catch(() => null);
      await knex("conversations").where({ id: chatId }).del();
    }
    await knex.destroy();
  }
});
