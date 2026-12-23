import { reactive, ref } from "vue";
import { describe, expect, it } from "vitest";
import AccountSettingsPreferencesSection from "../../src/components/account/settings/AccountSettingsPreferencesSection.vue";
import AccountSettingsProfileSection from "../../src/components/account/settings/AccountSettingsProfileSection.vue";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { buttonNamed, elements } from "./ssrRendered.js";

// Account details → Profile and Preferences (JSKIT's account settings, Mercbot's sections): Save submits the section's
// form, and says it's saving while it does; Replace avatar opens the avatar editor; Remove avatar shows only for a
// picture the person uploaded, and says it's removing while it does; while the section saves, removes or reads, every
// control is unavailable and the name can't be typed in. The settings runtime is a stand-in that counts each call.

/** The section rendered for `runtime`: its HTML, and what pressing its controls does (the form's submit, a button's click by its words). */
async function rendered(section, runtime) {
  const { html, drawn } = await renderedWithPresses(section, { runtime });
  const pressed = {
    submit: (event) => pressOf(drawn, "VForm", undefined, "onSubmit")(event),
    click: (name, words) => pressOf(drawn, name, words)()
  };
  return { html, pressed };
}

/** A submit event as the browser sends it: its default (reloading the page) prevented or not. */
const submitEvent = () => ({ prevented: false, preventDefault() { this.prevented = true; } });

/** A stand-in profile runtime, `busy` naming the work under way, `uploaded` whether the person uploaded their picture. */
function profileRuntime({ busy = "", uploaded = true } = {}) {
  const calls = [];
  const profile = {
    avatar: reactive({ size: 64, effectiveUrl: "", hasUploadedAvatar: uploaded }),
    initials: ref("MR"),
    form: reactive({ displayName: "Mia Rossi", email: "mia@example.com" }),
    fieldErrors: reactive({}),
    isSaving: ref(busy === "saving"),
    isDeletingAvatar: ref(busy === "removing"),
    isRefreshing: ref(busy === "reading"),
    selectedAvatarFileName: ref(""),
    submit: () => calls.push("submit"),
    openAvatarEditor: () => calls.push("openAvatarEditor"),
    removeAvatar: () => calls.push("removeAvatar")
  };
  return { runtime: { profile }, calls };
}

/** Each of the profile's buttons, by its words, as unavailable ("disabled") or not; and whether each text field is read-only. */
function profileControls(html, words) {
  const buttons = words.map((said) => {
    const button = buttonNamed(html, said);
    return button === null ? "missing" : "disabled" in button ? "disabled" : "enabled";
  });
  const fields = elements(html, /<input\b/u).map((input) => ("readonly" in input ? "read-only" : "typed"));
  return { buttons, fields };
}

describe("Account details → Profile", () => {
  it("submits the profile's form on Save profile, the page staying where it is", async () => {
    const { runtime, calls } = profileRuntime();
    const { pressed } = await rendered(AccountSettingsProfileSection, runtime);
    const event = submitEvent();
    pressed.submit(event);
    expect([calls, event.prevented]).toEqual([["submit"], true]);
  });

  it("opens the avatar editor on Replace avatar", async () => {
    const { runtime, calls } = profileRuntime();
    const { pressed } = await rendered(AccountSettingsProfileSection, runtime);
    pressed.click("MercbotPill", "Replace avatar");
    expect(calls).toEqual(["openAvatarEditor"]);
  });

  it("removes the uploaded avatar on Remove avatar", async () => {
    const { runtime, calls } = profileRuntime();
    const { pressed } = await rendered(AccountSettingsProfileSection, runtime);
    pressed.click("VBtn", "Remove avatar");
    expect(calls).toEqual(["removeAvatar"]);
  });

  it("has Replace avatar, Remove avatar and Save profile, each available, and the name to type in, while nothing is under way", async () => {
    const { runtime } = profileRuntime();
    const { html } = await rendered(AccountSettingsProfileSection, runtime);
    expect(profileControls(html, ["Replace avatar", "Remove avatar", "Save profile"]))
      .toEqual({ buttons: ["enabled", "enabled", "enabled"], fields: ["typed", "read-only"] });
  });

  it("offers no Remove avatar without a picture the person uploaded", async () => {
    const { runtime } = profileRuntime({ uploaded: false });
    const { html } = await rendered(AccountSettingsProfileSection, runtime);
    expect(profileControls(html, ["Replace avatar", "Remove avatar", "Save profile"]).buttons).toEqual(["enabled", "missing", "enabled"]);
  });

  it("says Saving profile… while it saves, every button unavailable and the name read-only", async () => {
    const { runtime } = profileRuntime({ busy: "saving" });
    const { html } = await rendered(AccountSettingsProfileSection, runtime);
    expect(profileControls(html, ["Replace avatar", "Remove avatar", "Saving profile…"]))
      .toEqual({ buttons: ["disabled", "disabled", "disabled"], fields: ["read-only", "read-only"] });
  });

  it("says Removing avatar… while it removes the picture, every button unavailable", async () => {
    const { runtime } = profileRuntime({ busy: "removing" });
    const { html } = await rendered(AccountSettingsProfileSection, runtime);
    expect(profileControls(html, ["Replace avatar", "Removing avatar…", "Save profile"]).buttons).toEqual(["disabled", "disabled", "disabled"]);
  });

  it("has every button unavailable and the name read-only while it reads the profile", async () => {
    const { runtime } = profileRuntime({ busy: "reading" });
    const { html } = await rendered(AccountSettingsProfileSection, runtime);
    expect(profileControls(html, ["Replace avatar", "Remove avatar", "Save profile"]))
      .toEqual({ buttons: ["disabled", "disabled", "disabled"], fields: ["read-only", "read-only"] });
  });
});

/** A stand-in preferences runtime, `busy` naming the work under way. */
function preferencesRuntime(busy = "") {
  const calls = [];
  const preferences = {
    form: reactive({ theme: "system", locale: "en-GB", timeZone: "Europe/London", dateFormat: "system", numberFormat: "system", currencyCode: "GBP", avatarSize: 64 }),
    options: { theme: [], locale: [], timeZone: [], dateFormat: [], numberFormat: [], currency: [], avatarSize: [] },
    fieldErrors: reactive({}),
    isSaving: ref(busy === "saving"),
    isRefreshing: ref(busy === "reading"),
    submit: () => calls.push("submit")
  };
  return { runtime: { preferences }, calls };
}

/**
 * Save's state, as profileControls reads a button, and each of the seven fields' (the country among them; available or
 * unavailable): the field a person uses, which its label names by its id, not the value a select keeps beside it.
 */
function preferencesControls(html, words) {
  const save = buttonNamed(html, words);
  const fields = elements(html, /<input\b[^>]*\sid="input-/u).map((input) => ("disabled" in input ? "disabled" : "enabled"));
  return { save: save === null ? "missing" : "disabled" in save ? "disabled" : "enabled", fields };
}

describe("Account details → Preferences", () => {
  it("submits the preferences' form on Save preferences, the page staying where it is", async () => {
    const { runtime, calls } = preferencesRuntime();
    const { pressed } = await rendered(AccountSettingsPreferencesSection, runtime);
    const event = submitEvent();
    pressed.submit(event);
    expect([calls, event.prevented]).toEqual([["submit"], true]);
  });

  it("has its seven fields (the country among them) and Save preferences available while nothing is under way", async () => {
    const { runtime } = preferencesRuntime();
    const { html } = await rendered(AccountSettingsPreferencesSection, runtime);
    expect(preferencesControls(html, "Save preferences")).toEqual({ save: "enabled", fields: Array(7).fill("enabled") });
  });

  it("says Saving preferences… while it saves, its seven fields and Save unavailable", async () => {
    const { runtime } = preferencesRuntime("saving");
    const { html } = await rendered(AccountSettingsPreferencesSection, runtime);
    expect(preferencesControls(html, "Saving preferences…")).toEqual({ save: "disabled", fields: Array(7).fill("disabled") });
  });

  it("has its seven fields and Save preferences unavailable while it reads the preferences", async () => {
    const { runtime } = preferencesRuntime("reading");
    const { html } = await rendered(AccountSettingsPreferencesSection, runtime);
    expect(preferencesControls(html, "Save preferences")).toEqual({ save: "disabled", fields: Array(7).fill("disabled") });
  });
});
