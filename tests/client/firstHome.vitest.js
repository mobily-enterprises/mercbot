import { describe, expect, it, vi } from "vitest";
import { buttonNamed, keepsFocus, rendered, textOf } from "./ssrRendered.js";

// A person's first home, made by them as Mercbot first opens (D-295, MercbotFirstHome.vue), as a conversation (D-322): a
// big Mercbot asks one question at a time, the person's own name first, which the welcome greets them by (D-304), then
// where they are (firstHomeCountry.vitest.js), then Amazing! or Classic while this device hasn't chosen, then the home's name, which can be renamed, then its web address,
// started from the name, said in bold to be for good and shown as JSKIT keeps it; Create home saves that name, the
// country and the currency, then makes the home there. The homes and profile
// routes are stand-ins that record what they were asked, the home answered as JSKIT would make it; the person is the
// signed-in user the page's context holds.
const stand = vi.hoisted(() => ({ asked: [], answer: null, taken: [], calls: [], merged: [], user: null }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({
  ...(await original()),
  useHomes: () => ({
    addressTaken: async (slug) => stand.taken.includes(slug),
    create: async (name, slug) => {
      stand.asked.push([name, slug]);
      stand.calls.push("home");
      return stand.answer ? stand.answer(name, slug) : { id: "7", slug, name, role: "owner" };
    }
  })
}));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return {
    ...real,
    accountApi: {
      ...real.accountApi,
      saveName: async (displayName) => { stand.calls.push(`name:${displayName}`); },
      setCountry: async (country) => { stand.calls.push(`country:${country}`); },
      setCurrency: async (code) => { stand.calls.push(`currency:${code}`); }
    }
  };
});
vi.mock("@jskit-ai/shell-web/client/placement", async () => {
  const { shallowRef } = await import("vue");
  return {
    useWebPlacementContext: () => {
      const context = shallowRef({ user: stand.user });
      return { context, mergeContext: (value) => { stand.merged.push(value); } };
    }
  };
});
const { default: MercbotFirstHome } = await import("../../src/components/mercbot/MercbotFirstHome.vue");
const { toHomeSlug } = await import("../../src/components/mercbot/homeAddress.js");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");

/** The screen for someone whose homes are `homes`, after `drive`: its words, HTML, and the homes it said `made`. */
async function screen(drive = () => {}, { homes = [], answer = null, taken = [], user = { displayName: "Sam Smith", email: "sam@example.test" } } = {}) {
  Object.assign(stand, { asked: [], answer, taken, calls: [], merged: [], user });
  const made = [];
  const shown = await rendered(MercbotFirstHome, { homes, onMade: (home) => made.push(home) }, drive);
  return { ...shown, made, asked: stand.asked };
}

/** What the person types: an address and a name, at the last question, having said they're in Australia. */
const typed = (address, name) => (setup) => {
  setup.country = "AU";
  setup.currency = "AUD";
  setup.address = address;
  setup.name = name;
  setup.step = "address";
};
/** The one field label the screen shows now, by its id. */
const labelsIn = (html) => [...html.matchAll(/<label class="v-label v-field-label[^"]*"[^>]*for="([^"]+)">(?:<!--[^>]*-->)*([^<]+)/gu)].map(([, id, words]) => [id, words]);

describe("a person's first home", () => {
  it("has a big Mercbot ask the person's name first, one question at a time", async () => {
    const { html } = await screen();
    expect(textOf(html.match(/<h1[^>]*>[\s\S]*?<\/h1>/u)[0])).toBe("Hi! I'm Mercbot. What should I call you?");
    expect(labelsIn(html)).toEqual([["mb-first-home-person", "Your name"]]);
    expect(buttonNamed(html, "Next")).toEqual({ type: "submit", class: "mb-set-pill mb-set-pill--dark mb-first-home__button" });
  });

  it("asks where the person is next, then Amazing! or Classic while this device hasn't chosen, then the home's name, then its web address from it", async () => {
    shellPreferences.mode = "";
    const asked = [];
    await screen((setup) => {
      setup.person = "Sam Smith";
      setup.next();
      asked.push([setup.step, setup.said.ask]);
      Object.assign(setup, { country: "AU", currency: "AUD" });
      setup.next();
      asked.push([setup.step, setup.said.ask]);
      shellPreferences.mode = "amazing";
      setup.next();
      asked.push([setup.step, setup.said.ask]);
      setup.name = "The Smiths";
      setup.next();
      asked.push([setup.step, setup.said.ask, setup.address]);
    });
    expect(asked).toEqual([
      ["country", "Where are you? I'll keep things local for you."],
      ["mode", "Nice to meet you, Sam! How do you want to use me?"],
      ["name", "What shall we call your home?"],
      ["address", "And its web address?", "the-smiths"]
    ]);
  });

  it("doesn't ask Amazing! or Classic where this device chose, and Back goes to the question before", async () => {
    shellPreferences.mode = "classic";
    const steps = [];
    await screen((setup) => {
      Object.assign(setup, { country: "AU", currency: "AUD", step: "country" });
      setup.next();
      steps.push(setup.step);
      setup.back();
      steps.push(setup.step);
    });
    expect(steps).toEqual(["name", "country"]);
  });

  it("says the web address is for good at its question, as JSKIT keeps it", async () => {
    const { html, text } = await screen(typed("", "Smith family"));
    expect(labelsIn(html)).toEqual([["mb-first-home-address", "Web address"]]);
    expect(html).toMatch(/<p class="mb-home-address__warning"><i class="[^"]*" [^>]*aria-hidden="true"><svg[\s\S]*?<\/i><strong>This web address can't be changed later\.<\/strong><\/p>/u);
    expect(text).toContain("Use lowercase letters, numbers and hyphens.");
    expect(buttonNamed(html, "Create home")).toEqual({ type: "submit", class: "mb-set-pill mb-set-pill--dark mb-first-home__button" });
  });

  it("shows the web address it will be as JSKIT keeps it, while it's typed, on a line of its own with the typed part in bold", async () => {
    const { html, text } = await screen(typed("  The Smiths' HOME!! ", ""));
    // Without https://: this copy's host (none in a test), /w/, then what was typed, in bold.
    expect(html).toMatch(/<p class="mb-home-address__where"><span class="mb-home-address__start">\/w\/<\/span><strong>the-smiths-home<\/strong><\/p>/u);
    expect(text).not.toContain("Use lowercase letters, numbers and hyphens.");
    expect(toHomeSlug(`${"a".repeat(47)} b`), "cut at 48, never ending in a hyphen").toBe("a".repeat(47));
    expect(toHomeSlug("--- !!! ---")).toBe("");
  });

  it("makes the home at the address and with the name typed, then goes there", async () => {
    const { asked, made } = await screen(async (setup) => {
      typed("The Smiths", " Smith family ")(setup);
      await setup.make();
    });
    expect([asked, made]).toEqual([[["Smith family", "the-smiths"]], [{ id: "7", slug: "the-smiths", name: "Smith family", role: "owner" }]]);
  });

  it("refuses an address with nothing to keep, in place, and makes nothing", async () => {
    const { text, asked } = await screen(async (setup) => {
      typed(" !!! ", "Smith family")(setup);
      await setup.make();
    });
    expect([text.includes("A home needs a web address: use letters or numbers."), asked]).toEqual([true, []]);
  });

  it("refuses an address one of the person's homes has, in place, before making anything", async () => {
    const { setup, asked } = await screen(async (state) => {
      typed("Smiths", "Smith family")(state);
      await state.make();
    }, { homes: [{ slug: "smiths" }] });
    expect([setup.addressProblem, asked]).toEqual(["You already have a home at this web address.", []]);
  });

  it("refuses an address another home anywhere has, in place, before making anything", async () => {
    const { setup, asked, made } = await screen(async (state) => {
      typed("Smiths", "Smith family")(state);
      await state.make();
    }, { taken: ["smiths"] });
    expect([setup.addressProblem, asked, made]).toEqual(["Another home has this web address: choose another.", [], []]);
  });

  it("refuses an empty name in place, and makes nothing", async () => {
    const { setup, asked } = await screen(async (state) => {
      typed("smiths", "   ")(state);
      await state.make();
    });
    expect([setup.nameProblem, setup.step, asked]).toEqual(["A home needs a name.", "name", []]);
  });

  it("says the address the home got when another home had the one asked for, and goes there only with Go to home", async () => {
    const answer = (name) => ({ id: "8", slug: "smiths-2", name, role: "owner" });
    const { html, text, made } = await screen(async (setup) => {
      typed("smiths", "Smith family")(setup);
      await setup.make();
    }, { answer });
    expect(made).toEqual([]);
    expect(text).toContain("Another home has that web address, so yours is at /w/smiths-2.");
    expect(buttonNamed(html, "Go to home")).not.toBe(null);

    const went = await screen(async (setup) => {
      typed("smiths", "Smith family")(setup);
      await setup.make();
      await setup.make();
    }, { answer });
    expect([went.made, went.asked]).toEqual([[{ id: "8", slug: "smiths-2", name: "Smith family", role: "owner" }], [["Smith family", "smiths"]]]);
  });

  it("says Creating… while the home is made, keeping the button focusable", async () => {
    const { html } = await screen((setup) => {
      typed("smiths", "Smith family")(setup);
      setup.busy = true;
    });
    expect(keepsFocus(buttonNamed(html, "Creating…"))).toEqual(["enabled", "true"]);
  });

  it("says a home that couldn't be made in place, keeping what was typed", async () => {
    const answer = () => { throw Object.assign(new TypeError("Failed to fetch"), { status: 0 }); };
    const { setup, made } = await screen(async (state) => {
      typed("smiths", "Smith family")(state);
      await state.make();
    }, { answer });
    expect([setup.problem, setup.address, setup.name, made]).toEqual(["Your home couldn't be made. Couldn't reach Mercbot. Check your connection and try again.", "smiths", "Smith family", []]);
  });

  // D-304: the welcome greets the person by their name, so it's asked before the home is made.
  it("asks the person's name, empty when it's only what JSKIT made from their email, else as it is", async () => {
    const made = await screen(() => {}, { user: { displayName: "pat.lee+home", email: "pat.lee+home@example.test" } });
    const given = await screen(() => {}, { user: { displayName: "Pat Lee", email: "pat@example.test" } });
    expect([made.setup.person, given.setup.person]).toEqual(["", "Pat Lee"]);
    expect(given.text).toContain("What your bots call you. You can change it any time in Your account.");
  });

  it("saves the person's name, then the country and the currency, before making the home, and the page then shows the name", async () => {
    const { asked, made } = await screen(async (setup) => {
      typed("smiths", "Smith family")(setup);
      setup.person = "  Kim  ";
      await setup.make();
    }, { user: { displayName: "kim", email: "kim@example.test" } });
    expect(stand.calls).toEqual(["name:Kim", "country:AU", "currency:AUD", "home"]);
    expect(stand.merged).toEqual([{ user: { displayName: "Kim", email: "kim@example.test" } }]);
    expect([asked.length, made.length]).toEqual([1, 1]);
  });

  it("keeps a name that didn't change, saving no name", async () => {
    await screen(async (setup) => {
      typed("smiths", "Smith family")(setup);
      await setup.make();
    });
    expect(stand.calls).toEqual(["country:AU", "currency:AUD", "home"]);
  });

  it("refuses no name, in place, before making anything", async () => {
    const { setup, asked } = await screen(async (state) => {
      typed("smiths", "Smith family")(state);
      await state.make();
    }, { user: { displayName: "kim", email: "kim@example.test" } });
    expect([setup.personProblem, setup.step, stand.calls, asked]).toEqual(["Say what your bots should call you.", "person", [], []]);
  });
});
