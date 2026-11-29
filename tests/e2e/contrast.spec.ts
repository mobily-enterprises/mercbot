import { expect, test, textContrast } from "./harness";

// The browser suite's contrast read (harness.ts textContrast), on pages made for each case. It reads a text as it
// stays, once what it reads has stopped moving, composes what lies behind it as the browser does, and says so when it
// can't decide instead of answering a ratio for something else.

test("a text read while its colour still changes is read once it has settled", async ({ page }) => {
  await page.setContent(`<style>body { margin: 0; background: #fff } p { color: #fff; transition: color 600ms linear } p.on { color: #000 }</style>
    <p>Fading in</p>`);
  const text = page.locator("p");
  await text.evaluate((element) => element.classList.add("on"));
  expect(await textContrast(text)).toBeCloseTo(21, 5);
});

test("a colour the page computes as color(srgb ...) is read as the colour it paints", async ({ page }) => {
  // 40% black in white is #999999: 2.849:1 on white.
  await page.setContent(`<style>body { margin: 0; background: #fff } p { color: color-mix(in srgb, #000 40%, #fff) }</style><p>Grey</p>`);
  expect(await textContrast(page.locator("p"))).toBeCloseTo(2.849, 3);
});

test("a text its element fades with opacity is read as it shows", async ({ page }) => {
  // Black at half opacity on white shows as rgb(127.5, 127.5, 127.5): 3.977:1.
  await page.setContent(`<style>body { margin: 0 } div { background: #fff } p { color: #000; opacity: 0.5 }</style><div><p>Half there</p></div>`);
  expect(await textContrast(page.locator("p"))).toBeCloseTo(3.977, 3);
});

test("a text over a gradient can't be decided, and the read says why", async ({ page }) => {
  await page.setContent(`<style>body { margin: 0; background: #fff } div { background: linear-gradient(#000, #fff) } p { color: #777 }</style>
    <div><p>Over a gradient</p></div>`);
  await expect(textContrast(page.locator("p"))).rejects.toThrow("The contrast of p can't be decided: div has a background image or gradient (linear-gradient");
});

test("a text something else paints under, inside its background, can't be decided", async ({ page }) => {
  // The panel is the paragraph's sibling, so the paragraph's own backgrounds say white while it shows on black.
  await page.setContent(`<style>body { margin: 0 } .card { position: relative; background: #fff; padding: 20px }
    .panel { position: absolute; inset: 0; background: #000 } p { position: relative; color: #111 }</style>
    <div class="card"><div class="panel"></div><p>On a black panel</p></div>`);
  await expect(textContrast(page.locator("p"))).rejects.toThrow("The contrast of p can't be decided: div.panel paints at the text, over it or between it and its background");
});
