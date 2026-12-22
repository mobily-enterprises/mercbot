import { answered, connectTestDb, expect, HOME, homeApi, openShell, seedChat, shell, shots, test, type Page } from "./harness";

// A chat's computer (D14, D16, D-197), on the Test Preview target, with a public chat of the test's own in the fixture
// home with Otto and Vera in it. The chat has one computer, run by its leader (Otto, the first bot): Chat details →
// Computer shows "This chat's computer", "Run by Otto", that it belongs to this chat and who can watch it and use what's
// signed in on it, its state, and what's signed in on it (Gmail and a coding tool, as its saved browser lists them).
// Take over gives the person control: the live view says so, the server keeps it and the chat has a line for it; Hand
// back gives it back, with its own line. Make leader on Vera makes her run it, with its line. Screenshots light, dark
// and phone of the Computer tab, asleep and with the person in control, are the output. Each test deletes the chat it
// makes, and its computer with it.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/chat-computers.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

type Db = ReturnType<typeof connectTestDb>;

let knex: Db;
let chatId = "";
test.beforeEach(() => {
  knex = connectTestDb();
  chatId = "";
});
test.afterEach(async ({ page }) => {
  if (page.url() !== "about:blank") await page.goto("about:blank");
  // Through the server first, so the computer it woke goes to sleep with the chat (C); the rows go either way.
  if (chatId) {
    await (await homeApi(page)).answer("DELETE", `/chats/${chatId}`).catch(() => null);
    await knex("conversations").where({ id: chatId }).del();
  }
  await knex.destroy();
});

/**
 * A public chat of the test's own in the fixture home, with Otto and Vera, whose saved browser lists a website and a
 * coding tool as signed in, open on Chat details' Computer tab.
 */
async function errandsComputer(page: Page) {
  const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
  const homeId = String(home.id);
  const me = String(home.owner_user_id);
  const botId = async (name: string) => String((await knex("bots").where({ workspace_id: homeId, name }).first()).id);
  const [otto, vera] = [await botId("Otto"), await botId("Vera")];
  const title = `Errands ${Date.now().toString(36)}`;
  chatId = String((await seedChat(knex, { homeId, title, people: [me], bots: [otto, vera], madeBy: me })).id);
  // What the chat's saved browser lists as signed in: a website and a coding tool (C's sign_ins).
  const since = new Date().toISOString();
  await knex("chat_browser_state").insert({
    conversation_id: chatId,
    workspace_id: homeId,
    sign_ins: JSON.stringify([{ label: "Gmail", kind: "site", since }, { label: "Claude Code", kind: "coding", since }])
  });
  await openShell(page, `?chat=${chatId}`);
  await shell.chatChip(page, title).click();
  const details = shell.details(page, "Chat details");
  await details.getByRole("tab", { name: "Computer", exact: true }).click();
  const computer = details.getByRole("region", { name: "This chat's computer" });
  const line = `It belongs to this chat. The chat is public, so everyone in ${home.name} can watch it and use what's signed in on it.`;
  return { me, vera, details, computer, line, computerPath: `/api${HOME}/chats/${chatId}/computer` };
}

/** The chat's lines, as Mercbot's own: [role, text], in order. */
const chatLines = async () => (await knex("messages").where({ conversation_id: chatId, kind: "event" }).orderBy("id").select("role", "body"))
  .map((row) => [row.role, String(row.body.text)]);

test("Chat details → Computer shows the chat's one computer, run by its leader, who may use it and what's signed in on it", async ({ page }, testInfo) => {
  const { computer, line } = await errandsComputer(page);
  await expect(computer.getByText("This chat's computer", { exact: true })).toHaveCount(1);
  await expect(computer.getByText("Run by Otto", { exact: true })).toBeVisible();
  await expect(computer.getByText(line, { exact: true })).toBeVisible();
  await expect(computer.getByText("Off", { exact: true })).toBeVisible();
  await expect(computer.getByText("Signed in on it", { exact: true })).toBeVisible();
  await expect(computer.getByRole("listitem")).toHaveText(["Gmail", "Claude Code (coding)"]);
  await expect(computer.getByRole("button", { name: "Watch", exact: true })).toBeEnabled();
  await expect(computer.getByRole("button", { name: "Take over", exact: true })).toBeEnabled();
  await shots(page, testInfo, "chat-computers", async () => {
    if (!(await computer.isVisible())) await shell.chat(page).getByRole("button", { name: "Chat details" }).click();
    await expect(computer.getByText("This chat's computer", { exact: true })).toHaveCount(1);
  });
});

test("Take over gives the person the chat's computer, and Hand back gives it back to its leader, each with its line", async ({ page }, testInfo) => {
  const { me, computer, line, computerPath } = await errandsComputer(page);
  // Take it over: the live view says the person has control, and the server keeps it.
  const tookOver = answered(page, "POST", `${computerPath}/take-over`);
  await computer.getByRole("button", { name: "Take over", exact: true }).click();
  const { control } = await (await tookOver).json();
  expect(String(control.userId)).toBe(me);
  const live = page.getByRole("dialog", { name: "This chat's computer" });
  await expect(live.getByText(`Run by Otto · ${line}`, { exact: true })).toBeVisible();
  await expect(live.getByText("You have control. Otto waits until you hand it back.")).toBeVisible();
  const held = await knex("chat_computers").where({ conversation_id: chatId }).first();
  expect(String(held.controlled_by)).toBe(me);

  // Hand back, from the live view, which stays open, watching: its leader has it again, and Take over is offered again.
  const handedBack = answered(page, "POST", `${computerPath}/hand-back`);
  await live.getByRole("button", { name: "Hand back", exact: true }).click();
  expect((await (await handedBack).json()).control).toBeNull();
  expect((await knex("chat_computers").where({ conversation_id: chatId }).first()).controlled_by).toBeNull();
  await expect(live.getByText("You have control. Otto waits until you hand it back.")).toHaveCount(0);
  await expect(live).toBeVisible();
  // Escape closes the view, watching, and leaves the computer on (its Turn off turns it off).
  await page.keyboard.press("Escape");
  await expect(live).toHaveCount(0);
  await expect(computer.getByRole("button", { name: "Take over", exact: true })).toBeEnabled();
  await expect(computer.getByRole("button", { name: "Hand back", exact: true })).toHaveCount(0);

  // Taken over again (through the server, so no live view covers the panel): it says who has control and offers Hand
  // back in place of Take over; Hand back there gives it back.
  const api = await homeApi(page);
  expect(String((await api.post(`/chats/${chatId}/computer/take-over`)).control.userId)).toBe(me);
  await expect(computer.getByText("On · You have control", { exact: true })).toBeVisible();
  await expect(computer.getByRole("button", { name: "Hand back", exact: true })).toBeVisible();
  await expect(computer.getByRole("button", { name: "Take over", exact: true })).toHaveCount(0);
  await shots(page, testInfo, "computers-in-control", async () => {
    if (!(await computer.isVisible())) await shell.chat(page).getByRole("button", { name: "Chat details" }).click();
    await expect(computer.getByText("On · You have control", { exact: true })).toBeVisible();
  });
  const rowHandBack = answered(page, "POST", `${computerPath}/hand-back`);
  await computer.getByRole("button", { name: "Hand back", exact: true }).click();
  expect((await (await rowHandBack).json()).control).toBeNull();
  await expect(computer.getByText("On", { exact: true })).toBeVisible();
  await expect(computer.getByRole("button", { name: "Take over", exact: true })).toBeEnabled();

  // The chat has a line for each, as Mercbot's own, naming the person by the name the take-over answered with
  // (computerControl.js).
  const took = `${control.name} took over the chat's computer.`;
  const gave = `${control.name} handed the chat's computer back.`;
  expect(await chatLines()).toEqual([["system", took], ["system", gave], ["system", took], ["system", gave]]);
});

test("Make leader on a chat's bot makes it lead the chat and run its computer, with its line", async ({ page }) => {
  const { vera, details, computer } = await errandsComputer(page);
  await expect(computer.getByText("Run by Otto", { exact: true })).toBeVisible();
  // Make leader on Vera, from the chat's bots: she leads it now, listed first, and runs its computer.
  await details.getByRole("tab", { name: "Chat", exact: true }).click();
  const bots = details.getByRole("region", { name: "Bots" });
  const members = bots.getByRole("button", { name: /^(Otto|Vera)( · |$)/u });
  await expect(members).toHaveText(["Otto · leads this chat", "Vera"]);
  await expect(bots.getByRole("button", { name: "Make Otto leader", exact: true })).toHaveCount(0);
  const chosen = answered(page, "PUT", `/api${HOME}/chats/${chatId}/leader`);
  await bots.getByRole("button", { name: "Make Vera leader", exact: true }).click();
  expect(String((await (await chosen).json()).chat.leaderBotId)).toBe(vera);
  await expect(members).toHaveText(["Vera · leads this chat", "Otto"]);
  await details.getByRole("tab", { name: "Computer", exact: true }).click();
  await expect(computer.getByText("Run by Vera", { exact: true })).toBeVisible();
  expect(await chatLines()).toEqual([["system", "Vera leads this chat now: it uses the chat's computer and runs its routines."]]);
});
