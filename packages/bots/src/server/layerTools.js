import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { markedForBot } from "./connectedApps.js";
import { tableCtx } from "./tableTools.js";

// The home's calendars from a chat (D-255): a bot lists the calendars of the person's connected calendar accounts and
// links one to the home, as the Calendar app's Calendars screen does, through the calendar layer, which then keeps its
// events in the home's events table, and changes there go to the calendar first by themselves. Linking always
// asks on a card: everyone in the home sees a linked calendar's events.

export const LAYER_ACTIONS = Object.freeze({
  calendars_link: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ name, account }) => `link the calendar "${name}" (${account}) to the home`,
    question: ({ name, account }) =>
      `Shall I link your calendar "${name}" (${account}) to the home? Everyone in the home will see its events, and Mercbot keeps them in step.`,
    async run({ apps, call, userId }, args) {
      const linked = await apps.layers.linkCalendar(tableCtx(call, args.as), userId, args);
      return {
        kind: "event",
        role: "bot",
        body: { text: "Linked a calendar", name: args.name, detail: `Linked the calendar "${args.name}" (${args.account}) to the home.` },
        result: { calendar: linked.id, eventsIn: linked.total, more: !linked.done, problem: linked.problem || "" }
      };
    }
  }
});

// What a bot is told when the person has no calendar account connected: what to offer instead of an empty list.
const NONE_CONNECTED = "The person has no calendar connected yet, so there's none to link: offer to connect one (Google Calendar, " +
  "Outlook, a CalDAV calendar or a calendar feed) with suggest_connect.";

// The tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const CALENDARS_LINK_INPUT = z.object({
  action: z.enum(["list", "link"]),
  // Any provider list answers (Google, Outlook, CalDAV, a calendar feed): link takes only a calendar list gave.
  provider: z.string().max(40).optional().describe("link: the calendar's provider, as list answers it"),
  account: z.string().max(200).optional().describe("link: its account, as list answers it"),
  id: z.string().max(500).optional().describe("link: its id, as list answers it"),
  name: z.string().max(200).optional().describe("link: its name, as list answers it")
});

/**
 * The home's calendars tool a bot gets in one turn.
 * @param {object} shared
 * @param {import("@local/apps/server/types").Apps} shared.apps
 * @param {import("./types.js").CallOptions} shared.call
 * @param {string | null} shared.userId the person the turn works for
 * @param {() => Promise<{ type: string, id: string, name: string }>} shared.actor the bot, as the audit names it
 * @param {import("./types.js").ToolFailure} shared.failed
 * @param {(actionId: string, input: object) => Promise<object>} shared.attempt an action on a card the person approves
 */
export function buildLayerTools({ apps, call, userId, actor, failed, attempt }) {
  async function calendarsLink({ action, provider, account, id }) {
    try {
      if (!userId) return { error: "Calendars are linked in a chat with a person: there's no one here to link one as." };
      const { calendars, problems } = await apps.layers.calendarChoices(tableCtx(call, await actor()), userId);
      // A calendar's name is its provider's (a feed's whoever publishes it): information only to the bot. Its account
      // stays as listed, as link takes it back; the card names the calendar as listed, never as the bot read it.
      if (action === "list") {
        // None to list, and no account that failed to answer: the person has none connected, which is the next step.
        const none = !calendars.length && !problems?.length ? { note: NONE_CONNECTED } : {};
        return { calendars: calendars.map((entry) => markedForBot(entry, ["name"])), problems, ...none };
      }
      const chosen = calendars.find((entry) => entry.provider === provider && entry.account === account && entry.id === id);
      if (!chosen) return { error: "That isn't one of the person's calendars: list them, and link one by the provider, account and id list answers." };
      if (chosen.linked) return { status: "already linked", name: chosen.name };
      // Its connector keeps the account for themselves: only they link it, so no card asks anyone (calendar_info).
      if (chosen.keptFor) return { error: chosen.keptFor };
      // The card names the calendar as listed: the person says yes to the calendar that is linked, never to a bot's name.
      const { colour } = chosen;
      return await attempt("calendars_link", { provider, account, id, name: chosen.name, colour, as: await actor() });
    } catch (error) {
      return failed(error);
    }
  }

  return {
    calendarsLink: createTool(
      Object.freeze({
        id: "calendars_link",
        description:
          "The home's calendars from its connected calendar accounts (Google, Outlook, CalDAV, calendar feeds). list: " +
          "the calendars of the home's connected accounts, each with " +
          "whether it's linked to the home. link: link one to the home (the person says yes on a card), by the provider, account " +
          "and id list answers; its events then come into the home's events table, where you read and change them as records. " +
          "Never ask the person for a calendar's id.",
        inputSchema: CALENDARS_LINK_INPUT,
        execute: (input, options) => calendarsLink(input, options)
      })
    )
  };
}
