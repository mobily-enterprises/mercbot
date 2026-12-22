import { createTool } from "@jskit-ai/agent/server";
import { TONES } from "@local/homes/tones";
import { z } from "zod";

// Getting to know the person (amazing mode, D-322): a new home's welcome chat, started with the amazing style, is the
// main bot's own conversation, written by the AI, with no script and no fixed words. While the chat is at this step its
// state note carries a brief of what's worth finding out (what to call the bot, how it should sound, what the place is
// for, then a gentle word on connecting the person's accounts), and its turn has two tools to act on what it hears:
// call_me renames the bot, set_home_tone sets how the home's bots sound. The person's first message ends nothing: the
// brief stays until the bot says it's done (getting_to_know_done), so it can pick the thread back up.

export const GETTING_TO_KNOW = "getting-to-know";

/**
 * The brief, a line of the turn's state note while the chat is getting to know the person.
 * @param {{ botName: string, firstName: string }} who
 */
export function gettingToKnowLines({ botName, firstName }) {
  return [
    "- Getting to know them: this is your very first chat with " + `${firstName || "this person"}, in a home they just made. ` +
      "Be warm and natural, like a new friend, never like a form. There's no script and no set wording: write it fresh, in " +
      "your own words, differently every time. Ask nothing directly or in a list; let each thing come up in the flow of " +
      "the chat, one at a time, picking up on what they say. Keep each message short.",
    "- What's worth finding out, roughly in this order, a little at a time: what they'd like to call you (you're " +
      `${botName} now; when they settle on a name, call_me), how you should sound (serious, balanced, neutral, playful or ` +
      "very playful; when it's clear, set_home_tone), and what this place is for: work, family, a project, anything. It's " +
      "fine if they don't know yet: say so and move on. Then, gently and only once, mention that you can link up with " +
      "their email, calendar and files to be properly useful. When it fits, offer one service at a time, the one that fits " +
      "what they said they use, with suggest_connect; if it isn't clear which, ask with ask_with_options first.",
    "- Once those are covered, or they'd rather get on with something, call getting_to_know_done and help them as usual."
  ];
}

const CALL_ME_INPUT = z.object({ name: z.string().trim().min(1).max(40).describe("The name they chose for you") });
const SET_TONE_INPUT = z.object({ tone: z.enum(TONES).describe("How the home's bots should sound") });
const DONE_INPUT = z.object({});

/**
 * The turn's tools while it's getting to know the person: each answers what it did, for the model.
 * @param {{ rename: (input: { name: string }) => Promise<object>, changeTone: (input: { tone: string }) => Promise<object>,
 *   done: () => Promise<object> }} acts
 */
export function gettingToKnowTools(acts) {
  return {
    callMe: createTool(Object.freeze({
      id: "call_me",
      description: "Take the name the person chose for you, so it's your name everywhere in the home.",
      inputSchema: CALL_ME_INPUT,
      execute: (input) => acts.rename(input)
    })),
    homeTone: createTool(Object.freeze({
      id: "set_home_tone",
      description: "Set how the bots in this home sound in chats, once the person has made it clear.",
      inputSchema: SET_TONE_INPUT,
      execute: (input) => acts.changeTone(input)
    })),
    gettingToKnowDone: createTool(Object.freeze({
      id: "getting_to_know_done",
      description: "Call once you know what to be called, how to sound and what the place is for, or they want to get on.",
      inputSchema: DONE_INPUT,
      execute: () => acts.done()
    }))
  };
}
