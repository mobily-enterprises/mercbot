import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { DEFAULT_TONE, TONES, TONE_LABELS, isTone, mayChangeTone } from "../shared/tones.js";

/** The sentence an unknown level is refused with, naming the five. */
const LEVELS_IN_WORDS = TONES.map((tone) => `${TONE_LABELS[tone]} (${tone})`).join(", ");

/**
 * A home's tone (D-276): the one its owners chose, Neutral until they do. Every method takes the call's options last:
 * the home and the person are its context.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.homeTones home_tones
 */
export function createHomeTones({ homeTones }) {
  /** The home's tone: its owners' choice, else Neutral. */
  async function homeTone(options) {
    const { records } = await homeTones.query({ fields: ["tone"], page: { size: 1 } }, passedOn(options));
    return isTone(records[0]?.tone) ? records[0].tone : DEFAULT_TONE;
  }

  /**
   * Sets the home's tone, by one of its owners (403 for anyone else, admins too) to one of the five levels (400 for any
   * other). Answers the tone set.
   * @param {unknown} tone
   */
  async function changeHomeTone(tone, options) {
    if (!mayChangeTone(options?.context)) {
      throw new AppError(403, "Only the home's owners can change its tone.", { code: "homes_tone_forbidden" });
    }
    if (!isTone(tone)) {
      throw new AppError(400, `Choose one of the tones: ${LEVELS_IN_WORDS}.`, { code: "homes_tone_invalid", params: { tones: TONES } });
    }
    await homeTones.createMany([{ tone, updatedAt: new Date().toISOString() }], {
      ...passedOn(options),
      onConflict: { keys: ["workspaceId"], action: "merge" },
      returning: "none"
    });
    return { tone };
  }

  return Object.freeze({
    homeTone,
    changeHomeTone
  });
}
