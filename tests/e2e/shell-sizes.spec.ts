import { expect, HOME, openShell, shell, test, type Page } from "./harness";

// The shell at every computer size (D-168 and D-202, amended 2026-12-07; the owner's report of a size that "renders the
// app essentially unusable": a 627 by 610px window with the rail's faces unnamed in a box a few faces high with its own
// scrollbar, and an app on show whose own bottom bar stacked over the home's bar of open apps). Widths 600 to 1300px in
// 20px steps, at 700, 915 and 1100px high, with the fixtures' Contacts app (two destinations, People and Stages) on show,
// and with a chat on show and Contacts kept in the bar: at most one bottom bar, the home's; an app's navigation the rail;
// where the sidebar is the rail, each face's name under it and a list that never scrolls sideways or gives a scrollbar
// its width; nothing wider than the window, nor than the app's frame. The tests change no records: the open apps are
// this device's (localStorage).
// Run with: vibe64-helper playwright --target test-app test tests/e2e/shell-sizes.spec.ts
test.use({ apiGuard: true });

const KEPT = `mercbot.openApps.${HOME.split("/").pop()}`;
const WIDTHS = Array.from({ length: 36 }, (_, step) => 600 + step * 20);
const HEIGHTS = [700, 915, 1100];
const bar = (page: Page) => page.getByRole("navigation", { name: "App switcher" });
const frame = (page: Page) => page.frameLocator('[data-testid="switcher-frame-contacts"]');

/** The shell with Contacts open and on show (`onShow`), else back on the chats with Contacts kept in the bar. */
async function withContacts(page: Page, { onShow }: { onShow: boolean }) {
  await page.addInitScript((key) => {
    if (sessionStorage.getItem(`${key}.cleared`)) return;
    sessionStorage.setItem(`${key}.cleared`, "1");
    localStorage.removeItem(key);
  }, KEPT);
  await page.setViewportSize({ width: 1300, height: 900 });
  await openShell(page);
  await shell.appRow(page, "Contacts").click();
  await expect(frame(page).getByText("Ben Okafor").first()).toBeVisible();
  if (onShow) return;
  await bar(page).getByTestId("switcher-chats").click();
  await expect(shell.chat(page).getByRole("textbox").first()).toBeVisible();
}

/** What the window shows at its size: the bottom bars, the rail's faces and whether anything is wider than its box. */
async function sizes(page: Page) {
  return page.evaluate(() => {
    const visible = (element: Element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
    };
    const shown = [...document.querySelectorAll("iframe")].find((element) => visible(element));
    const inside = shown?.contentDocument || null;
    const bottomBars = [...document.querySelectorAll('nav[aria-label="App switcher"]')].filter(visible).length +
      (inside ? [...inside.querySelectorAll("nav.app-nav-bar")].filter(visible).length : 0);
    const rail = document.querySelector("nav.mb-sidebar--rail");
    const list = rail?.querySelector(".mb-sidebar__bots") as HTMLElement | null;
    const faces = rail ? [...rail.querySelectorAll("button.mb-bot")].map((face) => {
      const name = face.querySelector(".mb-bot__name") as HTMLElement | null;
      return {
        label: (face.getAttribute("aria-label") || "").replace(/, unread$/u, ""),
        name: name?.textContent || "",
        named: Boolean(name) && visible(name!) && name!.getBoundingClientRect().width > 0
      };
    }) : [];
    return {
      bottomBars,
      appNavigation: inside ? (inside.querySelector("nav.app-nav-rail") ? "rail" : inside.querySelector("nav.app-nav-bar") ? "bar" : "none") : "",
      rail: Boolean(rail),
      unnamedFaces: faces.filter((face) => !face.named || face.name !== face.label).map((face) => face.label),
      listSideways: list ? list.scrollWidth > list.clientWidth : false,
      listScrollbar: list ? list.offsetWidth - list.clientWidth : 0,
      pageWider: document.documentElement.scrollWidth > window.innerWidth,
      frameWider: inside ? inside.documentElement.scrollWidth > inside.documentElement.clientWidth : false
    };
  });
}

for (const height of HEIGHTS) {
  for (const onShow of [true, false]) {
    test(`${onShow ? "with an app on show" : "with a chat on show"} at ${height}px high, from 600 to 1300px wide: one bottom bar, named faces in the rail, nothing too wide`, async ({ page }) => {
      test.setTimeout(240_000);
      await withContacts(page, { onShow });
      const wrong: Array<{ width: number } & Awaited<ReturnType<typeof sizes>>> = [];
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height });
        // The sidebar is the rail under 704px (docs/ui-style.md, section 7), with the faces it holds.
        await expect(page.locator("nav.mb-sidebar--rail")).toHaveCount(width < 704 ? 1 : 0);
        if (width < 704) await expect(page.locator("nav.mb-sidebar--rail button.mb-bot").first()).toBeVisible();
        if (onShow) await expect(frame(page).locator("nav.app-nav-rail")).toBeVisible();
        else await expect(shell.chat(page)).toBeVisible();
        await expect(bar(page)).toBeVisible();
        const seen = await sizes(page);
        const expected = {
          ...seen,
          bottomBars: 1,
          appNavigation: onShow ? "rail" : "",
          unnamedFaces: [],
          listSideways: false,
          listScrollbar: 0,
          pageWider: false,
          frameWider: false
        };
        if (JSON.stringify(seen) !== JSON.stringify(expected)) wrong.push({ width, ...seen });
      }
      expect(wrong).toEqual([]);
    });
  }
}
