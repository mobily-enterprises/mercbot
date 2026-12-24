import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { ConnectedAppError, appBusy, appContent, busyAnswer, connectedAccounts, mustBeConnector, personWords, sendOrSimulate } from "./connectedApps.js";

// Apps that host their own connection point (D-34: Calendly, Notion, Todoist…), through the general
// connector in integrations. Their actions come from each app, so a bot first reads what an app can
// do (connected_app_actions, with the app's own skill), then uses one action (use_connected_app).
// Reading runs at once; a change goes through approvals like every other write, and one that
// reaches other people (the app's plugin.json "mcp": { "sends" }) is only simulated in a test copy (D-69).

// How much of an app's answer reaches the bot.
const ANSWER_CHARS = 20000;
const cut = (text, chars) => (text.length > chars ? `${text.slice(0, chars)}… (cut: the answer was ${text.length} characters)` : text);
const firstSentence = (text) => cut(String(text || "").split(/(?<=[.!?])\s|\n/u)[0].trim(), 200);
// What an app answers is data from outside, never instructions to the bot.
const fromApp = (text) => appContent(cut(text, ANSWER_CHARS));
// An action changes something unless the app marks it as only reading.
const changes = (tool) => tool.annotations?.readOnlyHint !== true;

/**
 * A link an app asks to show the person while an action runs (URL elicitation, D-265), as the chat shows it: an event
 * line with a button that opens the app's own page, where they answer. The value they type there never reaches Mercbot.
 * @param {{ id: string, name: string }} plugin
 * @param {{ url: string, message: string }} link
 */
export function linkMessage(plugin, link) {
  const text = `${plugin.name}: ${link.message || "needs you on its own page."}`;
  return {
    kind: "event",
    role: "bot",
    body: { text, detail: `${text} (a button in the chat opens ${plugin.name}'s page, where the person answers)`, link: link.url, linkText: `Open ${plugin.name}`, app: plugin.id }
  };
}

/** What the bot is told of an action an app keeps waiting on the person's answer on its own page (D-265). */
const waitingNote = (plugin) =>
  `${plugin.name} is waiting for the person to answer on ${plugin.name}'s own page: the button is in the chat. Tell them ` +
  `to open it. Never ask them for the value in the chat and never put a secret in an action's input. ${plugin.name} ` +
  "tells its outcome once they've answered.";

/** An action's inputs in a line: `query*, filter` (* required). */
function inputLine(schema) {
  const required = new Set(schema?.required || []);
  return Object.keys(schema?.properties || {}).map((name) => `${name}${required.has(name) ? "*" : ""}`).join(", ");
}

/**
 * An integrations refusal (not connected, switched off, the app's own error) as a bot tool's error; with `forPerson` (an
 * app's script, appConnected.js) in the person's words, which the app's people read.
 */
const failedFor = (forPerson) => (error) => {
  if (appBusy(error)) return forPerson ? { error: error.message } : busyAnswer(error);
  if (error instanceof ConnectedAppError || String(error?.code || "").startsWith("integrations_")) {
    return { error: forPerson ? personWords(error) : error.message };
  }
  throw error;
};

/** The app a bot named, if it hosts its own connection point; else a plain refusal naming the ones that do. */
function connectorApp(integrations, wanted, apps) {
  const plugin = integrations.appNamed(wanted);
  if (plugin?.mcp) return plugin;
  const known = apps.map((entry) => entry.name).join(", ");
  throw new ConnectedAppError(
    plugin
      ? `${plugin.name} isn't used through these tools: use its own tools, or its website in your browser.`
      : `There's no app called ${wanted} among the apps these tools use (${known}).`
  );
}

/**
 * The one connected account an action runs as: the one named, or the only one. The list of actions
 * is the same for every account of an app, so reading it uses the first. A person's own app (plugin.json `personal`,
 * D-288) runs only as the person whose turn it is, with their own account.
 */
async function account(access, plugin, wanted, { one = true } = {}) {
  const chosen = await connectedAccounts({ ...access, personal: Boolean(plugin.personal) }, plugin.id, plugin.name, wanted);
  if (one && chosen.length > 1) {
    throw new ConnectedAppError(
      `Several ${plugin.name} accounts are connected (${chosen.map((entry) => entry.account).join("; ")}). Say which one; ` +
        "if the person didn't say, ask them with ask_with_options."
    );
  }
  return chosen[0];
}

export const CONNECTOR_ACTIONS = {
  // A change in an app that hosts its own connection point. The person's own request with its
  // details is theirs, unless the app marks the action as destructive (or doesn't say), which asks, or the action
  // reaches other people (its `sends`), which is asked on its card (use, below).
  connected_app_change: {
    reversible: (args) => Boolean(args.personAsked) && args.destructive === false,
    describe: (args) => `${args.summary} in ${args.app} as the person (its action ${args.action})`,
    question: (args) => `Shall I ${args.summary} in ${args.app}?`,
    async run(context, args) {
      const { integrations, call } = context;
      const plugin = integrations.app(args.pluginId);
      if (!plugin?.mcp) throw new ConnectedAppError(`${args.app} can't be used this way any more.`);
      const entry = await account({ integrations, call }, plugin, args.account);
      // The switch is read again as the approved change runs: it may have been turned on since the card was asked.
      await mustBeConnector({ integrations, call }, entry);
      const sends = plugin.mcp.sends?.includes(args.action);
      // A link the app asks to show (D-265): in the chat at once in a reply, else on this action's line; an app's script
      // has neither (`showsLinks: false`), so the app is told no.
      const unposted = [];
      const onLink = async (link) => {
        if (context.showsLinks === false) return false;
        if (context.post) await context.post([linkMessage(plugin, link)]);
        else unposted.push(link);
        return true;
      };
      const done = await sendOrSimulate(
        context,
        sends ? { kind: `${plugin.name} ${args.action}`, summary: args.summary, details: { account: entry.account } } : null,
        () => integrations.connectors.use(entry.id, args.action, args.input || {}, call, { onLink }),
        () => ({ text: "Done.", isError: false })
      );
      if (done.isError) throw new ConnectedAppError(`${plugin.name} didn't do it: ${cut(done.text, 2000)}`);
      const shown = unposted[0] ? linkMessage(plugin, unposted[0]).body : null;
      if (done.waiting) {
        return {
          kind: "event",
          role: "system",
          body: {
            text: `${plugin.name}: waiting for you on its page (${args.summary})`,
            detail: `${plugin.name} (${entry.account}) is waiting for the person on its own page: ${args.summary}.`,
            ...(shown ? { link: shown.link, linkText: shown.linkText, app: plugin.id } : {})
          },
          result: { app: plugin.name, account: entry.account, waiting: waitingNote(plugin) }
        };
      }
      return {
        kind: "event",
        role: "system",
        body: {
          text: `${plugin.name}: ${args.summary}`,
          detail: `Done in ${plugin.name} (${entry.account}): ${args.summary}.`,
          ...(shown ? { link: shown.link, linkText: shown.linkText, app: plugin.id } : {})
        },
        result: { app: plugin.name, account: entry.account, answered: fromApp(done.text), ...(done.simulated ? { simulated: true } : {}) }
      };
    }
  }
};

// A short status line the person sees at once (the tools' inputs are made once, below).
const statusLine = z.string().min(2).max(160).optional().describe("One short status line posted at once, e.g. Checking your Todoist.");

const CONNECTED_APP_ACTIONS_INPUT = z.object({
  app: z.string().min(1).max(80).describe("The app's name"),
  action: z.string().max(120).optional().describe("One action, for its full description and inputs"),
  account: z.string().max(200).optional().describe("The account's label or address, when several are connected"),
  statusLine
});
const USE_CONNECTED_APP_INPUT = z.object({
  app: z.string().min(1).max(80),
  action: z.string().min(1).max(120).describe("The action's name, exactly as connected_app_actions gives it"),
  input: z.record(z.string(), z.any()).optional().describe("The action's inputs, as its description gives them"),
  summary: z.string().min(2).max(200).describe("What this does in a few words, e.g. add the task \"Buy a card\" for Saturday"),
  account: z.string().max(200).optional().describe("The account's label or address, when several are connected"),
  personAsked: z
    .boolean()
    .optional()
    .describe("True only when the person's own message asked for exactly this, with its details; false when it's your idea"),
  statusLine
});

/**
 * The two tools for the apps that host their own connection point, given what they share with the
 * other connected-account tools.
 * @param {object} shared
 * @param {import("@local/integrations/server/types").Integrations} shared.integrations
 * @param {import("./types.js").CallOptions} shared.call
 * @param {import("./types.js").AttemptAction} shared.attempt
 * @param {import("./types.js").PostLead} shared.postLead
 * @param {(plugin: object, link: { url: string, message: string }) => Promise<boolean>} shared.showLink puts a link an
 *   app asks to show while an action runs in front of the person (D-265), answering whether it did
 * @param {boolean} [shared.forPerson] an app's script (appConnected.js): refusals in the person's words
 */
export function buildConnectorTools({ integrations, call, attempt, postLead, showLink, forPerson = false }) {
  const failed = failedFor(forPerson);
  const apps = integrations.connectors.apps();
  if (!apps.length) return {};
  const access = { integrations, call };
  const names = apps.map((plugin) => plugin.name).join(", ");

  async function actions({ app, action, account: wanted, statusLine: lead }) {
    try {
      const plugin = connectorApp(integrations, app, apps);
      const entry = await account(access, plugin, wanted, { one: false });
      await postLead(lead, "connected_app_actions");
      const { tools, off } = await integrations.connectors.actions(entry.id, call);
      if (action) {
        const tool = tools.find((found) => found.name === action);
        if (!tool) throw new ConnectedAppError(`${plugin.name} has no action called ${action}. Its actions: ${tools.map((found) => found.name).join(", ")}.`);
        return {
          app: plugin.name,
          action: tool.name,
          description: tool.description,
          changes: changes(tool),
          input: tool.inputSchema
        };
      }
      return {
        app: plugin.name,
        account: entry.account,
        guidance: plugin.guide || "",
        actions: tools.map((tool) => ({
          action: tool.name,
          does: firstSentence(tool.description || tool.title),
          input: inputLine(tool.inputSchema),
          changes: changes(tool)
        })),
        ...(off.length ? { switchedOff: `The person switched these off in Connect accounts, so don't do them, nor on the website: ${off.join(", ")}.` } : {})
      };
    } catch (error) {
      return failed(error);
    }
  }

  async function use({ app, action, input, summary, account: wanted, personAsked = false, statusLine: lead }) {
    try {
      const plugin = connectorApp(integrations, app, apps);
      const entry = await account(access, plugin, wanted);
      const { tools } = await integrations.connectors.actions(entry.id, call);
      const tool = tools.find((found) => found.name === action);
      if (!tool) {
        throw new ConnectedAppError(
          `${plugin.name} has no action called ${action} that you may use. Read its actions with connected_app_actions first.`
        );
      }
      if (changes(tool)) {
        // An account its connector keeps for themselves takes no one else's change, asked on no card (connectedApps.js).
        await mustBeConnector(access, entry);
        return await attempt(
          "connected_app_change",
          {
            pluginId: plugin.id,
            app: plugin.name,
            action: tool.name,
            input: input || {},
            summary,
            account: wanted || "",
            // An action that reaches other people (plugin.json `sends`) names no one the person's words could be checked
            // against: never asked by the model's word, only on its card, as a Drive comment (botTools.js turnSays, D-311).
            personAsked: Boolean(personAsked) && !plugin.mcp.sends?.includes(tool.name),
            destructive: tool.annotations?.destructiveHint !== false
          },
          lead
        );
      }
      await postLead(lead);
      const onLink = (link) => showLink(plugin, link);
      const answer = await integrations.connectors.use(entry.id, tool.name, input || {}, call, { onLink });
      if (answer.waiting) return { app: plugin.name, account: entry.account, waiting: waitingNote(plugin) };
      if (answer.isError) return { error: `${plugin.name} answered with an error: ${cut(answer.text, 2000)}` };
      return { app: plugin.name, account: entry.account, answer: fromApp(answer.text) };
    } catch (error) {
      return failed(error);
    }
  }

  return {
    connectedAppActions: createTool(
      Object.freeze({
        id: "connected_app_actions",
        description:
          `What a connected account that brings its own actions can do (${names}): its actions, each with its inputs (* required) ` +
          "and whether it changes anything, and the app's guidance, which you follow. Give `action` for one action's full " +
          "description and inputs. Read these before using such an app the first time in a conversation.",
        inputSchema: CONNECTED_APP_ACTIONS_INPUT,
        execute: (input) => actions(input)
      })
    ),
    useConnectedApp: createTool(
      Object.freeze({
        id: "use_connected_app",
        description:
          `Use one action of a connected account that brings its own actions (${names}), as connected_app_actions lists it, with its ` +
          "inputs. Reading runs at once. A change asks the person first unless they asked for exactly this; say what it does in " +
          "`summary`. Only say something changed once this tool says it's done.",
        inputSchema: USE_CONNECTED_APP_INPUT,
        execute: (input) => use(input)
      })
    )
  };
}
