import { connectTestDb, expect, homeWithBen, openShell, shell, test, type Page } from "./harness";

// The sidebar draws again only the rows a change changes (Speed pass, M1-1): each row is memoised on what it shows
// (MercbotChatList.vue v-memo: its chat, its line, draft, typing, mood, selected), so hovering across the rooms of a long
// list, or opening one, redraws the rows whose look changed, never every row. Client tests render components for the
// server, where nothing is drawn twice, and a row drawn again with nothing changed leaves the DOM as it was, so this
// counts the draws themselves in the production build: each sidebar row is a MercbotSidebarRow, found by walking Vue's
// tree from the page's root (#app's _vnode, which a production build keeps), and its render is wrapped to count each
// draw by the row's name. On a home of the test's own (harness.ts homeWithBen) with 64 rooms, each with the owner, the
// bot Chef and one message, and its starter apps Calendar, Contacts and To-dos, with Calendar's bot Planner (D-277), made
// before the page opens (homeOpened) so no bot comes in while draws are counted; the home goes when the test ends. The
// apps' rows are in the sidebar too (D-35, 2026-12-07) and, like the rooms not hovered or opened, are never drawn again.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/sidebar-redraws.spec.ts
test.use({ apiGuard: true });

const ROOMS = 64;

/** From now on, each sidebar row's draws are counted by its name, from zero. */
const countRowDraws = (page: Page) => page.evaluate(() => {
  const counted = window as unknown as { rowDraws: Record<string, number> };
  counted.rowDraws = {};
  type Instance = { type?: { __name?: string }; props: { name?: string }; render: (...args: unknown[]) => unknown; subTree: unknown; counting?: boolean };
  type VNode = { component?: Instance | null; suspense?: { activeBranch: unknown } | null; children?: unknown };
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const vnode = node as VNode;
    const instance = vnode.component;
    if (instance) {
      if (instance.type?.__name === "MercbotSidebarRow" && !instance.counting) {
        instance.counting = true;
        const render = instance.render;
        instance.render = function draw(this: unknown, ...args: unknown[]) {
          const name = String(instance.props.name);
          counted.rowDraws[name] = (counted.rowDraws[name] || 0) + 1;
          return render.apply(this, args);
        };
      }
      walk(instance.subTree);
      return;
    }
    if (vnode.suspense) walk(vnode.suspense.activeBranch);
    if (Array.isArray(vnode.children)) vnode.children.forEach(walk);
  };
  walk((document.querySelector("#app") as unknown as { _vnode: unknown })._vnode);
});
const rowDraws = (page: Page) => page.evaluate(() => (window as unknown as { rowDraws: Record<string, number> }).rowDraws);

test("hovering across rooms and opening one redraw only the rows they change, not the other rows of 64 rooms", async ({ page }) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  try {
    // The rooms as seedChat and seedMessages write them, in four statements rather than 256 (one at a time they took
    // 2.3 s, test pass 2026-12-12): each room made, active and written a millisecond after the room before, so they're in
    // the order one at a time made them, the newest last.
    const later = (n: number) => knex.raw("now() + ? * interval '1 millisecond'", [n]);
    const made = await knex("conversations").insert(Array.from({ length: ROOMS }, (_, k) => ({
      workspace_id: home.homeId, kind: "public", title: `Room ${k + 1}`, everyone: false, bots_join_in: false, made_by: home.owner,
      created_at: later(k), last_activity_at: later(k)
    }))).returning(["id", "title"]);
    const rooms = made.sort((one, other) => Number(one.title.slice(5)) - Number(other.title.slice(5))).map((row) => String(row.id));
    await knex("chat_people").insert(rooms.map((id) => ({ conversation_id: id, workspace_id: home.homeId, user_id: home.owner })));
    await knex("chat_bots").insert(rooms.map((id) => ({ conversation_id: id, workspace_id: home.homeId, bot_id: home.chef, position: 0 })));
    await knex("messages").insert(rooms.map((id, k) => ({
      workspace_id: home.homeId, conversation_id: id, author_user_id: home.owner, role: "user", kind: "text",
      body: JSON.stringify({ text: `Hello room ${k + 1}` }), created_at: later(k)
    })));
    await openShell(page, `?chat=${rooms[0]}`, home.path);
    // The home's bots and its apps, each section's rows by name (a row's name is its own, then its marks), in order.
    await shell.expectRows(shell.section(page, "Bots"), ["Mercbot", "Chef", "Planner"]);
    await shell.expectRows(shell.section(page, "Apps"), ["Calendar", "Contacts", "To-dos"]);
    const room = (n: number) => shell.chatRow(page, `Room ${n}`);
    await expect(room(ROOMS)).toBeVisible();
    await expect(room(1)).toHaveAttribute("aria-current", "page");
    await expect(shell.chat(page).getByText("Hello room 1", { exact: true })).toBeVisible();
    await shell.chat(page).hover();

    // Ten rooms hovered in turn, then away: each one's face looks at the pointer and back, so each is drawn twice. They are
    // the newest ten, at the top of Rooms, in view without scrolling: the pointer goes straight to each, and the list
    // never scrolls under a resting pointer (which would really hover other rows).
    const hovered = Array.from({ length: 10 }, (_, k) => ROOMS - k);
    for (const n of hovered) await expect(room(n)).toBeInViewport({ ratio: 1 });
    await countRowDraws(page);
    for (const n of hovered) {
      const box = await room(n).boundingBox();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    }
    await shell.chat(page).hover();
    await expect.poll(() => rowDraws(page)).toEqual(Object.fromEntries(hovered.map((n) => [`Room ${n}`, 2])));

    // Opening Room 12: the rows drawn again are Room 12's (hovered, then open) and Room 1's (no longer open), no others.
    await countRowDraws(page);
    await room(12).click();
    await expect(room(12)).toHaveAttribute("aria-current", "page");
    await expect(shell.chat(page).getByText("Hello room 12", { exact: true })).toBeVisible();
    await shell.chat(page).hover();
    await expect.poll(async () => Object.keys(await rowDraws(page)).sort()).toEqual(["Room 1", "Room 12"]);
  } finally {
    await home.remove();
    await knex.destroy();
  }
});
