import { resolveActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";

/**
 * Which guided tour a person is shown, once (D-278). The apps tour: what's new for everyone there when it came (their
 * row, from the migration), the welcome one for anyone after, once their welcome chat's script has said all it says;
 * never again once they've seen or skipped it, on any device, home or server. Every method takes the call's options
 * last: the signed-in person is their context.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.personTours person_tours
 * @param {(userId: string, options: object) => Promise<boolean>} dependencies.welcomeOver whether a person's welcome is
 *   over in any home (the bots' records.makers.welcomeOver)
 * @param {(reason: string) => object} dependencies.systemContext the tours feature's: a person's welcome chats are in
 *   every home they're in
 */
export function createTours({ personTours, welcomeOver, systemContext }) {
  /**
   * The apps tour to show the person now, or null: their row's tour until they've seen it, else, with no row (someone
   * who joined after the tour came), the welcome one once their welcome is over. One statement for anyone with a row.
   * @returns {Promise<{ show: "welcome" | "whats_new" | null }>}
   */
  async function appsTour(options) {
    const { records } = await personTours.query({ fields: ["appsDue", "appsSeenAt"], page: { size: 1 } }, passedOn(options));
    const row = records[0];
    if (row?.appsSeenAt) return { show: null };
    if (row?.appsDue) return { show: row.appsDue };
    const over = await welcomeOver(String(resolveActorId(options?.context)), {
      context: systemContext("see whether a person's welcome is over in any of their homes, before their apps tour")
    });
    return { show: over ? "welcome" : null };
  }

  /**
   * The person has seen or skipped the apps tour: it's never shown them again. Their row keeps the tour that was due
   * (what's new from the migration's, else the welcome one) and when; again is the same.
   * @returns {Promise<{ show: null }>}
   */
  async function appsTourSeen(options) {
    await personTours.createMany([{ appsDue: "welcome", appsSeenAt: new Date().toISOString() }], {
      ...passedOn(options),
      onConflict: { keys: ["userId"], action: "merge", merge: ["appsSeenAt"] },
      returning: "none"
    });
    return { show: null };
  }

  return Object.freeze({
    appsTour,
    appsTourSeen
  });
}
