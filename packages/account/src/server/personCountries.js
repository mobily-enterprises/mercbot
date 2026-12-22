import { resolveActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { isCountry } from "../shared/countries.js";
import { AccountError } from "./accountError.js";

/** A save's country that isn't one of the world's countries (countries.js): refused before anything is written. */
const unknownCountry = () => new AccountError(400, "Choose one of the world's countries.", { code: "account.country.unknown" });

/**
 * Each person's own country: unset until they say, set and changed by them alone. Every method that a person calls
 * takes the call's options last, the signed-in person being their context, so it reads and writes their row alone.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.personCountries person_countries
 * @param {ReadonlyArray<import("./types.js").CountryChosen>} dependencies.chosen a copy's handlers
 *   (`mercbot.country-chosen`), each run in the save's own transaction; none in Mercbot itself
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEvents} dependencies.events told once a save has committed
 * @param {(reason: string) => object} dependencies.systemContext the country feature's: a bot's turn reads its
 *   person's country
 */
export function createPersonCountries({ personCountries, chosen, events, systemContext }) {
  /** The signed-in person's country: `{ country }`, null until they say. One statement. */
  async function country(options) {
    const { records } = await personCountries.query({ fields: ["country"], page: { size: 1 } }, passedOn(options));
    return { country: records[0]?.country ?? null };
  }

  /**
   * Sets or changes the signed-in person's country: one of countries.js's codes, else refused. In one transaction it
   * keeps the country and runs each of a copy's handlers, told whether it is the first the person gave (`first`), so a
   * handler that fails undoes the save; the app is told once it has committed.
   * @param {unknown} code
   * @returns {Promise<{ country: string }>}
   */
  async function saveCountry(code, options) {
    if (!isCountry(code)) throw unknownCountry();
    const userId = String(resolveActorId(options?.context));
    const row = { country: code, setAt: new Date().toISOString() };
    await personCountries.withTransaction(options, async (txOptions) => {
      // The first save inserts; any later one finds the person's row and changes it. Two first saves at once meet on
      // the unique index: one inserts, the other changes, so only one is the first.
      const inserted = await personCountries.createMany([row], {
        ...txOptions,
        onConflict: { keys: ["userId"], action: "ignore" },
        returning: "ids"
      });
      const first = inserted.length > 0;
      if (!first) await personCountries.patchWhere({}, row, { ...txOptions, all: true });
      for (const handler of chosen) await handler(userId, code, { first }, txOptions);
    });
    await events.publish({ type: "entity.changed", source: "account", entity: "country", entityId: userId })
      .catch((error) => console.warn("Telling the app a person's country changed failed; their pages see it on their next read.", error));
    return { country: code };
  }

  /**
   * One person's country, by their id, for the server's own work for them (a bot's turn, a routine's or a request's
   * run): their code, or null for none. One statement.
   * @param {string} userId
   * @returns {Promise<string | null>}
   */
  async function countryOf(userId) {
    const context = systemContext("read the person's country for a bot's turn for them").forUser(String(userId));
    const { records } = await personCountries.query({ fields: ["country"], page: { size: 1 } }, { context });
    return records[0]?.country ?? null;
  }

  return Object.freeze({
    country,
    saveCountry,
    countryOf
  });
}
