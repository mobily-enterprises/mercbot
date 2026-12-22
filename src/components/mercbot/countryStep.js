import { ref } from "vue";
import { currencyOf, guessCountry, isCountry } from "@local/account/shared/countries";
import { accountApi } from "./accountApi.js";

// The person's country and preferred currency, asked on the start page (MercbotFirstHome.vue) and, for anyone without a
// country, before a home opens (MercbotCountryAsk.vue): the same check and the same save for both, and the person's
// country read once for the page and kept, so changing home never reads it again; Preferences and Mercbot's changes
// (preferencesFromLine.js) keep it up to date.

/** What's missing before the country step can go on, said in place: "" when nothing is. */
export function countryProblem(country, currency) {
  if (!isCountry(country)) return "Say which country you're in.";
  if (!/^[A-Z]{3}$/u.test(String(currency || ""))) return "Choose your currency.";
  return "";
}

// readable-check: allow module-state - shared resource: the person's country as this page read or saved it, one read for the page load
const kept = { reading: null, country: null };

/** The signed-in person's country ("IT"), or null while they haven't said: read once for the page, again after a failure. */
export function readCountry() {
  kept.reading ||= accountApi.country().then((answer) => {
    kept.country = answer?.country ?? null;
    return kept.country;
  }, (error) => {
    kept.reading = null;
    throw error;
  });
  return kept.reading;
}

/** The person's country as this page knows it now, without reading: null until read, or when they haven't said. */
export const knownCountry = () => kept.country;

/** Notes `country` as the person's, saved already (Mercbot saved it when asked), so the page reads it no more. */
export function noteCountry(country) {
  kept.country = country;
  kept.reading = Promise.resolve(country);
}

/**
 * The country step's country and currency as an asker starts them (the start page, the question before a home): the
 * browser's guess and its currency at once, then, from `start()`, the person's own country where they have one (someone
 * who left every home), and their own currency where it isn't JSKIT's default (USD), which then stays whatever the
 * country (`follows` false). `start()` reads once; a read that fails leaves the guess. Saving waits for it.
 */
export function useCountryChoice() {
  const country = ref(guessCountry() || "");
  const currency = ref(currencyOf(country.value) || "");
  const follows = ref(true);
  let started = null;
  function start() {
    started ||= Promise.all([readCountry().catch(() => null), accountApi.settings().catch(() => null)]).then(([own, settings]) => {
      if (own) {
        country.value = own;
        currency.value = currencyOf(own);
      }
      const chosen = settings?.data?.attributes?.preferences?.currencyCode;
      if (!chosen || chosen === "USD") return;
      currency.value = chosen;
      follows.value = false;
    });
    return started;
  }
  return { country, currency, follows, start };
}

/** Saves the person's country and keeps it as this page's (Preferences, and a Mercbot change's Undo). */
export async function keepCountry(country) {
  await accountApi.setCountry(country);
  noteCountry(country);
}

/** Saves the person's country, then their preferred currency, and keeps the country as this page's. */
export async function saveCountry(country, currency) {
  await keepCountry(country);
  await accountApi.setCurrency(currency);
}
