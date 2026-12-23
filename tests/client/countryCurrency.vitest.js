import { describe, expect, it } from "vitest";
import { COUNTRIES, countryChoices, currencyChoices, currencyOf, guessCountry, isCountry } from "@local/account/shared/countries";

// The world's countries, each with the currency people there usually pay in (countries.js): the list the start page,
// "Where are you?" and Preferences choose from, and the server checks a person's country against.

describe("the countries and their currencies", () => {
  it("lists every ISO 3166-1 alpha-2 country once, each with a currency this runtime knows", () => {
    const codes = Object.keys(COUNTRIES);
    expect(codes).toHaveLength(249);
    expect(codes.every((code) => /^[A-Z]{2}$/u.test(code))).toBe(true);
    const known = new Set(Intl.supportedValuesOf("currency"));
    expect(Object.entries(COUNTRIES).filter(([, currency]) => !known.has(currency))).toEqual([]);
  });

  it("gives a country's usual currency, and none for a code that isn't a country", () => {
    expect([currencyOf("IT"), currencyOf("AU"), currencyOf("GB"), currencyOf("US"), currencyOf("JP")]).toEqual(["EUR", "AUD", "GBP", "USD", "JPY"]);
    expect([currencyOf("it"), currencyOf("XX"), currencyOf(""), currencyOf(null), currencyOf("toString")]).toEqual([null, null, null, null, null]);
  });

  it("tells a country code from anything else", () => {
    expect([isCountry("IT"), isCountry("ZW")]).toEqual([true, true]);
    expect([isCountry("it"), isCountry("XX"), isCountry("ITA"), isCountry(undefined), isCountry("constructor")]).toEqual([false, false, false, false, false]);
  });
});

describe("the countries to choose from", () => {
  it("names every country in the person's language, in that language's order, each with its currency", () => {
    const choices = countryChoices("it");
    expect(choices).toHaveLength(249);
    expect(choices.find(({ value }) => value === "DE")).toEqual({ value: "DE", title: "Germania", currency: "EUR" });
    const titles = choices.map(({ title }) => title);
    expect(titles).toEqual([...titles].sort(new Intl.Collator("it").compare));
    expect(choices.every(({ value, title }) => title && title !== value)).toBe(true);
  });

  it("names them in English for English", () => {
    expect(countryChoices("en").find(({ value }) => value === "AU")).toEqual({ value: "AU", title: "Australia", currency: "AUD" });
  });
});

describe("the currencies to choose from", () => {
  it("offers every currency the runtime knows, named in the person's language, the country's own first", () => {
    const choices = currencyChoices("en", "AU");
    expect(choices).toHaveLength(Intl.supportedValuesOf("currency").length);
    expect(choices[0]).toEqual({ value: "AUD", title: "Australian Dollar (AUD)" });
    expect(choices.find(({ value }) => value === "EUR")).toEqual({ value: "EUR", title: "Euro (EUR)" });
    const rest = choices.slice(1).map(({ title }) => title);
    expect(rest).toEqual([...rest].sort(new Intl.Collator("en").compare));
  });

  it("names them in the person's language, with none first for no country or a code that isn't one", () => {
    // The name as this Node's own Intl data gives it in Italian, the code after it.
    const italian = new Intl.DisplayNames("it", { type: "currency" }).of("USD");
    expect(currencyChoices("it", null).find(({ value }) => value === "USD")).toEqual({ value: "USD", title: `${italian} (USD)` });
    expect(currencyChoices("it", "XX")).toHaveLength(Intl.supportedValuesOf("currency").length);
  });
});

describe("guessing where the person is", () => {
  it("takes the region the browser's language names", () => {
    expect(guessCountry({ language: "en-AU", timeZone: "Europe/Rome" })).toBe("AU");
    expect(guessCountry({ language: "it-IT", timeZone: "UTC" })).toBe("IT");
  });

  it("takes the time zone's country when the language names no region", () => {
    expect(guessCountry({ language: "en", timeZone: "Australia/Sydney" })).toBe("AU");
    expect(guessCountry({ language: "es", timeZone: "America/Mexico_City" })).toBe("MX");
  });

  it("falls back to the language's own country, and to nothing when there's nothing to go on", () => {
    expect(guessCountry({ language: "it", timeZone: "UTC" })).toBe("IT");
    expect(guessCountry({ language: "", timeZone: "" })).toBe(null);
    expect(guessCountry({ language: "not a language!", timeZone: "Nowhere/Else" })).toBe(null);
  });
});
