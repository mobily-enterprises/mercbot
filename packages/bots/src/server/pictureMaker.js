import { aiFetch, aiKind, aiReady } from "@local/account/model";

// Making pictures on the images kind of AI (D-72), whose provider's layer draws
// them at the size and shape asked for (D-273), and, given pictures to start from (an earlier picture, a photo the
// person sent, or several to combine), edited rather than drawn afresh. What the bot is told when there's no picture
// is said here. Images is optional: a copy
// without it starts, and a bot asked for a picture says pictures aren't set up there. Each picture is recorded for the
// work in progress through aiFetch, like every AI call (D-73).

// The sizes and shapes a picture is made at (D-273): Gemini's imageSize and aspectRatio for gemini-3.1-flash-image, the
// images kind's one model (aistudio.google.com/docs/image-generation, formerly ai.google.dev/gemini-api/docs/
// image-generation, and the API reference's ImageConfig, read 2026-12-06). Its 512px size is left out: too small to
// be worth asking for.
export const PICTURE_SIZES = Object.freeze(["1K", "2K", "4K"]);
export const PICTURE_SHAPES = Object.freeze(["1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9", "21:9"]);
// The most pictures one picture is made from: Gemini's limit for the model, 10 objects and 4 people.
export const MOST_SOURCES = 14;

/** Why no picture was made: `message` for the bot, `forPerson` (when it differs) for the person who reads it themselves. */
export class PictureError extends Error {
  constructor(message, forPerson = message) {
    super(message);
    this.forPerson = forPerson;
  }
}

/** What the bot is told, to tell the person, when this copy has no images kind of AI. */
export const PICTURES_NOT_SET_UP =
  "Pictures aren't set up on this copy of Mercbot. Tell the person that plainly, in one line: you can't make or edit pictures here.";
/** The same, for the person who reads it themselves (an app's picture job, in its Logic tab). */
export const PICTURES_NOT_SET_UP_FOR_PERSON = "Pictures aren't set up on this copy of Mercbot.";

// What the bot is told when a copy that checks pictures (D-90) doesn't allow one: what was asked for, before anything is
// drawn, or a picture once it's made, which is then neither kept nor shown. The checker's own sentence, when it gives
// one, is what the bot says.
const SAY = "Tell the person that plainly, in one line";
const REFUSED = Object.freeze({
  prompt: {
    block: `That picture can't be made from this description, so none was made. ${SAY}, and don't try again with the same description.`,
    unavailable: `Pictures can't be checked right now, so none was made. ${SAY}: they can try again in a few minutes.`
  },
  picture: {
    block: `The picture that was made can't be shown, so it wasn't kept. ${SAY}.`,
    unavailable: `The picture can't be checked right now, so it wasn't kept or shown. ${SAY}: they can try again in a few minutes.`
  }
});

// The same refusals for the person who reads them themselves (an app's picture job, in its Logic tab).
const AGAIN = "Try again in a few minutes.";
const REFUSED_FOR_PERSON = Object.freeze({
  prompt: { block: "That picture can't be made from this description, so none was made.", unavailable: `Pictures can't be checked right now, so none was made. ${AGAIN}` },
  picture: { block: "The picture that was made can't be shown, so it wasn't kept.", unavailable: `The picture can't be checked right now, so it wasn't kept or shown. ${AGAIN}` }
});

/**
 * What make_picture tells the bot when a check didn't allow what was asked for (`prompt`) or what was made (`picture`).
 * @param {"prompt" | "picture"} what
 * @param {{ verdict: "block" | "unavailable", notice: string | null }} answer the check's
 */
export function pictureRefusal(what, { verdict, notice }) {
  const told = REFUSED[what][verdict === "block" ? "block" : "unavailable"];
  return notice ? `${told} Say it in these words: "${notice}"` : told;
}

/**
 * The same refusal as a PictureError, saying it to the person who reads it themselves: the checker's own sentence when
 * it gives one (D-90), else Mercbot's.
 * @param {"prompt" | "picture"} what
 * @param {{ verdict: "block" | "unavailable", notice: string | null }} answer the check's
 */
export function pictureRefused(what, answer) {
  return new PictureError(pictureRefusal(what, answer), answer.notice || REFUSED_FOR_PERSON[what][answer.verdict === "block" ? "block" : "unavailable"]);
}

/**
 * Whether this copy can make pictures: the images kind of AI is set up, with its key.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function canMakePictures(env) {
  return aiReady(env, "images");
}

/**
 * A picture made from a prompt and the pictures to start from, at `size` (1K unless asked) and `aspectRatio`: left
 * out, a new picture is portrait (3:4) and an edited one keeps its own shape, as Gemini does with none named.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {string} prompt
 * @param {{ type: string, data: Buffer }[]} [sources]
 * @param {{ size?: string, aspectRatio?: string }} [shape]
 * @returns {Promise<{ data: Buffer, type: string }>}
 */
export async function makePicture(env, prompt, sources = [], { size = "1K", aspectRatio } = {}) {
  const images = aiKind(env, "images");
  if (!images?.apiKey) throw new PictureError(PICTURES_NOT_SET_UP, PICTURES_NOT_SET_UP_FOR_PERSON);
  const made = await images.layer.makePicture({
    baseURL: images.layer.baseURL,
    apiKey: images.apiKey,
    prompt,
    sources,
    size,
    aspectRatio: aspectRatio || (sources.length ? undefined : "3:4"),
    fetch: aiFetch(env, "pictures")
  });
  if (made.picture) return made.picture;
  if (made.refused === "not-enabled") {
    throw new PictureError(
      "Making pictures isn't switched on for this copy of Mercbot yet (the picture service's billing isn't set up), so say you can't make pictures right now.",
      "Making pictures isn't switched on for this copy of Mercbot yet: the picture service's billing isn't set up."
    );
  }
  if (made.refused === "busy") throw new PictureError("The picture service is at its limit right now; try again later.");
  // The person reading an app's picture job sees what happened in their words, never the service's own code or message.
  if (made.refused === "blocked") {
    throw new PictureError(
      `The picture couldn't be made (${made.detail}). Try describing it differently.`,
      "The picture service wouldn't draw that description, so none was made. Change what the app asks it to draw."
    );
  }
  throw new PictureError(made.detail || "The picture service refused.", "The picture service failed just now, so none was made. Try again in a few minutes.");
}
